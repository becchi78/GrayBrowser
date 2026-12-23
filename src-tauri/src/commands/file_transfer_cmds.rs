use std::path::Path;

use gb_core::file_transfer::{select_transfer_paths, TransferCandidate, TransferSelection};
use gb_core::ports::file_transfer::{FileTransfer, TransferKind};
use serde::Serialize;
use tauri::{Manager, State};

use crate::adapters;
use crate::db::{queries, Db};

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct FileTransferOutcome {
    pub transferred: usize,
    /// Videos without a file to hand over (offline, unresolved, gone).
    pub skipped: usize,
}

/// Resolves the registered paths from the video ids (the caller never supplies
/// a path). An id that is no longer registered counts as skipped. `lookup` and
/// `exists` are injected so tests need no database or files.
fn plan_transfer(
    video_ids: &[String],
    lookup: impl Fn(&str) -> anyhow::Result<Option<TransferCandidate>>,
    exists: impl Fn(&Path) -> bool,
) -> Result<TransferSelection, String> {
    let mut candidates = Vec::with_capacity(video_ids.len());
    let mut unknown = 0;
    for id in video_ids {
        match lookup(id).map_err(|e| e.to_string())? {
            Some(candidate) => candidates.push(candidate),
            None => unknown += 1,
        }
    }
    let mut selection = select_transfer_paths(&candidates, exists);
    selection.skipped += unknown;
    Ok(selection)
}

fn outcome(selection: &TransferSelection) -> FileTransferOutcome {
    FileTransferOutcome {
        transferred: selection.paths.len(),
        skipped: selection.skipped,
    }
}

/// With nothing to hand over, the clipboard is left as it was.
fn copy_selection(
    transfer: &impl FileTransfer,
    selection: &TransferSelection,
    cut: bool,
) -> Result<FileTransferOutcome, String> {
    if !selection.paths.is_empty() {
        let kind = if cut {
            TransferKind::Cut
        } else {
            TransferKind::Copy
        };
        transfer
            .set_clipboard(&selection.paths, kind)
            .map_err(|e| e.to_string())?;
    }
    Ok(outcome(selection))
}

fn drag_selection(
    transfer: &impl FileTransfer,
    selection: &TransferSelection,
) -> Result<FileTransferOutcome, String> {
    if !selection.paths.is_empty() {
        transfer
            .start_drag(&selection.paths)
            .map_err(|e| e.to_string())?;
    }
    Ok(outcome(selection))
}

