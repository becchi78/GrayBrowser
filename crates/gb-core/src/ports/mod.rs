//! Trait definitions for OS/process-dependent adapters. Only the trait
//! shapes live here; real implementations live in `src-tauri::adapters`.

pub mod dialog;
pub mod dir_lister;
pub mod disk_space;
pub mod drive_type;
pub mod ffmpeg;
pub mod file_probe;
pub mod file_rename;
pub mod file_revealer;
pub mod file_transfer;
pub mod folder_probe;
pub mod log_source;
pub mod path_existence;
pub mod player;
pub mod release_source;
pub mod trash;
pub mod volume_label;
pub mod watcher;
pub mod wb_file;
pub mod wb_import_clock;
pub mod wb_import_log;
pub mod wb_source;
