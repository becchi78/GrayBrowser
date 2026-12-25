//! Tag CRUD commands. Thin passthroughs to `db::queries`' already
//! app-layer-integrity-guaranteed tag functions -- no additional
//! business logic lives here beyond DTO mapping and error stringification.

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::{queries, Db};
use crate::events::{CatalogNotifier, TauriCatalogNotifier};

#[derive(Serialize, Clone)]
pub struct TagDto {
    pub id: i64,
    pub name: String,
}

impl From<queries::TagRow> for TagDto {
    fn from(row: queries::TagRow) -> Self {
        Self {
            id: row.id,
            name: row.name,
        }
    }
}

/// Assigns a tag (by raw, user-typed name) to a video. Errors (invalid name,
/// unknown `video_id`) are surfaced as strings for the frontend to display,
/// not swallowed -- e.g. tagging a video that went offline/was removed
/// between the grid loading and the user acting on it.
#[tauri::command]
pub fn assign_tag(
    app: tauri::AppHandle,
    db: State<Db>,
    video_id: String,
    tag_name: String,
) -> Result<TagDto, String> {
    let mut conn = db.writer.lock().unwrap();
    let tag = queries::assign_tag_to_video(&mut conn, &video_id, &tag_name)
        .map(TagDto::from)
        .map_err(|e| e.to_string())?;
    TauriCatalogNotifier::new(app).notify_changed();
    Ok(tag)
}

/// Assigns several tags to many videos at once, all or nothing. Videos that
/// already have a tag or no longer exist are skipped rather than failing the
/// batch; an invalid name fails the whole call before anything is written.
// async: a large batch holds the writer lock for the whole transaction, so
// keep it off the main thread.
#[tauri::command(async)]
pub fn assign_tags_to_videos(
    app: tauri::AppHandle,
    db: State<Db>,
    video_ids: Vec<String>,
    tag_names: Vec<String>,
) -> Result<(), String> {
    let mut conn = db.writer.lock().unwrap();
    queries::assign_tags_to_videos(&mut conn, &video_ids, &tag_names).map_err(|e| e.to_string())?;
    drop(conn);
    TauriCatalogNotifier::new(app).notify_changed();
    Ok(())
}

/// Un-assigns several tags from many videos in one transaction. Does not
/// delete the tags themselves; a failure leaves every video as it was.
// async: a large batch holds the writer lock for the whole transaction, so
// keep it off the main thread.
#[tauri::command(async)]
pub fn remove_tags_from_videos(
    app: tauri::AppHandle,
    db: State<Db>,
    video_ids: Vec<String>,
    tag_ids: Vec<i64>,
) -> Result<(), String> {
    let mut conn = db.writer.lock().unwrap();
    queries::remove_tags_from_videos(&mut conn, &video_ids, &tag_ids).map_err(|e| e.to_string())?;
    drop(conn);
    TauriCatalogNotifier::new(app).notify_changed();
    Ok(())
}

/// The tags carried by the given videos, each with how many of those videos
/// carry it (`video_count`), so the UI can tell a tag on every selected video
/// from one on only some.
#[tauri::command(async)]
pub fn list_tag_usage_for_videos(
    db: State<Db>,
    video_ids: Vec<String>,
) -> Result<Vec<TagWithCountDto>, String> {
    queries::list_tag_usage_for_videos(&db.read_pool, &video_ids)
        .map(|rows| rows.into_iter().map(TagWithCountDto::from).collect())
        .map_err(|e| e.to_string())
}

/// Un-assigns a tag from a video. Does not delete the tag itself (see
/// `queries::remove_tag_from_video`'s doc comment).
#[tauri::command]
pub fn remove_tag(
    app: tauri::AppHandle,
    db: State<Db>,
    video_id: String,
    tag_id: i64,
) -> Result<(), String> {
    let conn = db.writer.lock().unwrap();
    queries::remove_tag_from_video(&conn, &video_id, tag_id).map_err(|e| e.to_string())?;
    TauriCatalogNotifier::new(app).notify_changed();
    Ok(())
}

#[tauri::command]
pub fn list_tags_for_video(db: State<Db>, video_id: String) -> Result<Vec<TagDto>, String> {
    queries::list_tags_for_video(&db.read_pool, &video_id)
        .map(|rows| rows.into_iter().map(TagDto::from).collect())
        .map_err(|e| e.to_string())
}

/// Every known tag, for a simple existing-tag suggestion list while typing
/// (not an incremental tag search/management screen).
#[tauri::command]
pub fn list_all_tags(db: State<Db>) -> Result<Vec<TagDto>, String> {
    queries::list_all_tags(&db.read_pool)
        .map(|rows| rows.into_iter().map(TagDto::from).collect())
        .map_err(|e| e.to_string())
}

#[derive(Serialize, Clone)]
pub struct TagWithCountDto {
    pub id: i64,
    pub name: String,
    pub video_count: i64,
}

