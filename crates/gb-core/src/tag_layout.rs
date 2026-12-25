//! Display layout of tags: a single top-level column mixing ungrouped tags and
//! groups (each holding a column of tags). Pure data in, pure data out, so the
//! move/renumber rules can be tested without a database.
//!
//! Persisted order is a pair of `sort_order` numbers: ungrouped tags and groups
//! share one number line for the top level, and tags inside a group have their
//! own line. Every edit renumbers the whole layout (see `assignments`) so that
//! a `NULL`/number mix or a stale number can never leave two items tied.

use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TagEntry {
    pub id: i64,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GroupEntry {
    pub id: i64,
    pub name: String,
    pub tags: Vec<TagEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LayoutItem {
    Tag(TagEntry),
    Group(GroupEntry),
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TagLayout {
    pub items: Vec<LayoutItem>,
}

/// What a move refers to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ItemRef {
    Tag(i64),
    Group(i64),
}

impl ItemRef {
    /// Parses the `kind` string the UI sends; `None` for anything unknown.
    pub fn parse(kind: &str, id: i64) -> Option<Self> {
        match kind {
            "tag" => Some(ItemRef::Tag(id)),
            "group" => Some(ItemRef::Group(id)),
            _ => None,
        }
    }
}

/// Row to store for a tag: its group (`None` = top level) and position.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TagAssignment {
    pub id: i64,
    pub group_id: Option<i64>,
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GroupAssignment {
    pub id: i64,
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Assignments {
    pub tags: Vec<TagAssignment>,
    pub groups: Vec<GroupAssignment>,
}

type TagRowRef<'a> = &'a (i64, String, Option<i64>, Option<i64>);
type SortKey = (bool, i64, String, i64);

/// Sort key: placed items (`Some`) first by number, unplaced (`None`) after,
/// then by name, then id so the result is total and deterministic.
fn key(order: Option<i64>, name: &str, id: i64) -> SortKey {
    (order.is_none(), order.unwrap_or(0), name.to_string(), id)
}

/// Builds the layout from stored rows. `groups` are `(id, name, sort_order)`;
/// `tags` are `(id, name, sort_order, group_id)`. A tag whose `group_id` names
/// no existing group is treated as top level: with foreign keys off, a stale
/// `group_id` must degrade to "ungrouped" rather than hide the tag.
pub fn build_layout(
    groups: &[(i64, String, Option<i64>)],
    tags: &[(i64, String, Option<i64>, Option<i64>)],
) -> TagLayout {
    let group_ids: HashSet<i64> = groups.iter().map(|g| g.0).collect();

    let mut members: HashMap<i64, Vec<TagRowRef>> = HashMap::new();
    let mut top: Vec<(SortKey, u8, LayoutItem)> = Vec::new();
    for t in tags {
        match t.3.filter(|g| group_ids.contains(g)) {
            Some(g) => members.entry(g).or_default().push(t),
            None => top.push((
                key(t.2, &t.1, t.0),
                0,
                LayoutItem::Tag(TagEntry {
                    id: t.0,
                    name: t.1.clone(),
                }),
            )),
        }
    }
    for (id, name, order) in groups {
        let mut inner = members.remove(id).unwrap_or_default();
        inner.sort_by_key(|t| key(t.2, &t.1, t.0));
        top.push((
            key(*order, name, *id),
            1,
            LayoutItem::Group(GroupEntry {
                id: *id,
                name: name.clone(),
                tags: inner
                    .into_iter()
                    .map(|t| TagEntry {
                        id: t.0,
                        name: t.1.clone(),
                    })
                    .collect(),
            }),
        ));
    }
    // The kind byte only breaks a full tie between a tag and a group.
    top.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
    TagLayout {
        items: top.into_iter().map(|(_, _, item)| item).collect(),
    }
}

/// Moves `moved` to the group `group` (`None` = top level), in front of
/// `before` (`None` = at the end). The destination is named by item rather than
/// by index so that a list the caller read earlier cannot shift it onto a
/// neighbour.
///
/// Several tags may move at once, from any mix of groups; they arrive next to
/// each other in their current display order, whatever order they are named in.
/// A group moves on its own. `before` may be one of the moved items, meaning
/// the next item after it that stays.
///
/// `None` when nothing would change, or the request does not make sense: an
/// unknown item or group, a group moved together with something else or put
/// inside a group, or a `before` that is not directly inside the destination.
pub fn move_items_to(
    layout: &TagLayout,
    moved: &[ItemRef],
    group: Option<i64>,
    before: Option<ItemRef>,
) -> Option<TagLayout> {
    let moving: HashSet<ItemRef> = moved.iter().copied().collect();
    let has_group = moving.iter().any(|m| matches!(m, ItemRef::Group(_)));
    if moving.is_empty() || (has_group && (moving.len() > 1 || group.is_some())) {
        return None;
    }

    let destination: Vec<ItemRef> = match group {
        None => layout.items.iter().map(item_ref).collect(),
        Some(group_id) => layout.items.iter().find_map(|x| match x {
            LayoutItem::Group(g) if g.id == group_id => {
                Some(g.tags.iter().map(|t| ItemRef::Tag(t.id)).collect())
            }
            _ => None,
        })?,
    };
    let before = match before {
        None => None,
        Some(before) => {
            let at = destination.iter().position(|&x| x == before)?;
            destination[at..]
                .iter()
                .copied()
                .find(|x| !moving.contains(x))
        }
    };

    let mut items = layout.items.clone();
    let mut taken = Vec::with_capacity(moving.len());
    for item in display_order(layout)
        .into_iter()
        .filter(|x| moving.contains(x))
    {
        taken.push(take(&mut items, item)?);
    }
    if taken.len() != moving.len() {
        return None;
    }

    match group {
        None => {
            let at = match before {
                None => items.len(),
                Some(before) => items.iter().position(|x| item_ref(x) == before)?,
            };
            items.splice(at..at, taken);
        }
        Some(group_id) => {
            let g = items.iter_mut().find_map(|x| match x {
                LayoutItem::Group(g) if g.id == group_id => Some(g),
                _ => None,
            })?;
            let at = match before {
                None => g.tags.len(),
                Some(before) => g.tags.iter().position(|t| ItemRef::Tag(t.id) == before)?,
            };
            let tags = taken.into_iter().filter_map(|x| match x {
                LayoutItem::Tag(t) => Some(t),
                LayoutItem::Group(_) => None,
            });
            g.tags.splice(at..at, tags);
        }
    }
    let next = TagLayout { items };
    (next != *layout).then_some(next)
}

fn item_ref(item: &LayoutItem) -> ItemRef {
    match item {
        LayoutItem::Tag(t) => ItemRef::Tag(t.id),
        LayoutItem::Group(g) => ItemRef::Group(g.id),
    }
}

/// Every group and tag, top to bottom as shown.
fn display_order(layout: &TagLayout) -> Vec<ItemRef> {
    let mut out = Vec::new();
    for item in &layout.items {
        out.push(item_ref(item));
        if let LayoutItem::Group(g) = item {
            out.extend(g.tags.iter().map(|t| ItemRef::Tag(t.id)));
        }
    }
    out
}

/// Removes `item` from wherever it is, including from inside a group.
fn take(items: &mut Vec<LayoutItem>, item: ItemRef) -> Option<LayoutItem> {
    if let Some(i) = items.iter().position(|x| item_ref(x) == item) {
        return Some(items.remove(i));
    }
    let ItemRef::Tag(id) = item else {
        return None;
    };
    items.iter_mut().find_map(|x| match x {
        LayoutItem::Group(g) => {
            let i = g.tags.iter().position(|t| t.id == id)?;
            Some(LayoutItem::Tag(g.tags.remove(i)))
        }
        LayoutItem::Tag(_) => None,
    })
}

/// Dissolves a group in place: its tags become top-level tags at the group's
/// position, in their group order. Unchanged when the group does not exist.
pub fn remove_group(layout: &TagLayout, group_id: i64) -> TagLayout {
    let mut items = Vec::with_capacity(layout.items.len());
    for item in &layout.items {
        match item {
            LayoutItem::Group(g) if g.id == group_id => {
                items.extend(g.tags.iter().cloned().map(LayoutItem::Tag));
            }
            other => items.push(other.clone()),
        }
    }
    TagLayout { items }
}

/// Puts a new empty group first.
pub fn insert_group_at_top(layout: &TagLayout, group_id: i64, name: &str) -> TagLayout {
    let mut items = Vec::with_capacity(layout.items.len() + 1);
    items.push(LayoutItem::Group(GroupEntry {
        id: group_id,
        name: name.to_string(),
        tags: Vec::new(),
    }));
    items.extend(layout.items.iter().cloned());
    TagLayout { items }
}

/// Numbers the whole layout: the top level 0.., each group's tags 0.. again.
pub fn assignments(layout: &TagLayout) -> Assignments {
    let mut out = Assignments::default();
    for (n, item) in layout.items.iter().enumerate() {
        let n = n as i64;
        match item {
            LayoutItem::Tag(t) => out.tags.push(TagAssignment {
                id: t.id,
                group_id: None,
                sort_order: n,
            }),
            LayoutItem::Group(g) => {
                out.groups.push(GroupAssignment {
                    id: g.id,
                    sort_order: n,
                });
                for (m, t) in g.tags.iter().enumerate() {
                    out.tags.push(TagAssignment {
                        id: t.id,
                        group_id: Some(g.id),
                        sort_order: m as i64,
                    });
                }
            }
        }
    }
    out
}

/// Tags in display order with groups expanded in place, for flat pickers.
pub fn flatten(layout: &TagLayout) -> Vec<&TagEntry> {
    let mut out = Vec::new();
    for item in &layout.items {
        match item {
            LayoutItem::Tag(t) => out.push(t),
            LayoutItem::Group(g) => out.extend(g.tags.iter()),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Compact notation: "a" is a top-level tag, "G1[b,c]" a group with id 1.
    /// Tag ids are the char code of the (single-char) name; group id is the digit.
    fn show(layout: &TagLayout) -> String {
        layout
            .items
            .iter()
            .map(|i| match i {
                LayoutItem::Tag(t) => t.name.clone(),
                LayoutItem::Group(g) => format!(
                    "G{}[{}]",
                    g.id,
                    g.tags
                        .iter()
                        .map(|t| t.name.as_str())
                        .collect::<Vec<_>>()
                        .join(",")
                ),
            })
            .collect::<Vec<_>>()
            .join(" ")
    }

    fn tag(name: &str) -> TagEntry {
        TagEntry {
            id: name.chars().next().unwrap() as i64,
            name: name.to_string(),
        }
    }

    fn t(name: &str) -> LayoutItem {
        LayoutItem::Tag(tag(name))
    }

    fn g(id: i64, names: &[&str]) -> LayoutItem {
        LayoutItem::Group(GroupEntry {
            id,
            name: format!("grp{id}"),
            tags: names.iter().map(|n| tag(n)).collect(),
        })
    }

    fn layout(items: Vec<LayoutItem>) -> TagLayout {
        TagLayout { items }
    }

    fn tid(name: &str) -> ItemRef {
        ItemRef::Tag(tag(name).id)
    }

    fn sorted_tag_ids(l: &TagLayout) -> Vec<i64> {
        let mut v: Vec<i64> = flatten(l).iter().map(|t| t.id).collect();
        v.sort();
        v
    }

    fn sample() -> TagLayout {
        // a G1[b,c] d G2[] e
        layout(vec![t("a"), g(1, &["b", "c"]), t("d"), g(2, &[]), t("e")])
    }

    fn to(
        l: &TagLayout,
        item: ItemRef,
        group: Option<i64>,
        before: Option<ItemRef>,
    ) -> Option<String> {
        move_items_to(l, &[item], group, before).map(|l| show(&l))
    }

    fn many(
        l: &TagLayout,
        names: &[&str],
        group: Option<i64>,
        before: Option<ItemRef>,
    ) -> Option<String> {
        let moved: Vec<ItemRef> = names.iter().map(|n| tid(n)).collect();
        move_items_to(l, &moved, group, before).map(|l| show(&l))
    }

    #[test]
    fn several_tags_arrive_together_in_display_order_from_any_group() {
        let l = sample();
        // named out of order; a, c, e are shown in this order
        assert_eq!(
            many(&l, &["e", "c", "a"], None, Some(tid("d"))).unwrap(),
            "G1[b] a c e d G2[]"
        );
        assert_eq!(
            many(&l, &["e", "a"], Some(2), None).unwrap(),
            "G1[b,c] d G2[a,e]"
        );
        assert_eq!(
            many(&l, &["d", "a"], Some(1), Some(tid("c"))).unwrap(),
            "G1[b,a,d,c] G2[] e"
        );
        assert_eq!(
            many(&l, &["b", "c"], None, None).unwrap(),
            "a G1[] d G2[] e b c"
        );
        // naming a tag twice moves it once
        assert_eq!(
            many(&l, &["a", "a"], None, None).unwrap(),
            "G1[b,c] d G2[] e a"
        );
    }

    #[test]
    fn a_destination_among_the_moved_items_means_the_next_one_that_stays() {
        let l = sample();
        assert_eq!(
            many(&l, &["a", "d"], None, Some(tid("d"))).unwrap(),
            "G1[b,c] a d G2[] e"
        );
        assert_eq!(
            many(&l, &["e", "b"], Some(1), Some(tid("b"))).unwrap(),
            "a G1[b,e,c] d G2[]"
        );
        // nothing stays after it: the end of the destination
        assert_eq!(
            many(&l, &["a", "e"], None, Some(tid("e"))).unwrap(),
            "G1[b,c] d G2[] a e"
        );
        assert_eq!(many(&l, &["b", "c"], Some(1), Some(tid("b"))), None);
    }

    #[test]
    fn several_items_with_an_unknown_one_or_a_group_move_nothing() {
        let l = sample();
        let unknown = [tid("a"), ItemRef::Tag(9999)];
        assert_eq!(move_items_to(&l, &unknown, None, None), None);
        let with_group = [tid("a"), ItemRef::Group(1)];
        assert_eq!(move_items_to(&l, &with_group, None, None), None);
        let groups = [ItemRef::Group(1), ItemRef::Group(2)];
        assert_eq!(move_items_to(&l, &groups, None, None), None);
        assert_eq!(move_items_to(&l, &[], None, None), None);
    }

    #[test]
    fn move_to_places_a_tag_anywhere_at_the_top_level() {
        let l = sample();
        assert_eq!(
            to(&l, tid("e"), None, Some(tid("a"))).unwrap(),
            "e a G1[b,c] d G2[]"
        );
        assert_eq!(
            to(&l, tid("a"), None, Some(ItemRef::Group(2))).unwrap(),
            "G1[b,c] d a G2[] e"
        );
        assert_eq!(to(&l, tid("a"), None, None).unwrap(), "G1[b,c] d G2[] e a");
    }

    #[test]
    fn move_to_puts_a_tag_into_a_group_including_an_empty_one() {
        let l = sample();
        assert_eq!(
            to(&l, tid("e"), Some(1), Some(tid("b"))).unwrap(),
            "a G1[e,b,c] d G2[]"
        );
        assert_eq!(
            to(&l, tid("a"), Some(1), None).unwrap(),
            "G1[b,c,a] d G2[] e"
        );
        assert_eq!(
            to(&l, tid("a"), Some(2), None).unwrap(),
            "G1[b,c] d G2[a] e"
        );
    }

    #[test]
    fn move_to_reorders_within_and_takes_tags_out_of_a_group() {
        let l = sample();
        assert_eq!(
            to(&l, tid("c"), Some(1), Some(tid("b"))).unwrap(),
            "a G1[c,b] d G2[] e"
        );
        assert_eq!(
            to(&l, tid("b"), None, Some(tid("d"))).unwrap(),
            "a G1[c] b d G2[] e"
        );
        assert_eq!(to(&l, tid("b"), None, None).unwrap(), "a G1[c] d G2[] e b");
        assert_eq!(
            to(&l, tid("c"), Some(2), None).unwrap(),
            "a G1[b] d G2[c] e"
        );
    }

    #[test]
    fn move_to_moves_a_group_with_its_tags() {
        let l = sample();
        assert_eq!(
            to(&l, ItemRef::Group(1), None, None).unwrap(),
            "a d G2[] e G1[b,c]"
        );
        assert_eq!(
            to(&l, ItemRef::Group(2), None, Some(tid("a"))).unwrap(),
            "G2[] a G1[b,c] d e"
        );
    }

    #[test]
    fn move_to_the_current_position_is_nothing() {
        let l = sample();
        assert_eq!(to(&l, tid("a"), None, Some(ItemRef::Group(1))), None);
        assert_eq!(to(&l, tid("e"), None, None), None);
        assert_eq!(to(&l, tid("b"), Some(1), Some(tid("c"))), None);
        assert_eq!(to(&l, tid("c"), Some(1), None), None);
        assert_eq!(to(&l, ItemRef::Group(1), None, Some(tid("d"))), None);
        // in front of itself
        assert_eq!(to(&l, tid("a"), None, Some(tid("a"))), None);
        assert_eq!(
            to(&l, ItemRef::Group(1), None, Some(ItemRef::Group(1))),
            None
        );
    }

    #[test]
    fn move_to_ignores_requests_that_make_no_sense() {
        let l = sample();
        // unknown item, group or destination
        assert_eq!(to(&l, ItemRef::Tag(9999), None, None), None);
        assert_eq!(to(&l, ItemRef::Group(9999), None, None), None);
        assert_eq!(to(&l, tid("a"), Some(9999), None), None);
        assert_eq!(to(&l, tid("a"), None, Some(ItemRef::Tag(9999))), None);
        // a group inside a group
        assert_eq!(to(&l, ItemRef::Group(2), Some(1), None), None);
        assert_eq!(to(&l, ItemRef::Group(1), Some(1), None), None);
        // `before` is not directly inside the destination
        assert_eq!(to(&l, tid("a"), None, Some(tid("b"))), None);
        assert_eq!(to(&l, tid("a"), Some(1), Some(tid("d"))), None);
        assert_eq!(to(&l, tid("a"), Some(1), Some(ItemRef::Group(2))), None);
    }

    #[test]
    fn tags_from_two_groups_move_together() {
        let l = layout(vec![t("a"), g(1, &["b", "c"]), g(2, &["d", "e"]), t("f")]);
        assert_eq!(
            many(&l, &["d", "b"], None, None).unwrap(),
            "a G1[c] G2[e] f b d"
        );
        assert_eq!(
            many(&l, &["e", "c"], Some(1), Some(tid("b"))).unwrap(),
            "a G1[c,e,b] G2[d] f"
        );
        assert_eq!(
            many(&l, &["b", "d"], Some(2), Some(tid("e"))).unwrap(),
            "a G1[c] G2[b,d,e] f"
        );
    }

    /// Every choice of items against every destination, valid or not.
    #[test]
    fn no_move_loses_or_duplicates_anything() {
        fn contents(l: &TagLayout) -> Vec<ItemRef> {
            let mut all = display_order(l);
            all.sort_by_key(|x| match *x {
                ItemRef::Tag(id) => (0, id),
                ItemRef::Group(id) => (1, id),
            });
            all
        }
        let l = layout(vec![
            t("a"),
            g(1, &["b", "c"]),
            g(2, &["d"]),
            g(3, &[]),
            t("e"),
        ]);
        let tags: Vec<ItemRef> = flatten(&l).iter().map(|t| ItemRef::Tag(t.id)).collect();
        let mut choices: Vec<Vec<ItemRef>> = (1..1u32 << tags.len())
            .map(|mask| {
                (0..tags.len())
                    .filter(|i| mask & (1 << i) != 0)
                    .map(|i| tags[i])
                    .collect()
            })
            .collect();
        choices.extend([1, 2, 3].map(|id| vec![ItemRef::Group(id)]));
        let groups = [None, Some(1), Some(2), Some(3), Some(99)];
        let befores: Vec<Option<ItemRef>> = std::iter::once(None)
            .chain(display_order(&l).into_iter().map(Some))
            .collect();

        let mut moves = 0;
        for moved in &choices {
            for &group in &groups {
                for &before in &befores {
                    if let Some(next) = move_items_to(&l, moved, group, before) {
                        assert_eq!(
                            contents(&next),
                            contents(&l),
                            "{moved:?} to {group:?} before {before:?}: {}",
                            show(&next)
                        );
                        moves += 1;
                    }
                }
            }
        }
        assert!(moves > 100, "only {moves} moves were exercised");
    }

    #[test]
    fn remove_group_replaces_it_with_its_tags_in_place() {
        let l = sample();
        assert_eq!(show(&remove_group(&l, 1)), "a b c d G2[] e");
        assert_eq!(show(&remove_group(&l, 2)), "a G1[b,c] d e");
        assert_eq!(remove_group(&l, 99), l);
    }

    #[test]
    fn insert_group_at_top_adds_an_empty_group_first() {
        let l = layout(vec![t("a")]);
        assert_eq!(show(&insert_group_at_top(&l, 7, "x")), "G7[] a");
        assert_eq!(
            show(&insert_group_at_top(&TagLayout::default(), 7, "x")),
            "G7[]"
        );
    }

    #[test]
    fn assignments_number_top_level_and_each_group_from_zero() {
        let a = assignments(&sample());
        let tags: Vec<(i64, Option<i64>, i64)> = a
            .tags
            .iter()
            .map(|x| (x.id, x.group_id, x.sort_order))
            .collect();
        assert_eq!(
            tags,
            vec![
                (tag("a").id, None, 0),
                (tag("b").id, Some(1), 0),
                (tag("c").id, Some(1), 1),
                (tag("d").id, None, 2),
                (tag("e").id, None, 4),
            ]
        );
        let groups: Vec<(i64, i64)> = a.groups.iter().map(|x| (x.id, x.sort_order)).collect();
        assert_eq!(groups, vec![(1, 1), (2, 3)]);
    }

    #[test]
    fn assignments_of_an_empty_layout_are_empty() {
        assert_eq!(assignments(&TagLayout::default()), Assignments::default());
    }

    #[test]
    fn top_level_numbers_are_consecutive_across_tags_and_groups() {
        let a = assignments(&sample());
        let mut top: Vec<i64> = a
            .tags
            .iter()
            .filter(|x| x.group_id.is_none())
            .map(|x| x.sort_order)
            .chain(a.groups.iter().map(|x| x.sort_order))
            .collect();
        top.sort();
        assert_eq!(top, vec![0, 1, 2, 3, 4]);
    }

    #[test]
    fn flatten_expands_groups_in_place() {
        let l = sample();
        let names: Vec<&str> = flatten(&l).iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names, ["a", "b", "c", "d", "e"]);
    }

    fn row(
        id: i64,
        name: &str,
        order: Option<i64>,
        group: Option<i64>,
    ) -> (i64, String, Option<i64>, Option<i64>) {
        (id, name.to_string(), order, group)
    }

    fn grow(id: i64, name: &str, order: Option<i64>) -> (i64, String, Option<i64>) {
        (id, name.to_string(), order)
    }

    #[test]
    fn build_layout_without_groups_orders_by_number_then_name() {
        let tags = [
            row(1, "d", None, None),
            row(2, "b", Some(1), None),
            row(3, "a", None, None),
            row(4, "c", Some(0), None),
        ];
        let l = build_layout(&[], &tags);
        assert_eq!(show(&l), "c b a d");
    }

    #[test]
    fn build_layout_shares_one_number_line_between_tags_and_groups() {
        let groups = [grow(1, "g", Some(1))];
        let tags = [
            row(10, "t0", Some(0), None),
            row(11, "t2", Some(2), None),
            row(12, "in2", Some(1), Some(1)),
            row(13, "in1", Some(0), Some(1)),
        ];
        let l = build_layout(&groups, &tags);
        assert_eq!(show(&l), "t0 G1[in1,in2] t2");
    }

    #[test]
    fn build_layout_puts_unplaced_after_placed_by_name_for_groups_too() {
        let groups = [
            grow(1, "zg", None),
            grow(2, "ag", None),
            grow(3, "pg", Some(5)),
        ];
        let tags = [
            row(10, "m", None, None),
            row(11, "x", Some(9), None),
            row(12, "n2", None, Some(1)),
            row(13, "n1", None, Some(1)),
            row(14, "p", Some(3), Some(1)),
        ];
        let l = build_layout(&groups, &tags);
        // placed: pg(5), x(9); then unplaced by name: ag, m, zg
        assert_eq!(show(&l), "G3[] x G2[] m G1[p,n1,n2]");
    }

    #[test]
    fn build_layout_treats_a_dangling_group_id_as_top_level() {
        let groups = [grow(1, "g", Some(0))];
        let tags = [
            row(10, "a", Some(1), Some(99)),
            row(11, "b", Some(2), Some(1)),
        ];
        let l = build_layout(&groups, &tags);
        assert_eq!(show(&l), "G1[b] a");
        assert_eq!(sorted_tag_ids(&l), vec![10, 11]);
    }

    #[test]
    fn build_layout_keeps_empty_groups_and_is_empty_for_no_rows() {
        assert_eq!(show(&build_layout(&[grow(1, "g", None)], &[])), "G1[]");
        assert_eq!(build_layout(&[], &[]), TagLayout::default());
    }

    #[test]
    fn assignments_round_trip_through_build_layout() {
        let l = sample();
        let a = assignments(&l);
        let groups: Vec<_> = l
            .items
            .iter()
            .filter_map(|i| match i {
                LayoutItem::Group(g) => Some(g),
                _ => None,
            })
            .map(|g| {
                let o = a.groups.iter().find(|x| x.id == g.id).unwrap().sort_order;
                (g.id, g.name.clone(), Some(o))
            })
            .collect();
        let tags: Vec<_> = flatten(&l)
            .iter()
            .map(|t| {
                let x = a.tags.iter().find(|x| x.id == t.id).unwrap();
                (t.id, t.name.clone(), Some(x.sort_order), x.group_id)
            })
            .collect();
        assert_eq!(build_layout(&groups, &tags), l);
    }

    #[test]
    fn parse_helpers_accept_only_known_words() {
        assert_eq!(ItemRef::parse("tag", 1), Some(ItemRef::Tag(1)));
        assert_eq!(ItemRef::parse("group", 2), Some(ItemRef::Group(2)));
        assert_eq!(ItemRef::parse("Tag", 1), None);
    }
}
