//! Display layout of the registered folders, built on the same top-level
//! column of items and groups as `tag_layout`, so the move and renumber rules
//! are shared.
//!
//! Folders have no numeric id of their own: inside the layout a folder is
//! identified by its index in the watch folder list the layout was built from.
//! The index is only meaningful together with that same list, so it never
//! leaves the backend; everything outside speaks in paths.

use std::collections::HashMap;

use crate::tag_layout::{self, ItemRef, LayoutItem, TagLayout};

/// Where a folder is shown: its group (`None` = top level) and position.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FolderPlacement {
    pub path: String,
    pub group_id: Option<i64>,
    pub sort_order: i64,
}

/// A top-level entry of the layout, in terms of paths.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FolderLayoutItem {
    Folder(String),
    Group {
        id: i64,
        name: String,
        folders: Vec<String>,
    },
}

/// Builds the layout. `groups` are `(id, name, sort_order)`. `folders` decides
/// which folders exist: a placement for any other path is ignored, and a folder
/// without a placement goes after the placed items, in `folders` order.
pub fn build_layout(
    folders: &[String],
    groups: &[(i64, String, Option<i64>)],
    placements: &[FolderPlacement],
) -> TagLayout {
    let by_path: HashMap<&str, &FolderPlacement> =
        placements.iter().map(|p| (p.path.as_str(), p)).collect();
    let rows: Vec<(i64, String, Option<i64>, Option<i64>)> = folders
        .iter()
        .enumerate()
        .map(|(index, path)| {
            let placement = by_path.get(path.as_str());
            (
                index as i64,
                // The shared sort falls back to (name, id); an empty name makes
                // unplaced folders keep the list order instead of sorting by path.
                String::new(),
                placement.map(|p| p.sort_order),
                placement.and_then(|p| p.group_id),
            )
        })
        .collect();
    tag_layout::build_layout(groups, &rows)
}

/// The item that refers to the folder `path`; `None` when it is not in
/// `folders`.
pub fn folder_ref(folders: &[String], path: &str) -> Option<ItemRef> {
    folders
        .iter()
        .position(|f| f == path)
        .map(|index| ItemRef::Tag(index as i64))
}

fn path_of(folders: &[String], id: i64) -> String {
    // Ids only come from `build_layout` over the same list.
    folders[id as usize].clone()
}

/// The layout with paths in place of indexes. `folders` must be the list the
/// layout was built from.
pub fn items(layout: &TagLayout, folders: &[String]) -> Vec<FolderLayoutItem> {
    layout
        .items
        .iter()
        .map(|item| match item {
            LayoutItem::Tag(f) => FolderLayoutItem::Folder(path_of(folders, f.id)),
            LayoutItem::Group(g) => FolderLayoutItem::Group {
                id: g.id,
                name: g.name.clone(),
                folders: g.tags.iter().map(|f| path_of(folders, f.id)).collect(),
            },
        })
        .collect()
}

/// Every folder in display order, groups expanded in place.
pub fn display_order(layout: &TagLayout, folders: &[String]) -> Vec<String> {
    tag_layout::flatten(layout)
        .into_iter()
        .map(|f| path_of(folders, f.id))
        .collect()
}