/// Runs on a blocking worker: checking that files exist can stall on a slow
/// network path.
async fn resolve_selection(db: &Db, video_ids: Vec<String>) -> Result<TransferSelection, String> {
    let pool = db.read_pool.clone();
    tauri::async_runtime::spawn_blocking(move || {
        plan_transfer(
            &video_ids,
            |id| {
                Ok(
                    queries::find_video_by_id(&pool, id)?.map(|row| TransferCandidate {
                        offline: row.status == "offline",
                        file_path: row.file_path,
                    }),
                )
            },
            |path| adapters::long_path::to_long_path(path).is_file(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

fn real_transfer(
    app: &tauri::AppHandle,
) -> Result<adapters::file_transfer::RealFileTransfer, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "メインウィンドウが見つかりません".to_string())?;
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    Ok(adapters::file_transfer::RealFileTransfer::new(
        hwnd.0 as isize,
    ))
}

#[tauri::command]
pub async fn copy_video_files(
    app: tauri::AppHandle,
    db: State<'_, Db>,
    video_ids: Vec<String>,
    cut: bool,
) -> Result<FileTransferOutcome, String> {
    let selection = resolve_selection(&db, video_ids).await?;
    let transfer = real_transfer(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let result = copy_selection(&transfer, &selection, cut);
        if let Err(e) = &result {
            log::warn!("failed to copy video files: {e}");
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Returns after the drag was dropped or cancelled. The drag itself runs on
/// the UI thread because OLE drag and drop requires it.
#[tauri::command]
pub async fn drag_video_files(
    app: tauri::AppHandle,
    db: State<'_, Db>,
    video_ids: Vec<String>,
) -> Result<FileTransferOutcome, String> {
    let selection = resolve_selection(&db, video_ids).await?;
    let transfer = real_transfer(&app)?;
    let (sender, receiver) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        // The receiver only goes away when the app is shutting down.
        let _ = sender.send(drag_selection(&transfer, &selection));
    })
    .map_err(|e| e.to_string())?;
    let result = tauri::async_runtime::spawn_blocking(move || receiver.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    if let Err(e) = &result {
        log::warn!("failed to drag video files: {e}");
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use gb_core::testing::fake_file_transfer::FakeFileTransfer;
    use std::path::PathBuf;

    fn ids(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    fn lookup(id: &str) -> anyhow::Result<Option<TransferCandidate>> {
        let (file_path, offline) = match id {
            "a" => (r"D:\a.mp4", false),
            "b" => (r"E:\sub\b.mp4", false),
            "off" => (r"D:\off.mp4", true),
            _ => return Ok(None),
        };
        Ok(Some(TransferCandidate {
            file_path: file_path.to_string(),
            offline,
        }))
    }

    fn plan(v: &[&str]) -> TransferSelection {
        plan_transfer(&ids(v), lookup, |_| true).unwrap()
    }

    #[test]
    fn copy_puts_only_available_files_on_the_clipboard() {
        let fake = FakeFileTransfer::default();
        let got = copy_selection(&fake, &plan(&["a", "off", "nope", "b"]), false).unwrap();

        assert_eq!(
            got,
            FileTransferOutcome {
                transferred: 2,
                skipped: 2
            }
        );
        assert_eq!(
            *fake.clipboard_calls.lock().unwrap(),
            vec![(
                vec![PathBuf::from(r"D:\a.mp4"), PathBuf::from(r"E:\sub\b.mp4")],
                TransferKind::Copy
            )]
        );
    }

    #[test]
    fn cut_is_passed_to_the_adapter() {
        let fake = FakeFileTransfer::default();
        copy_selection(&fake, &plan(&["a"]), true).unwrap();
        assert_eq!(fake.clipboard_calls.lock().unwrap()[0].1, TransferKind::Cut);
    }

    #[test]
    fn drag_hands_over_the_available_files() {
        let fake = FakeFileTransfer::default();
        let got = drag_selection(&fake, &plan(&["a", "off"])).unwrap();
        assert_eq!(got.transferred, 1);
        assert_eq!(got.skipped, 1);
        assert_eq!(
            *fake.drag_calls.lock().unwrap(),
            vec![vec![PathBuf::from(r"D:\a.mp4")]]
        );
    }

    #[test]
    fn nothing_available_leaves_the_adapter_untouched() {
        let fake = FakeFileTransfer::default();
        let selection = plan(&["off", "nope"]);
        assert_eq!(copy_selection(&fake, &selection, false).unwrap().skipped, 2);
        assert_eq!(drag_selection(&fake, &selection).unwrap().transferred, 0);
        assert!(fake.clipboard_calls.lock().unwrap().is_empty());
        assert!(fake.drag_calls.lock().unwrap().is_empty());
    }

    #[test]
    fn adapter_failure_is_propagated() {
        let fake = FakeFileTransfer {
            failure: Some("busy".into()),
            ..Default::default()
        };
        let selection = plan(&["a"]);
        assert!(copy_selection(&fake, &selection, false)
            .unwrap_err()
            .contains("busy"));
        assert!(drag_selection(&fake, &selection)
            .unwrap_err()
            .contains("busy"));
    }

    #[test]
    fn lookup_error_is_propagated() {
        let err =
            plan_transfer(&ids(&["a"]), |_| Err(anyhow::anyhow!("db down")), |_| true).unwrap_err();
        assert!(err.contains("db down"));
    }
}