impl From<queries::TagWithCountRow> for TagWithCountDto {
    fn from(row: queries::TagWithCountRow) -> Self {
        Self {
            id: row.id,
            name: row.name,
            video_count: row.video_count,
        }
    }
}

/// Deletes a tag and detaches it from every video. Notifies a catalog change
/// because the video list shows each video's tags.
#[tauri::command]
pub fn delete_tag(app: tauri::AppHandle, db: State<Db>, tag_id: i64) -> Result<(), String> {
    {
        let mut conn = db.writer.lock().unwrap();
        queries::delete_tag(&mut conn, tag_id).map_err(|e| e.to_string())?;
    }
    TauriCatalogNotifier::new(app).notify_changed();
    Ok(())
}

/// Renames a tag and returns the resulting layout. Notifies a catalog change
/// because the video list shows each video's tags.
#[tauri::command]
pub fn rename_tag(
    app: tauri::AppHandle,
    db: State<Db>,
    id: i64,
    name: String,
) -> Result<Vec<TagLayoutItemDto>, String> {
    let rows = {
        let mut conn = db.writer.lock().unwrap();
        queries::rename_tag(&mut conn, id, &name).map_err(|e| e.to_string())?
    };
    TauriCatalogNotifier::new(app).notify_changed();
    Ok(layout_dto(rows))
}

/// A top-level entry of the left-pane tag layout.
#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TagLayoutItemDto {
    Tag(TagWithCountDto),
    Group {
        id: i64,
        name: String,
        tags: Vec<TagWithCountDto>,
    },
}

impl From<queries::LayoutItemRow> for TagLayoutItemDto {
    fn from(row: queries::LayoutItemRow) -> Self {
        match row {
            queries::LayoutItemRow::Tag(t) => TagLayoutItemDto::Tag(t.into()),
            queries::LayoutItemRow::Group { id, name, tags } => TagLayoutItemDto::Group {
                id,
                name,
                tags: tags.into_iter().map(TagWithCountDto::from).collect(),
            },
        }
    }
}

fn layout_dto(rows: Vec<queries::LayoutItemRow>) -> Vec<TagLayoutItemDto> {
    rows.into_iter().map(TagLayoutItemDto::from).collect()
}

/// Ungrouped tags and tag groups in display order, tags with their video
/// counts.
///
/// `async` so the per-tag count query doesn't occupy the main thread.
#[tauri::command(async)]
pub fn get_tag_layout(db: State<Db>) -> Result<Vec<TagLayoutItemDto>, String> {
    queries::get_tag_layout(&db.read_pool)
        .map(layout_dto)
        .map_err(|e| e.to_string())
}

/// A tag or group named by the UI in a move.
#[derive(Deserialize)]
pub struct TagItemRefDto {
    kind: String,
    id: i64,
}

/// Moves tags, or one group, to the drop position: into the group `group_id`
/// (none = top level), in front of `before` (none = at the end). Not a catalog
/// change, so no notification is sent.
#[tauri::command]
pub fn move_tag_layout_item_to(
    db: State<Db>,
    items: Vec<TagItemRefDto>,
    group_id: Option<i64>,
    before: Option<TagItemRefDto>,
) -> Result<Vec<TagLayoutItemDto>, String> {
    let mut conn = db.writer.lock().unwrap();
    move_to(&mut conn, items, group_id, before)
}