/// The rows to store: a placement for every folder and a number for every
/// group.
pub fn assignments(
    layout: &TagLayout,
    folders: &[String],
) -> (Vec<FolderPlacement>, Vec<tag_layout::GroupAssignment>) {
    let a = tag_layout::assignments(layout);
    let placements = a
        .tags
        .into_iter()
        .map(|f| FolderPlacement {
            path: path_of(folders, f.id),
            group_id: f.group_id,
            sort_order: f.sort_order,
        })
        .collect();
    (placements, a.groups)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tag_layout::Direction::{self, Down, Up};

    fn v(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    fn place(path: &str, group_id: Option<i64>, sort_order: i64) -> FolderPlacement {
        FolderPlacement {
            path: path.to_string(),
            group_id,
            sort_order,
        }
    }

    fn group(id: i64, name: &str, order: Option<i64>) -> (i64, String, Option<i64>) {
        (id, name.to_string(), order)
    }

    /// "a" = top-level folder, "G1[b,c]" = group with id 1.
    fn show(layout: &TagLayout, folders: &[String]) -> String {
        items(layout, folders)
            .into_iter()
            .map(|i| match i {
                FolderLayoutItem::Folder(p) => p,
                FolderLayoutItem::Group { id, folders, .. } => {
                    format!("G{id}[{}]", folders.join(","))
                }
            })
            .collect::<Vec<_>>()
            .join(" ")
    }

    fn mv(layout: &TagLayout, folders: &[String], path: &str, d: Direction) -> TagLayout {
        tag_layout::move_item(layout, folder_ref(folders, path).unwrap(), d).unwrap()
    }

    #[test]
    fn folders_without_placements_keep_the_list_order_not_path_order() {
        let folders = v(&["c", "a", "b"]);
        let layout = build_layout(&folders, &[], &[]);
        assert_eq!(show(&layout, &folders), "c a b");
        assert_eq!(display_order(&layout, &folders), folders);
    }

    #[test]
    fn unplaced_folders_come_after_placed_folders_and_groups() {
        let folders = v(&["new2", "a", "new1", "b"]);
        let layout = build_layout(
            &folders,
            &[group(1, "g", Some(1))],
            &[place("a", None, 0), place("b", Some(1), 0)],
        );
        assert_eq!(show(&layout, &folders), "a G1[b] new2 new1");
    }

    #[test]
    fn a_dangling_group_reads_as_top_level_and_unknown_placements_are_ignored() {
        let folders = v(&["a", "b"]);
        let layout = build_layout(
            &folders,
            &[],
            &[place("b", Some(9), 0), place("gone", None, 1)],
        );
        assert_eq!(show(&layout, &folders), "b a");
    }

    #[test]
    fn empty_groups_are_kept() {
        let layout = build_layout(&[], &[group(1, "g", Some(0))], &[]);
        assert_eq!(show(&layout, &[]), "G1[]");
        assert!(display_order(&layout, &[]).is_empty());
    }

    #[test]
    fn moving_in_and_out_of_a_group_never_loses_or_adds_folders() {
        let folders = v(&["a", "b", "c"]);
        let layout = build_layout(&folders, &[], &[]);
        let layout = tag_layout::insert_group_at_top(&layout, 1, "g");
        assert_eq!(show(&layout, &folders), "G1[] a b c");

        let layout = mv(&layout, &folders, "a", Up);
        assert_eq!(show(&layout, &folders), "G1[a] b c");
        let layout = mv(&layout, &folders, "a", Down);
        assert_eq!(show(&layout, &folders), "G1[] a b c");
        let layout = mv(&layout, &folders, "b", Up);
        assert_eq!(show(&layout, &folders), "G1[] b a c");
        let layout = mv(&layout, &folders, "b", Up);
        assert_eq!(show(&layout, &folders), "G1[b] a c");

        let mut order = display_order(&layout, &folders);
        order.sort();
        assert_eq!(order, folders);
    }

    #[test]
    fn assignments_round_trip_by_path_even_after_the_list_is_reordered() {
        let folders = v(&["a", "b", "c"]);
        let layout = build_layout(
            &folders,
            &[group(1, "g", Some(0))],
            &[place("c", Some(1), 0), place("b", None, 1)],
        );
        assert_eq!(show(&layout, &folders), "G1[c] b a");
        let (placements, groups) = assignments(&layout, &folders);
        assert_eq!(placements.len(), folders.len());

        let reordered = display_order(&layout, &folders);
        assert_eq!(reordered, v(&["c", "b", "a"]));
        let groups: Vec<_> = groups
            .iter()
            .map(|g| group(g.id, "g", Some(g.sort_order)))
            .collect();
        let rebuilt = build_layout(&reordered, &groups, &placements);
        assert_eq!(show(&rebuilt, &reordered), "G1[c] b a");
    }

    #[test]
    fn an_unregistered_path_has_no_ref() {
        assert_eq!(folder_ref(&v(&["a"]), "z"), None);
        assert_eq!(folder_ref(&v(&["a", "b"]), "b"), Some(ItemRef::Tag(1)));
    }
}
