//! Folder group commands. Thin passthroughs to `db::queries`; folders are
//! referred to by path. None of these change which folders are watched, so the
//! watch manager is not reconfigured.

use gb_core::folder_layout::FolderLayoutItem;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::{queries, Db};

/// A top-level entry of the folder layout.
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FolderLayoutItemDto {
    Folder {
        path: String,
    },
    Group {
        id: i64,
        name: String,
        folders: Vec<String>,
    },
}

impl From<FolderLayoutItem> for FolderLayoutItemDto {
    fn from(item: FolderLayoutItem) -> Self {
        match item {
            FolderLayoutItem::Folder(path) => FolderLayoutItemDto::Folder { path },
            FolderLayoutItem::Group { id, name, folders } => {
                FolderLayoutItemDto::Group { id, name, folders }
            }
        }
    }
}

/// What a move refers to.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FolderItemRefDto {
    Folder { path: String },
    Group { id: i64 },
}

impl From<FolderItemRefDto> for queries::FolderItemRef {
    fn from(item: FolderItemRefDto) -> Self {
        match item {
            FolderItemRefDto::Folder { path } => queries::FolderItemRef::Folder(path),
            FolderItemRefDto::Group { id } => queries::FolderItemRef::Group(id),
        }
    }
}

fn layout_dto(
    result: anyhow::Result<Vec<FolderLayoutItem>>,
) -> Result<Vec<FolderLayoutItemDto>, String> {
    result
        .map(|items| items.into_iter().map(FolderLayoutItemDto::from).collect())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_folder_layout(db: State<Db>) -> Result<Vec<FolderLayoutItemDto>, String> {
    layout_dto(queries::get_folder_layout(&db.read_pool))
}

/// Moves folders, or one group, to the drop position: into the group `group_id`
/// (none = top level), in front of `before` (none = at the end).
#[tauri::command]
pub fn move_folder_layout_item_to(
    db: State<Db>,
    items: Vec<FolderItemRefDto>,
    group_id: Option<i64>,
    before: Option<FolderItemRefDto>,
) -> Result<Vec<FolderLayoutItemDto>, String> {
    let mut conn = db.writer.lock().unwrap();
    move_to(&mut conn, items, group_id, before)
}

fn move_to(
    conn: &mut rusqlite::Connection,
    items: Vec<FolderItemRefDto>,
    group_id: Option<i64>,
    before: Option<FolderItemRefDto>,
) -> Result<Vec<FolderLayoutItemDto>, String> {
    let items: Vec<queries::FolderItemRef> = items.into_iter().map(Into::into).collect();
    let before = before.map(queries::FolderItemRef::from);
    layout_dto(queries::move_folder_layout_item_to(
        conn,
        &items,
        group_id,
        before.as_ref(),
    ))
}

#[tauri::command]
pub fn create_folder_group(
    db: State<Db>,
    name: String,
) -> Result<Vec<FolderLayoutItemDto>, String> {
    let mut conn = db.writer.lock().unwrap();
    layout_dto(queries::create_folder_group(&mut conn, &name))
}

#[tauri::command]
pub fn rename_folder_group(
    db: State<Db>,
    id: i64,
    name: String,
) -> Result<Vec<FolderLayoutItemDto>, String> {
    let mut conn = db.writer.lock().unwrap();
    layout_dto(queries::rename_folder_group(&mut conn, id, &name))
}

#[tauri::command]
pub fn delete_folder_group(db: State<Db>, id: i64) -> Result<Vec<FolderLayoutItemDto>, String> {
    let mut conn = db.writer.lock().unwrap();
    layout_dto(queries::delete_folder_group(&mut conn, id))
}

#[tauri::command]
pub fn get_collapsed_folder_groups(db: State<Db>) -> Result<Vec<i64>, String> {
    let conn = db.read_pool.get().map_err(|e| e.to_string())?;
    queries::get_collapsed_folder_groups(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_collapsed_folder_groups(db: State<Db>, ids: Vec<i64>) -> Result<(), String> {
    let conn = db.writer.lock().unwrap();
    queries::set_collapsed_folder_groups(&conn, &ids).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_collapsed_folder_dialog_groups(db: State<Db>) -> Result<Vec<i64>, String> {
    let conn = db.read_pool.get().map_err(|e| e.to_string())?;
    queries::get_collapsed_folder_dialog_groups(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_collapsed_folder_dialog_groups(db: State<Db>, ids: Vec<i64>) -> Result<(), String> {
    let conn = db.writer.lock().unwrap();
    queries::set_collapsed_folder_dialog_groups(&conn, &ids).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(path: &str) -> FolderItemRefDto {
        FolderItemRefDto::Folder { path: path.into() }
    }

    fn show(items: Vec<FolderLayoutItemDto>) -> String {
        items
            .into_iter()
            .map(|i| match i {
                FolderLayoutItemDto::Folder { path } => path,
                FolderLayoutItemDto::Group { folders, .. } => format!("[{}]", folders.join(",")),
            })
            .collect::<Vec<_>>()
            .join(" ")
    }

    #[test]
    fn move_to_saves_the_drop_position_and_ignores_unregistered_paths() {
        let (_dir, db) = crate::db::test_support::init_temp_db();
        let mut conn = db.writer.lock().unwrap();
        queries::set_watch_folders(&conn, &["a".into(), "b".into(), "c".into()]).unwrap();
        queries::create_folder_group(&mut conn, "g").unwrap();
        let group = match &queries::get_folder_layout(&db.read_pool).unwrap()[0] {
            FolderLayoutItem::Group { id, .. } => *id,
            other => panic!("expected the new group first: {other:?}"),
        };

        let moved = move_to(&mut conn, vec![folder("c")], Some(group), None).unwrap();
        assert_eq!(show(moved), "[c] a b");
        let moved = move_to(&mut conn, vec![folder("b")], None, Some(folder("a"))).unwrap();
        assert_eq!(show(moved), "[c] b a");

        // A vanished `before` is not treated as "at the end".
        let unchanged = move_to(&mut conn, vec![folder("b")], None, Some(folder("gone"))).unwrap();
        assert_eq!(show(unchanged), "[c] b a");
        let unchanged = move_to(&mut conn, vec![folder("gone")], None, None).unwrap();
        assert_eq!(show(unchanged), "[c] b a");

        let stored = queries::get_folder_layout(&db.read_pool).unwrap();
        assert_eq!(
            show(stored.into_iter().map(Into::into).collect()),
            "[c] b a"
        );
        assert_eq!(queries::get_watch_folders(&conn).unwrap(), ["c", "b", "a"]);

        let before_group = Some(FolderItemRefDto::Group { id: group });
        let moved = move_to(&mut conn, vec![folder("a")], None, before_group).unwrap();
        assert_eq!(show(moved), "a [c] b");
    }

    /// The frontend types mirror these exact shapes.
    #[test]
    fn dto_json_shapes_are_pinned() {
        let dto = layout_dto(Ok(vec![
            FolderLayoutItem::Folder(r"D:\a".into()),
            FolderLayoutItem::Group {
                id: 7,
                name: "g".into(),
                folders: vec![r"D:\b".into()],
            },
        ]))
        .unwrap();
        assert_eq!(
            serde_json::to_value(dto).unwrap(),
            serde_json::json!([
                {"kind": "folder", "path": r"D:\a"},
                {"kind": "group", "id": 7, "name": "g", "folders": [r"D:\b"]},
            ])
        );

        let item: FolderItemRefDto =
            serde_json::from_value(serde_json::json!({"kind": "folder", "path": "p"})).unwrap();
        assert_eq!(
            queries::FolderItemRef::from(item),
            queries::FolderItemRef::Folder("p".into())
        );
        let item: FolderItemRefDto =
            serde_json::from_value(serde_json::json!({"kind": "group", "id": 3})).unwrap();
        assert_eq!(
            queries::FolderItemRef::from(item),
            queries::FolderItemRef::Group(3)
        );
    }
}