fn move_to(
    conn: &mut rusqlite::Connection,
    items: Vec<TagItemRefDto>,
    group_id: Option<i64>,
    before: Option<TagItemRefDto>,
) -> Result<Vec<TagLayoutItemDto>, String> {
    let parse = |r: TagItemRefDto| {
        gb_core::tag_layout::ItemRef::parse(&r.kind, r.id)
            .ok_or_else(|| format!("unknown kind: {}", r.kind))
    };
    let items = items
        .into_iter()
        .map(parse)
        .collect::<Result<Vec<_>, _>>()?;
    let before = before.map(parse).transpose()?;
    queries::move_tag_layout_item_to(conn, &items, group_id, before)
        .map(layout_dto)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_tag_group(db: State<Db>, name: String) -> Result<Vec<TagLayoutItemDto>, String> {
    let mut conn = db.writer.lock().unwrap();
    queries::create_tag_group(&mut conn, &name)
        .map(layout_dto)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rename_tag_group(
    db: State<Db>,
    id: i64,
    name: String,
) -> Result<Vec<TagLayoutItemDto>, String> {
    let mut conn = db.writer.lock().unwrap();
    queries::rename_tag_group(&mut conn, id, &name)
        .map(layout_dto)
        .map_err(|e| e.to_string())
}

/// Deletes a group; its tags stay at the top level. No video's tags change, so
/// no catalog notification is sent.
#[tauri::command]
pub fn delete_tag_group(db: State<Db>, id: i64) -> Result<Vec<TagLayoutItemDto>, String> {
    let mut conn = db.writer.lock().unwrap();
    queries::delete_tag_group(&mut conn, id)
        .map(layout_dto)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_collapsed_tag_groups(db: State<Db>) -> Result<Vec<i64>, String> {
    let conn = db.read_pool.get().map_err(|e| e.to_string())?;
    queries::get_collapsed_tag_groups(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_collapsed_tag_groups(db: State<Db>, ids: Vec<i64>) -> Result<(), String> {
    let conn = db.writer.lock().unwrap();
    queries::set_collapsed_tag_groups(&conn, &ids).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_collapsed_tag_dialog_groups(db: State<Db>) -> Result<Vec<i64>, String> {
    let conn = db.read_pool.get().map_err(|e| e.to_string())?;
    queries::get_collapsed_tag_dialog_groups(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_collapsed_tag_dialog_groups(db: State<Db>, ids: Vec<i64>) -> Result<(), String> {
    let conn = db.writer.lock().unwrap();
    queries::set_collapsed_tag_dialog_groups(&conn, &ids).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn count(id: i64, name: &str, video_count: i64) -> queries::TagWithCountRow {
        queries::TagWithCountRow {
            id,
            name: name.to_string(),
            video_count,
        }
    }

    #[test]
    fn move_to_saves_the_drop_position_and_rejects_unknown_kinds() {
        let (_dir, db) = crate::db::test_support::init_temp_db();
        let mut conn = db.writer.lock().unwrap();
        queries::create_tag_group(&mut conn, "g").unwrap();
        conn.execute("INSERT INTO tags (name) VALUES ('a'), ('b')", [])
            .unwrap();
        let tag_id = |name: &str| -> i64 {
            conn.query_row("SELECT id FROM tags WHERE name = ?1", [name], |r| r.get(0))
                .unwrap()
        };
        let group: i64 = conn
            .query_row("SELECT id FROM tag_groups", [], |r| r.get(0))
            .unwrap();
        let (a, b) = (tag_id("a"), tag_id("b"));
        let before = |kind: &str, id| {
            Some(TagItemRefDto {
                kind: kind.into(),
                id,
            })
        };
        let json = |rows: Vec<TagLayoutItemDto>| serde_json::to_value(rows).unwrap();
        let tag =
            |id: i64, name: &str| serde_json::json!({"id": id, "name": name, "video_count": 0});

        let item = |kind: &str, id| TagItemRefDto {
            kind: kind.into(),
            id,
        };

        move_to(&mut conn, vec![item("tag", a)], Some(group), None).unwrap();
        // Against the name order, so that only the saved order can produce it.
        let moved = move_to(
            &mut conn,
            vec![item("tag", b)],
            Some(group),
            before("tag", a),
        )
        .unwrap();
        let expected = serde_json::json!([
            {"kind": "group", "id": group, "name": "g", "tags": [tag(b, "b"), tag(a, "a")]},
        ]);
        assert_eq!(json(moved), expected);

        assert!(move_to(&mut conn, vec![item("video", a)], None, None).is_err());
        assert!(move_to(&mut conn, vec![item("tag", a)], None, before("video", 1)).is_err());
        let stored = queries::get_tag_layout(&db.read_pool).unwrap();
        assert_eq!(json(layout_dto(stored)), expected);

        let moved = move_to(
            &mut conn,
            vec![item("tag", a)],
            None,
            before("group", group),
        )
        .unwrap();
        assert_eq!(
            json(moved),
            serde_json::json!([
                {"kind": "tag", "id": a, "name": "a", "video_count": 0},
                {"kind": "group", "id": group, "name": "g", "tags": [tag(b, "b")]},
            ])
        );

        // Both at once keep their display order (a is above b).
        let both = vec![item("tag", b), item("tag", a)];
        let moved = move_to(&mut conn, both, Some(group), None).unwrap();
        assert_eq!(
            json(moved),
            serde_json::json!([
                {"kind": "group", "id": group, "name": "g", "tags": [tag(a, "a"), tag(b, "b")]},
            ])
        );
    }

    /// The frontend types mirror this exact shape.
    #[test]
    fn layout_dto_json_shape_is_pinned() {
        let dto = layout_dto(vec![
            queries::LayoutItemRow::Tag(count(1, "a", 3)),
            queries::LayoutItemRow::Group {
                id: 7,
                name: "g".into(),
                tags: vec![count(2, "b", 0), count(3, "c", 5)],
            },
            queries::LayoutItemRow::Group {
                id: 8,
                name: "empty".into(),
                tags: vec![],
            },
        ]);
        assert_eq!(
            serde_json::to_value(dto).unwrap(),
            serde_json::json!([
                {"kind": "tag", "id": 1, "name": "a", "video_count": 3},
                {"kind": "group", "id": 7, "name": "g", "tags": [
                    {"id": 2, "name": "b", "video_count": 0},
                    {"id": 3, "name": "c", "video_count": 5},
                ]},
                {"kind": "group", "id": 8, "name": "empty", "tags": []},
            ])
        );
    }
}
