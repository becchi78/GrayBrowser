pub mod adapters;
pub mod commands;
pub mod db;
pub mod dedup;
pub mod events;
pub mod logging;
pub mod metadata;
pub mod offline_sync;
pub mod paths;
mod presence;
mod queue_support;
pub mod reachability;
pub mod scan;
pub mod thumbnail;
pub mod watch;
pub mod wb_import;

mod main_window;
mod startup;

#[cfg(test)]
mod test_support;

use std::sync::Arc;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            // Before anything resolves the data folder.
            if let Err(e) = paths::init_data_dir_override() {
                startup::report_data_dir_error(app, &e);
                return Err(e.into());
            }
            let (app_dir, db, log_control) = match startup::init_storage() {
                Ok(v) => v,
                Err(e) => {
                    startup::report_schema_too_new(app, e.as_ref());
                    return Err(e);
                }
            };
            startup::manage_log_level(app, &db, log_control);
            let shared = startup::manage_shared_state(app, &db);
            startup::log_startup(&app_dir);
            main_window::restore_and_show(app);

            let notifier = Arc::new(events::TauriCatalogNotifier::new(app.handle().clone()));
            let thumbnails_root = startup::prepare_thumbnails(&app_dir)?;
            let services =
                startup::Services::new(app.handle().clone(), db, shared, notifier, thumbnails_root);
            startup::start_resume_passes(&services);

            let follow_up = startup::build_follow_up(&services);
            let registered = startup::wire_folder_state(&services, follow_up);
            let watch_manager = startup::start_watching(&services, registered)?;
            app.manage(watch_manager);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_cmds::quit_app,
            commands::app_cmds::run_manual_backup,
            commands::appearance_cmds::get_appearance,
            commands::appearance_cmds::set_theme,
            commands::appearance_cmds::set_appearance_mode,
            commands::library_count_cmds::get_library_counts,
            commands::ffmpeg_cmds::get_ffmpeg_status,
            commands::log_cmds::read_log,
            commands::log_cmds::get_log_dir,
            commands::log_cmds::get_log_level,
            commands::log_cmds::set_log_level,
            commands::log_cmds::open_log_dir,
            commands::developer_cmds::open_devtools,
            commands::diagnostics_cmds::get_diagnostics,
            commands::diagnostics_cmds::get_data_dir_info,
            commands::db_tools_cmds::run_integrity_check,
            commands::db_tools_cmds::get_db_stats,
            commands::db_tools_cmds::run_vacuum,
            commands::update_cmds::get_release_status,
            commands::reachability_cmds::get_unreachable_folders,
            commands::reachability_cmds::check_folder_reachability,
            commands::update_cmds::get_update_check_on_startup,
            commands::update_cmds::set_update_check_on_startup,
            commands::update_cmds::get_developer_mode,
            commands::update_cmds::set_developer_mode,
            commands::update_cmds::check_for_update,
            commands::version_pin_cmds::list_installable_releases,
            commands::version_pin_cmds::prepare_version_install,
            commands::version_pin_cmds::backup_before_install,
            commands::view_state_cmds::get_restore_view_state_enabled,
            commands::view_state_cmds::set_restore_view_state_enabled,
            commands::view_state_cmds::load_view_state,
            commands::view_state_cmds::save_view_state,
            commands::search_history_cmds::list_search_history,
            commands::search_history_cmds::add_search_history,
            commands::search_history_cmds::remove_search_history,
            commands::search_history_cmds::clear_search_history,
            commands::window_state_cmds::get_remember_window_size_enabled,
            commands::window_state_cmds::set_remember_window_size_enabled,
            commands::settings_cmds::pick_watch_folders,
            commands::settings_cmds::list_watch_folders,
            commands::settings_cmds::list_watch_check_disabled_folders,
            commands::settings_cmds::set_watch_folder_check_enabled,
            commands::settings_cmds::get_nas_poll_interval_minutes,
            commands::settings_cmds::set_nas_poll_interval_minutes,
            commands::settings_cmds::count_videos_under_folder,
            commands::settings_cmds::remove_watch_folder,
            commands::settings_cmds::rename_watch_folder,
            commands::folder_group_cmds::get_folder_layout,
            commands::folder_group_cmds::move_folder_layout_item_to,
            commands::folder_group_cmds::create_folder_group,
            commands::folder_group_cmds::rename_folder_group,
            commands::folder_group_cmds::delete_folder_group,
            commands::folder_group_cmds::get_collapsed_folder_groups,
            commands::folder_group_cmds::set_collapsed_folder_groups,
            commands::folder_group_cmds::get_collapsed_folder_dialog_groups,
            commands::folder_group_cmds::set_collapsed_folder_dialog_groups,
            commands::scan_cmds::start_scan,
            commands::scan_report_cmds::get_scan_report,
            commands::scan_cmds::list_videos,
            commands::scan_cmds::list_skipped_files,
            commands::skipped_cmds::rename_skipped_file,
            commands::skipped_cmds::dismiss_skipped_file,
            commands::skipped_cmds::register_missing_skipped_file,
            commands::thumbnail_cmds::get_thumbnails,
            commands::thumbnail_cmds::get_thumbnail_progress,
            commands::player_cmds::play_video,
            commands::reveal_cmds::reveal_video_in_explorer,
            commands::file_transfer_cmds::copy_video_files,
            commands::file_transfer_cmds::drag_video_files,
            commands::tag_cmds::assign_tag,
            commands::tag_cmds::assign_tags_to_videos,
            commands::tag_cmds::remove_tag,
            commands::tag_cmds::remove_tags_from_videos,
            commands::tag_cmds::list_tag_usage_for_videos,
            commands::tag_cmds::list_tags_for_video,
            commands::tag_cmds::list_all_tags,
            commands::info_pane_cmds::get_info_pane_collapsed,
            commands::info_pane_cmds::set_info_pane_collapsed,
            commands::sidebar_cmds::get_sidebar_sections_collapsed,
            commands::sidebar_cmds::set_sidebar_sections_collapsed,
            commands::tag_cmds::get_tag_layout,
            commands::tag_cmds::move_tag_layout_item_to,
            commands::tag_cmds::create_tag_group,
            commands::tag_cmds::rename_tag,
            commands::tag_cmds::rename_tag_group,
            commands::tag_cmds::delete_tag_group,
            commands::tag_cmds::get_collapsed_tag_groups,
            commands::tag_cmds::set_collapsed_tag_groups,
            commands::tag_cmds::get_collapsed_tag_dialog_groups,
            commands::tag_cmds::set_collapsed_tag_dialog_groups,
            commands::tag_cmds::delete_tag,
            commands::rating_cmds::set_rating,
            commands::properties_cmds::get_video_properties,
            commands::wb_import_cmds::pick_wb_file,
            commands::wb_import_cmds::pick_wb_thumbnail_folder,
            commands::wb_import_cmds::start_wb_import,
            commands::wb_import_cmds::open_wb_import_log,
            commands::wb_unmatched_cmds::list_unmatched_thumbnails,
            commands::wb_unmatched_cmds::search_link_candidates,
            commands::wb_unmatched_cmds::link_unmatched_thumbnail,
            commands::wb_unmatched_cmds::dismiss_unmatched_thumbnail,
            commands::catalog_cmds::unregister_videos,
            commands::dedup_cmds::list_duplicate_groups,
            commands::dedup_cmds::refresh_duplicate_groups,
            commands::dedup_cmds::delete_duplicate_video,
            commands::dedup_cmds::delete_duplicate_video_and_file,
            commands::generation_retry_cmds::list_generation_failures,
            commands::generation_retry_cmds::retry_thumbnail_generation,
            commands::generation_retry_cmds::retry_metadata_probe,
            commands::generation_retry_cmds::count_missing_thumbnails,
            commands::generation_retry_cmds::regenerate_missing_thumbnails,
            commands::generation_retry_cmds::count_missing_metadata,
            commands::generation_retry_cmds::reprobe_missing_metadata
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
