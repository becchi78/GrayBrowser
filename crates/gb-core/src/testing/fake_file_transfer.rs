use std::path::PathBuf;
use std::sync::Mutex;

use crate::ports::file_transfer::{FileTransfer, TransferError, TransferKind};

/// Records every request; returns an error carrying `failure` when it is set.
#[derive(Default)]
pub struct FakeFileTransfer {
    pub failure: Option<String>,
    pub clipboard_calls: Mutex<Vec<(Vec<PathBuf>, TransferKind)>>,
    pub drag_calls: Mutex<Vec<Vec<PathBuf>>>,
}

impl FileTransfer for FakeFileTransfer {
    fn set_clipboard(&self, paths: &[PathBuf], kind: TransferKind) -> Result<(), TransferError> {
        self.clipboard_calls
            .lock()
            .unwrap()
            .push((paths.to_vec(), kind));
        match &self.failure {
            Some(reason) => Err(TransferError::Clipboard(reason.clone())),
            None => Ok(()),
        }
    }

    fn start_drag(&self, paths: &[PathBuf]) -> Result<(), TransferError> {
        self.drag_calls.lock().unwrap().push(paths.to_vec());
        match &self.failure {
            Some(reason) => Err(TransferError::Drag(reason.clone())),
            None => Ok(()),
        }
    }
}
