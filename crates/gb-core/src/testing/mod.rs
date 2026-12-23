//! Fake adapter implementations for unit-testing orchestration logic without
//! touching real processes, files, or OS UI. Only compiled when the
//! `testing` Cargo feature is enabled (never in a production build).

pub mod fake_dialog;
pub mod fake_dir_lister;
pub mod fake_disk_space;
pub mod fake_drive_type;
pub mod fake_ffmpeg;
pub mod fake_file_probe;
pub mod fake_file_rename;
pub mod fake_file_revealer;
pub mod fake_file_transfer;
pub mod fake_folder_probe;
pub mod fake_log_source;
pub mod fake_path_existence;
pub mod fake_player;
pub mod fake_release_source;
pub mod fake_trash;
pub mod fake_volume_label;
pub mod fake_watcher;
pub mod fake_wb_import_clock;
pub mod fake_wb_import_log;
pub mod fake_wb_source;
