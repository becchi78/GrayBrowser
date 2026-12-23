//! Port for handing video files to other applications (clipboard and
//! drag and drop), so the receiver gets the files themselves.

use std::path::PathBuf;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TransferKind {
    Copy,
    /// The receiver moves the files when it pastes them.
    Cut,
}

#[derive(Debug, thiserror::Error)]
pub enum TransferError {
    #[error("failed to write to the clipboard: {0}")]
    Clipboard(String),
    #[error("failed to drag the files: {0}")]
    Drag(String),
}

pub trait FileTransfer: Send + Sync {
    fn set_clipboard(&self, paths: &[PathBuf], kind: TransferKind) -> Result<(), TransferError>;

    /// Runs a drag of `paths` and returns once it is dropped or cancelled.
    /// Must be called on the UI thread.
    fn start_drag(&self, paths: &[PathBuf]) -> Result<(), TransferError>;
}
