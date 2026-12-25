//! Folder groups through `db::queries`: create / rename / delete / move, the
//! placement upkeep on unregister and path change, and the collapsed-state
//! setting. Writes go through the single writer connection.

mod common;

use common::init_temp_db;
use gb_core::folder_layout::FolderLayoutItem;
use graybrowser_lib::db::queries::{self, FolderItemRef};
use graybrowser_lib::db::Db;

/// "a" = top-level folder, "G<id>:name[x,y]" = group.
fn show(items: &[FolderLayoutItem]) -> String {
    items
        .iter()
        .map(|i| match i {
            FolderLayoutItem::Folder(p) => p.clone(),
            FolderLayoutItem::Group { id, name, folders } => {
                format!("G{id}:{name}[{}]", folders.join(","))
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn layout(db: &Db) -> String {
    show(&queries::get_folder_layout(&db.read_pool).unwrap())
}

fn set_folders(db: &Db, folders: &[&str]) {
    let folders: Vec<String> = folders.iter().map(|s| s.to_string()).collect();
    queries::set_watch_folders(&db.writer.lock().unwrap(), &folders).unwrap();
}

fn folders(db: &Db) -> Vec<String> {
    queries::get_watch_folders(&db.writer.lock().unwrap()).unwrap()
}

fn db_with(folders: &[&str]) -> (tempfile::TempDir, Db) {
    let (dir, db) = init_temp_db();
    set_folders(&db, folders);
    (dir, db)
}

fn create(db: &Db, name: &str) -> Result<String, String> {
    queries::create_folder_group(&mut db.writer.lock().unwrap(), name)
        .map(|i| show(&i))
        .map_err(|e| e.to_string())
}

fn folder(path: &str) -> FolderItemRef {
    FolderItemRef::Folder(path.into())
}

fn mv(
    db: &Db,
    items: &[FolderItemRef],
    group: Option<i64>,
    before: Option<FolderItemRef>,
) -> String {
    let mut conn = db.writer.lock().unwrap();
    show(&queries::move_folder_layout_item_to(&mut conn, items, group, before.as_ref()).unwrap())
}

/// Appends the folders to the end of group 1.
fn into_group(db: &Db, paths: &[&str]) -> String {
    let mut out = String::new();
    for path in paths {
        out = mv(db, &[folder(path)], Some(1), None);
    }
    out
}

fn count(db: &Db, sql: &str) -> i64 {
    db.writer
        .lock()
        .unwrap()
        .query_row(sql, [], |r| r.get(0))
        .unwrap()
}

#[test]
fn without_groups_the_layout_is_the_watch_folder_list() {
    let (_dir, db) = db_with(&["c", "a", "b"]);
    assert_eq!(layout(&db), "c a b");
}

#[test]
fn a_new_group_goes_to_the_top_and_names_are_validated() {
    let (_dir, db) = db_with(&["a", "b"]);
    assert_eq!(create(&db, "  g ").unwrap(), "G1:g[] a b");
    assert!(create(&db, "   ").is_err());
    let err = create(&db, "g").unwrap_err();
    assert!(err.contains("既に"), "{err}");
    assert_eq!(create(&db, "h").unwrap(), "G2:h[] G1:g[] a b");
    assert_eq!(folders(&db), ["a", "b"]);
}

#[test]
fn moves_persist_and_reorder_the_watch_folder_list_without_losing_folders() {
    let (_dir, db) = db_with(&["a", "b", "c"]);
    create(&db, "g").unwrap();

    assert_eq!(into_group(&db, &["a", "b"]), "G1:g[a,b] c");
    assert_eq!(
        mv(&db, &[folder("b")], Some(1), Some(folder("a"))),
        "G1:g[b,a] c"
    );
    assert_eq!(folders(&db), ["b", "a", "c"]);
    assert_eq!(
        mv(&db, &[FolderItemRef::Group(1)], None, None),
        "c G1:g[b,a]"
    );
    assert_eq!(folders(&db), ["c", "b", "a"]);
    assert_eq!(mv(&db, &[folder("a")], None, None), "c G1:g[b] a");
    assert_eq!(layout(&db), "c G1:g[b] a");
    assert_eq!(folders(&db), ["c", "b", "a"]);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM folder_placements"), 3);
}

#[test]
fn moves_that_change_nothing_and_unknown_folders_write_nothing() {
    let (_dir, db) = db_with(&["a", "b"]);
    assert_eq!(mv(&db, &[folder("a")], None, Some(folder("b"))), "a b");
    assert_eq!(mv(&db, &[folder("b")], None, None), "a b");
    let with_unknown = [folder("a"), folder("zzz")];
    assert_eq!(mv(&db, &with_unknown, None, None), "a b");
    assert_eq!(count(&db, "SELECT COUNT(*) FROM folder_placements"), 0);
}

#[test]
fn a_folder_added_after_a_save_is_shown_last() {
    let (_dir, db) = db_with(&["b", "c"]);
    create(&db, "g").unwrap();
    // "a" sorts before the others by path, but must still come last.
    set_folders(&db, &["b", "c", "a"]);
    assert_eq!(layout(&db), "G1:g[] b c a");
}

#[test]
fn renaming_a_group_checks_duplicates_and_existence() {
    let (_dir, db) = db_with(&["a"]);
    create(&db, "one").unwrap();
    create(&db, "two").unwrap();
    let mut conn = db.writer.lock().unwrap();
    let same = queries::rename_folder_group(&mut conn, 1, "one").unwrap();
    assert_eq!(show(&same), "G2:two[] G1:one[] a");
    assert!(queries::rename_folder_group(&mut conn, 1, "two").is_err());
    assert!(queries::rename_folder_group(&mut conn, 1, " ").is_err());
    assert!(queries::rename_folder_group(&mut conn, 999, "x").is_err());
    let renamed = queries::rename_folder_group(&mut conn, 2, "TWO").unwrap();
    assert_eq!(show(&renamed), "G2:TWO[] G1:one[] a");
}

#[test]
fn deleting_a_group_returns_its_folders_to_the_top_level() {
    let (_dir, db) = db_with(&["a", "b", "c"]);
    create(&db, "g").unwrap();
    into_group(&db, &["a", "b"]);

    let out = queries::delete_folder_group(&mut db.writer.lock().unwrap(), 1).unwrap();
    assert_eq!(show(&out), "a b c");
    assert_eq!(folders(&db), ["a", "b", "c"]);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM folder_groups"), 0);
    assert_eq!(
        count(
            &db,
            "SELECT COUNT(*) FROM folder_placements WHERE group_id IS NOT NULL"
        ),
        0
    );
}

#[test]
fn removing_a_placement_leaves_no_row_and_keeps_the_empty_group() {
    let (_dir, db) = db_with(&["a", "b"]);
    create(&db, "g").unwrap();
    into_group(&db, &["a"]);

    set_folders(&db, &["b"]);
    queries::delete_folder_placement(&db.writer.lock().unwrap(), "a").unwrap();
    assert_eq!(layout(&db), "G1:g[] b");
    // Registering the same path again does not restore the old group.
    set_folders(&db, &["b", "a"]);
    assert_eq!(layout(&db), "G1:g[] b a");
}

#[test]
fn renaming_a_placement_keeps_the_group_and_position() {
    let (_dir, db) = db_with(&["a", "b", "c"]);
    create(&db, "g").unwrap();
    into_group(&db, &["a", "b"]);

    set_folders(&db, &["a2", "b", "c"]);
    queries::rename_folder_placement(&db.writer.lock().unwrap(), "a", "a2").unwrap();
    assert_eq!(layout(&db), "G1:g[a2,b] c");
    assert_eq!(
        count(
            &db,
            "SELECT COUNT(*) FROM folder_placements WHERE folder_path = 'a'"
        ),
        0
    );
}

#[test]
fn collapsed_folder_groups_round_trip_apart_from_tag_groups() {
    let (_dir, db) = init_temp_db();
    let conn = db.writer.lock().unwrap();
    assert!(queries::get_collapsed_folder_groups(&conn)
        .unwrap()
        .is_empty());
    queries::set_collapsed_folder_groups(&conn, &[2, 1, 2]).unwrap();
    assert_eq!(queries::get_collapsed_folder_groups(&conn).unwrap(), [2, 1]);
    assert!(queries::get_collapsed_tag_groups(&conn).unwrap().is_empty());
}

#[test]
fn collapsed_dialog_groups_are_kept_apart_from_the_main_screen() {
    let (_dir, db) = init_temp_db();
    let conn = db.writer.lock().unwrap();
    assert!(queries::get_collapsed_folder_dialog_groups(&conn)
        .unwrap()
        .is_empty());
    assert!(queries::get_collapsed_tag_dialog_groups(&conn)
        .unwrap()
        .is_empty());

    queries::set_collapsed_folder_dialog_groups(&conn, &[2, 1, 2]).unwrap();
    queries::set_collapsed_tag_dialog_groups(&conn, &[3]).unwrap();

    assert_eq!(
        queries::get_collapsed_folder_dialog_groups(&conn).unwrap(),
        [2, 1]
    );
    assert_eq!(
        queries::get_collapsed_tag_dialog_groups(&conn).unwrap(),
        [3]
    );
    assert!(queries::get_collapsed_folder_groups(&conn)
        .unwrap()
        .is_empty());
    assert!(queries::get_collapsed_tag_groups(&conn).unwrap().is_empty());
}
