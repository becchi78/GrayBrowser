//! Folder groups and where each registered folder is shown. The folder list
//! itself stays in the `watch_folders` setting; every layout edit rewrites it
//! in display order so that other readers of the list (scans, the sidebar
//! counts) follow what the user sees.

use anyhow::{anyhow, bail};
use gb_core::folder_layout::{self, FolderLayoutItem, FolderPlacement};
use gb_core::tag_layout::{self, Direction, ItemRef, TagLayout};
use r2d2_sqlite::SqliteConnectionManager;
use rusqlite::{params, Connection, OptionalExtension, Transaction};

use super::{get_watch_folders, set_watch_folders};

/// What a move refers to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FolderItemRef {
    Folder(String),
    Group(i64),
}

fn load_layout(conn: &Connection, folders: &[String]) -> rusqlite::Result<TagLayout> {
    let groups = conn
        .prepare("SELECT id, name, sort_order FROM folder_groups")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let placements = conn
        .prepare("SELECT folder_path, group_id, sort_order FROM folder_placements")?
        .query_map([], |r| {
            Ok(FolderPlacement {
                path: r.get(0)?,
                group_id: r.get(1)?,
                sort_order: r.get(2)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(folder_layout::build_layout(folders, &groups, &placements))
}

/// Rewrites every placement rather than only the moved ones, so stale numbers
/// and rows for folders no longer registered cannot survive a save. The caller
/// owns the transaction.
fn save_layout(tx: &Transaction, layout: &TagLayout, folders: &[String]) -> anyhow::Result<()> {
    let (placements, groups) = folder_layout::assignments(layout, folders);
    tx.execute("DELETE FROM folder_placements", [])?;
    let mut insert = tx.prepare(
        "INSERT OR REPLACE INTO folder_placements (folder_path, group_id, sort_order)
         VALUES (?1, ?2, ?3)",
    )?;
    for p in &placements {
        insert.execute(params![p.path, p.group_id, p.sort_order])?;
    }
    let mut update = tx.prepare("UPDATE folder_groups SET sort_order = ?1 WHERE id = ?2")?;
    for g in &groups {
        update.execute(params![g.sort_order, g.id])?;
    }
    set_watch_folders(tx, &folder_layout::display_order(layout, folders))?;
    Ok(())
}

/// Registered folders and folder groups in display order.
pub fn get_folder_layout(
    pool: &r2d2::Pool<SqliteConnectionManager>,
) -> anyhow::Result<Vec<FolderLayoutItem>> {
    let mut conn = pool.get()?;
    // One transaction so the folder list and the placements come from a single
    // snapshot.
    let tx = conn.transaction()?;
    let folders = get_watch_folders(&tx)?;
    let layout = load_layout(&tx, &folders)?;
    Ok(folder_layout::items(&layout, &folders))
}

/// Runs `edit` on the current layout and stores the result, all in one
/// transaction. `edit` returning `None` writes nothing.
fn edit_layout(
    conn: &mut Connection,
    edit: impl FnOnce(&Transaction, &[String], TagLayout) -> anyhow::Result<Option<TagLayout>>,
) -> anyhow::Result<Vec<FolderLayoutItem>> {
    let tx = conn.transaction()?;
    let folders = get_watch_folders(&tx)?;
    let current = load_layout(&tx, &folders)?;
    let layout = match edit(&tx, &folders, current.clone())? {
        Some(next) => {
            save_layout(&tx, &next, &folders)?;
            next
        }
        None => current,
    };
    let items = folder_layout::items(&layout, &folders);
    tx.commit()?;
    Ok(items)
}

/// Moves a folder or group one step in the visible order. At an edge, or for
/// something no longer registered, nothing changes.
pub fn move_folder_layout_item(
    conn: &mut Connection,
    item: &FolderItemRef,
    direction: Direction,
) -> anyhow::Result<Vec<FolderLayoutItem>> {
    edit_layout(conn, |_, folders, layout| {
        let item = item_ref(folders, item);
        Ok(item.and_then(|item| tag_layout::move_item(&layout, item, direction)))
    })
}

/// Moves a folder or group into `group` (`None` = top level), in front of
/// `before` (`None` = at the end). Nothing changes when either of them is no
/// longer registered.
pub fn move_folder_layout_item_to(
    conn: &mut Connection,
    item: &FolderItemRef,
    group: Option<i64>,
    before: Option<&FolderItemRef>,
) -> anyhow::Result<Vec<FolderLayoutItem>> {
    edit_layout(conn, |_, folders, layout| {
        let Some(item) = item_ref(folders, item) else {
            return Ok(None);
        };
        // An unresolvable `before` must not fall back to "at the end".
        let before = match before {
            None => None,
            Some(before) => match item_ref(folders, before) {
                Some(before) => Some(before),
                None => return Ok(None),
            },
        };
        Ok(tag_layout::move_item_to(&layout, item, group, before))
    })
}

fn item_ref(folders: &[String], item: &FolderItemRef) -> Option<ItemRef> {
    match item {
        FolderItemRef::Folder(path) => folder_layout::folder_ref(folders, path),
        FolderItemRef::Group(id) => Some(ItemRef::Group(*id)),
    }
}

/// Creates an empty group at the top of the list.
pub fn create_folder_group(
    conn: &mut Connection,
    raw_name: &str,
) -> anyhow::Result<Vec<FolderLayoutItem>> {
    let name = normalize_group_name(raw_name)?;
    edit_layout(conn, |tx, _, layout| {
        if group_id_by_name(tx, &name)?.is_some() {
            return Err(duplicate_name(&name));
        }
        tx.execute(
            "INSERT INTO folder_groups (name) VALUES (?1)",
            params![name],
        )?;
        let id = tx.last_insert_rowid();
        Ok(Some(tag_layout::insert_group_at_top(&layout, id, &name)))
    })
}

/// Renames a group. Renaming to its current name is a no-op.
pub fn rename_folder_group(
    conn: &mut Connection,
    group_id: i64,
    raw_name: &str,
) -> anyhow::Result<Vec<FolderLayoutItem>> {
    let name = normalize_group_name(raw_name)?;
    edit_layout(conn, |tx, folders, _| {
        let exists = tx
            .query_row(
                "SELECT 1 FROM folder_groups WHERE id = ?1",
                params![group_id],
                |_| Ok(()),
            )
            .optional()?
            .is_some();
        if !exists {
            bail!("フォルダグループ {group_id} が見つかりません");
        }
        match group_id_by_name(tx, &name)? {
            Some(id) if id == group_id => return Ok(None),
            Some(_) => return Err(duplicate_name(&name)),
            None => {}
        }
        tx.execute(
            "UPDATE folder_groups SET name = ?1 WHERE id = ?2",
            params![name, group_id],
        )?;
        // Reloaded so that the saved and returned layout carry the new name.
        Ok(Some(load_layout(tx, folders)?))
    })
}

/// Deletes a group. Its folders stay registered, at the top level where the
/// group was.
pub fn delete_folder_group(
    conn: &mut Connection,
    group_id: i64,
) -> anyhow::Result<Vec<FolderLayoutItem>> {
    edit_layout(conn, |tx, _, layout| {
        tx.execute("DELETE FROM folder_groups WHERE id = ?1", params![group_id])?;
        Ok(Some(tag_layout::remove_group(&layout, group_id)))
    })
}

/// Drops the placement of an unregistered folder, so that registering the same
/// path again does not silently put it back into its old group.
pub fn delete_folder_placement(conn: &Connection, folder_path: &str) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM folder_placements WHERE folder_path = ?1",
        params![folder_path],
    )?;
    Ok(())
}

/// Keeps a folder's group and position when its registered path changes.
pub fn rename_folder_placement(
    conn: &Connection,
    old_folder_path: &str,
    new_folder_path: &str,
) -> rusqlite::Result<()> {
    // OR REPLACE: a leftover row under the new path must not block the rename
    // through the primary key.
    conn.execute(
        "UPDATE OR REPLACE folder_placements SET folder_path = ?2 WHERE folder_path = ?1",
        params![old_folder_path, new_folder_path],
    )?;
    Ok(())
}

/// Group names follow the tag-name normalization rules.
fn normalize_group_name(raw: &str) -> anyhow::Result<String> {
    gb_core::tags::normalize_tag_name(raw).map_err(|_| anyhow!("グループ名を入力してください"))
}

fn duplicate_name(name: &str) -> anyhow::Error {
    anyhow!("同じ名前のフォルダグループが既にあります: {name}")
}

fn group_id_by_name(tx: &Transaction, name: &str) -> rusqlite::Result<Option<i64>> {
    tx.query_row(
        "SELECT id FROM folder_groups WHERE name = ?1",
        params![name],
        |r| r.get(0),
    )
    .optional()
}
