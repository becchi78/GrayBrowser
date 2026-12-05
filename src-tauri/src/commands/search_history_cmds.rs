//! Past search strings suggested by the search box. The `#[tauri::command]`
//! wrappers are thin; the logic lives in plain functions over `&Db` so it can
//! be tested without a Tauri runtime.

use gb_core::search_history;
use tauri::State;

use crate::db::{queries, Db};

fn list(db: &Db) -> anyhow::Result<Vec<String>> {
    let conn = db.read_pool.get()?;
    queries::get_search_history(&conn)
}

/// Reads and writes under one writer lock so that two updates can never
/// overwrite each other's change. Returns the new history.
fn update(db: &Db, change: impl FnOnce(&[String]) -> Vec<String>) -> anyhow::Result<Vec<String>> {
    let conn = db.writer.lock().unwrap();
    let next = change(&queries::get_search_history(&conn)?);
    queries::set_search_history(&conn, &next)?;
    Ok(next)
}

fn add(db: &Db, term: &str) -> anyhow::Result<Vec<String>> {
    update(db, |history| search_history::add(history, term))
}

fn remove(db: &Db, term: &str) -> anyhow::Result<Vec<String>> {
    update(db, |history| search_history::remove(history, term))
}

fn clear(db: &Db) -> anyhow::Result<()> {
    update(db, |_| Vec::new()).map(|_| ())
}

#[tauri::command]
pub fn list_search_history(db: State<Db>) -> Result<Vec<String>, String> {
    list(&db).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_search_history(db: State<Db>, term: String) -> Result<Vec<String>, String> {
    add(&db, &term).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn remove_search_history(db: State<Db>, term: String) -> Result<Vec<String>, String> {
    remove(&db, &term).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn clear_search_history(db: State<Db>) -> Result<(), String> {
    clear(&db).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_support::init_temp_db;

    #[test]
    fn add_remove_and_clear_persist() {
        let (_d, db) = init_temp_db();
        assert!(list(&db).unwrap().is_empty());

        add(&db, "a").unwrap();
        assert_eq!(add(&db, " b ").unwrap(), ["b", "a"]);
        assert_eq!(add(&db, "a").unwrap(), ["a", "b"]);
        assert_eq!(add(&db, "  ").unwrap(), ["a", "b"]);
        assert_eq!(list(&db).unwrap(), ["a", "b"]);

        assert_eq!(remove(&db, "a").unwrap(), ["b"]);
        assert_eq!(list(&db).unwrap(), ["b"]);

        clear(&db).unwrap();
        assert!(list(&db).unwrap().is_empty());
    }

    #[test]
    fn a_corrupt_stored_value_reads_as_empty_and_is_replaced_on_add() {
        let (_d, db) = init_temp_db();
        db.writer
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO settings (key, value) VALUES ('search_history', '{broken')",
                [],
            )
            .unwrap();
        assert!(list(&db).unwrap().is_empty());
        assert_eq!(add(&db, "a").unwrap(), ["a"]);
        assert_eq!(list(&db).unwrap(), ["a"]);
    }
}
