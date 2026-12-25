// Thin wrappers around invoke() -- every Tauri command call in the app goes
// through here, so command names and the Rust snake_case -> JS camelCase
// argument-name conversion are only dealt with in one place.

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Update } from "@tauri-apps/plugin-updater";
import type { Mode, Theme } from "./lib/appearance";
import { DEVELOPER_MODE_CHANGED_EVENT } from "./lib/developerMode";
import type { SidebarSectionsCollapsed } from "./lib/sidebarSections";
import type {
  FolderLayoutItemDto,
  FolderLayoutItemRef,
  DuplicateGroup,
  FfmpegStatusDto,
  FileTransferOutcome,
  GenerationFailuresDto,
  LibraryCounts,
  LinkCandidateDto,
  LogChunkDto,
  MissingRegistrationResult,
  RenameSkippedFileResult,
  RenameWatchFolderResult,
  SavedViewState,
  ScanSummary,
  SkippedFileDto,
  SortDirection,
  SortField,
  TagDto,
  TagLayoutItemDto,
  TagLayoutKind,
  TagWithCountDto,
  ThumbnailProgress,
  UnmatchedThumbnailDto,
  VideoDto,
  VideoPropertiesDto,
} from "./types";

export interface ListVideosOptions {
  /** Raw, unparsed search-box string -- term splitting happens in gb_core::search. */
  search?: string;
  sortField?: SortField;
  sortDirection?: SortDirection;
  /** AND filter: a video must carry every listed tag id. */
  tagIds?: number[];
  /** Restricts to videos under this watch folder; `null`/omitted = every folder ("すべて"). */
  folderPath?: string | null;
  /** Restricts to videos whose rating equals any of these values exactly (OR; 0 = unrated); empty/omitted = every rating. */
  ratings?: number[];
}

// Keys are always present (explicit null rather than omitted) so Tauri's
// per-argument deserialization never has to guess at a missing key's intent.
// This matters in particular for `folderPath`: the "すべて" (no filter)
// selection must send an explicit `null`, not omit the key.
export const listVideos = (opts?: ListVideosOptions) =>
  invoke<VideoDto[]>("list_videos", {
    search: opts?.search ?? null,
    sortField: opts?.sortField ?? null,
    sortDirection: opts?.sortDirection ?? null,
    tagIds: opts?.tagIds ?? null,
    folderPath: opts?.folderPath ?? null,
    ratings: opts?.ratings ?? null,
  });
export const assignTag = (videoId: string, tagName: string) =>
  invoke<TagDto>("assign_tag", { videoId, tagName });
export const assignTagsToVideos = (videoIds: string[], tagNames: string[]) =>
  invoke<void>("assign_tags_to_videos", { videoIds, tagNames });
export const removeTag = (videoId: string, tagId: number) =>
  invoke<void>("remove_tag", { videoId, tagId });
export const removeTagsFromVideos = (videoIds: string[], tagIds: number[]) =>
  invoke<void>("remove_tags_from_videos", { videoIds, tagIds });
/** 選択した動画に付いているタグと、そのうち何件の動画に付いているか(video_count)。 */
export const listTagUsageForVideos = (videoIds: string[]) =>
  invoke<TagWithCountDto[]>("list_tag_usage_for_videos", { videoIds });
export const listTagsForVideo = (videoId: string) =>
  invoke<TagDto[]>("list_tags_for_video", { videoId });
export const listAllTags = () => invoke<TagDto[]>("list_all_tags");
export const deleteTag = (tagId: number) => invoke<void>("delete_tag", { tagId });
export const getTagLayout = () => invoke<TagLayoutItemDto[]>("get_tag_layout");
/** `groupId` のグループ(null はグループなし)の、`before` の前(null は末尾)へ移す。移すのは、複数の項目かグループ1つ。 */
export const moveTagLayoutItemTo = (
  items: { kind: TagLayoutKind; id: number }[],
  groupId: number | null,
  before: { kind: TagLayoutKind; id: number } | null,
) =>
  invoke<TagLayoutItemDto[]>("move_tag_layout_item_to", { items, groupId, before });
export const createTagGroup = (name: string) =>
  invoke<TagLayoutItemDto[]>("create_tag_group", { name });
export const renameTag = (id: number, name: string) =>
  invoke<TagLayoutItemDto[]>("rename_tag", { id, name });
export const renameTagGroup = (id: number, name: string) =>
  invoke<TagLayoutItemDto[]>("rename_tag_group", { id, name });
export const deleteTagGroup = (id: number) => invoke<TagLayoutItemDto[]>("delete_tag_group", { id });
export const getCollapsedTagGroups = () => invoke<number[]>("get_collapsed_tag_groups");
export const setCollapsedTagGroups = (ids: number[]) =>
  invoke<void>("set_collapsed_tag_groups", { ids });
export const getCollapsedTagDialogGroups = () =>
  invoke<number[]>("get_collapsed_tag_dialog_groups");
export const setCollapsedTagDialogGroups = (ids: number[]) =>
  invoke<void>("set_collapsed_tag_dialog_groups", { ids });
export const listSearchHistory = () => invoke<string[]>("list_search_history");
export const addSearchHistory = (term: string) =>
  invoke<string[]>("add_search_history", { term });
export const removeSearchHistory = (term: string) =>
  invoke<string[]>("remove_search_history", { term });
export const clearSearchHistory = () => invoke<void>("clear_search_history");
export const getInfoPaneCollapsed = () => invoke<boolean>("get_info_pane_collapsed");
export const setInfoPaneCollapsed = (collapsed: boolean) =>
  invoke<void>("set_info_pane_collapsed", { collapsed });
export const getSidebarSectionsCollapsed = () =>
  invoke<SidebarSectionsCollapsed>("get_sidebar_sections_collapsed");
export const saveSidebarSectionsCollapsed = (state: SidebarSectionsCollapsed) =>
  invoke<void>("set_sidebar_sections_collapsed", { state });
export const getUpdateCheckOnStartup = () => invoke<boolean>("get_update_check_on_startup");
export const setUpdateCheckOnStartup = (enabled: boolean) =>
  invoke<void>("set_update_check_on_startup", { enabled });
export const getDeveloperMode = () => invoke<boolean>("get_developer_mode");
// 保存したことを常時表示のバッジへ知らせるため、書き込みの後にイベントを送る。
export const setDeveloperMode = async (enabled: boolean) => {
  await invoke<void>("set_developer_mode", { enabled });
  window.dispatchEvent(new Event(DEVELOPER_MODE_CHANGED_EVENT));
};
/** 提示された版の出どころ。preview は安定版として公開する前の、開発者モード向けのDraft版の先行配信。 */
export type UpdateChannel = "stable" | "preview";
export type CheckedUpdate = Update & { channel: UpdateChannel };

/**
 * 新しい版があれば、ダウンロード・インストールに使う Update を返す(無ければ null)。
 * プラグインの check() ではなく自前のコマンドを使うのは、フロントに check の許可を
 * 与えず、配信元と公開鍵をビルド時の設定に固定したままにするため。
 * 使い終わって適用しない場合は close() を呼ぶこと。
 */
export async function checkForUpdate(): Promise<CheckedUpdate | null> {
  const metadata = await invoke<(ConstructorParameters<typeof Update>[0] & { channel: UpdateChannel }) | null>(
    "check_for_update",
  );
  // Update's constructor ignores fields it does not know, so the channel is attached afterwards.
  return metadata === null ? null : Object.assign(new Update(metadata), { channel: metadata.channel });
}
/** 公開済みで、バージョンを指定してインストールできるリリース。 */
export interface InstallableRelease {
  version: string;
  publishedAt: string | null;
}
/** tooNew: その版は今のDBを開けない。unknown: その版の配布情報にスキーマ版が無く、判定できない。 */
export type SchemaWarning = "tooNew" | "unknown";
export interface PreparedInstall {
  /** ダウンロード・インストールに使う。適用しない場合は close() を呼ぶこと。 */
  update: CheckedUpdate;
  isDowngrade: boolean;
  backupRequired: boolean;
  schemaWarning: SchemaWarning | null;
  currentSchemaVersion: number;
  targetSchemaVersion: number | null;
}

export const listInstallableReleases = () => invoke<InstallableRelease[]>("list_installable_releases");

/**
 * 指定した版の配布情報を取得し、インストールに使う Update を登録する(まだインストールはしない)。
 * 配布元はバージョン番号から Rust 側が決めるため、フロントは URL を渡さない。
 */
export async function prepareVersionInstall(version: string): Promise<PreparedInstall> {
  const raw = await invoke<
    Omit<PreparedInstall, "update"> & {
      update: ConstructorParameters<typeof Update>[0] & { channel: UpdateChannel };
    }
  >("prepare_version_install", { version });
  const update = Object.assign(new Update(raw.update), { channel: raw.update.channel });
  return { ...raw, update };
}

/** ダウングレードの前に、データベースのバックアップを取る。失敗したら reject する(インストールに進まないこと)。 */
export const backupBeforeInstall = () => invoke<string>("backup_before_install");
export const getNasPollIntervalMinutes = () => invoke<number>("get_nas_poll_interval_minutes");
export const setNasPollIntervalMinutes = (minutes: number) =>
  invoke<number>("set_nas_poll_interval_minutes", { minutes });
export const setRating = (videoId: string, rating: number) =>
  invoke<void>("set_rating", { videoId, rating });
export const getVideoProperties = (videoId: string) =>
  invoke<VideoPropertiesDto | null>("get_video_properties", { videoId });
export const listSkippedFiles = () => invoke<SkippedFileDto[]>("list_skipped_files");
export const dismissSkippedFile = (id: number) => invoke<void>("dismiss_skipped_file", { id });
export const registerMissingSkippedFile = (id: number, newName: string) =>
  invoke<MissingRegistrationResult>("register_missing_skipped_file", { id, newName });
export const renameSkippedFile = (id: number, newName: string) =>
  invoke<RenameSkippedFileResult>("rename_skipped_file", { id, newName });
export const getFfmpegStatus = () => invoke<FfmpegStatusDto>("get_ffmpeg_status");
export const listWatchFolders = () => invoke<string[]>("list_watch_folders");
export const getUnreachableFolders = () => invoke<string[]>("get_unreachable_folders");
export const checkFolderReachability = (folder: string) =>
  invoke<void>("check_folder_reachability", { folder });
export const pickWatchFolders = () => invoke<string[]>("pick_watch_folders");
export const countVideosUnderFolder = (folderPath: string) =>
  invoke<number>("count_videos_under_folder", { folderPath });
export const removeWatchFolder = (folderPath: string) =>
  invoke<string[]>("remove_watch_folder", { folderPath });
export const renameWatchFolder = (oldFolderPath: string, newFolderPath: string) =>
  invoke<RenameWatchFolderResult>("rename_watch_folder", { oldFolderPath, newFolderPath });
export const getFolderLayout = () => invoke<FolderLayoutItemDto[]>("get_folder_layout");
/** `groupId` のグループ(null はグループなし)の、`before` の前(null は末尾)へ移す。移すのは、複数の項目かグループ1つ。 */
export const moveFolderLayoutItemTo = (
  items: FolderLayoutItemRef[],
  groupId: number | null,
  before: FolderLayoutItemRef | null,
) =>
  invoke<FolderLayoutItemDto[]>("move_folder_layout_item_to", { items, groupId, before });
export const createFolderGroup = (name: string) =>
  invoke<FolderLayoutItemDto[]>("create_folder_group", { name });
export const renameFolderGroup = (id: number, name: string) =>
  invoke<FolderLayoutItemDto[]>("rename_folder_group", { id, name });
export const deleteFolderGroup = (id: number) =>
  invoke<FolderLayoutItemDto[]>("delete_folder_group", { id });
export const getCollapsedFolderGroups = () => invoke<number[]>("get_collapsed_folder_groups");
export const setCollapsedFolderGroups = (ids: number[]) =>
  invoke<void>("set_collapsed_folder_groups", { ids });
export const getCollapsedFolderDialogGroups = () =>
  invoke<number[]>("get_collapsed_folder_dialog_groups");
export const setCollapsedFolderDialogGroups = (ids: number[]) =>
  invoke<void>("set_collapsed_folder_dialog_groups", { ids });
export const listWatchCheckDisabledFolders = () =>
  invoke<string[]>("list_watch_check_disabled_folders");
export const setWatchFolderCheckEnabled = (folderPath: string, enabled: boolean) =>
  invoke<string[]>("set_watch_folder_check_enabled", { folderPath, enabled });
export const readLog = (offset: number | null) => invoke<LogChunkDto>("read_log", { offset });
export const getLogDir = () => invoke<string>("get_log_dir");
// 以下は開発者モードのときだけ使う。バックエンドも開発者モードを確認し、オフなら拒否する。
export const getDiagnostics = () => invoke<string>("get_diagnostics");
// 使用中のデータフォルダ。path は診断情報と同じ置き換えを通した表示用の文字列。
// overridden は、起動引数・環境変数で既定と違うフォルダを指定しているとき true。
export interface DataDirInfo {
  path: string;
  overridden: boolean;
}
export const getDataDirInfo = () => invoke<DataDirInfo>("get_data_dir_info");
// データベースツール。SQL もパスも渡さず、バックエンドが固定の操作だけを行う。
// run_vacuum だけは変更を伴うため、バックエンドも開発者モードを確認する。
export interface IntegrityResult {
  ok: boolean;
  messages: string[];
}
export interface DbStats {
  file_size: number;
  file_size_text: string;
  page_count: number;
  freelist_count: number;
  page_size: number;
  reclaimable_text: string;
}
export interface VacuumResult {
  size_before: number;
  size_after: number | null;
  size_before_text: string;
  size_after_text: string;
  backup_file: string;
}
export const runIntegrityCheck = () => invoke<IntegrityResult>("run_integrity_check");
export const getDbStats = () => invoke<DbStats>("get_db_stats");
export const runVacuum = () => invoke<VacuumResult>("run_vacuum");
// 直近の手動スキャンの報告(テキスト)。まだスキャンしていなければ null。
export const getScanReport = () => invoke<string | null>("get_scan_report");
/** 実行中の版が、公開済みの最新の安定版に対してどういう状態か。取得できなければ unknown。 */
export type ReleaseStatus = "preview" | "published" | "unknown";
export const getReleaseStatus = () => invoke<ReleaseStatus>("get_release_status");
export const getLogLevel = () => invoke<string>("get_log_level");
export const setLogLevel = (level: string) => invoke<void>("set_log_level", { level });
// 開くのはバックエンドが決めた固定のログフォルダだけで、パスは渡さない。
export const openLogDir = () => invoke<void>("open_log_dir");
export const openDevtools = () => invoke<void>("open_devtools");
export const startScan = () => invoke<ScanSummary>("start_scan");
export const getThumbnails = (videoId: string) =>
  invoke<string[] | null>("get_thumbnails", { videoId });
export const getThumbnailProgress = () => invoke<ThumbnailProgress>("get_thumbnail_progress");
export const playVideo = (filePath: string) => invoke<void>("play_video", { filePath });
export const revealVideoInExplorer = (videoId: string) =>
  invoke<void>("reveal_video_in_explorer", { videoId });
export const copyVideoFiles = (videoIds: string[], cut: boolean) =>
  invoke<FileTransferOutcome>("copy_video_files", { videoIds, cut });
export const dragVideoFiles = (videoIds: string[]) =>
  invoke<FileTransferOutcome>("drag_video_files", { videoIds });
export const pickWbFile = () => invoke<string | null>("pick_wb_file");
export const pickWbThumbnailFolder = () => invoke<string | null>("pick_wb_thumbnail_folder");
export const startWbImport = (
  wbPath: string,
  thumbnailFolderPath: string,
  registerWatchFolders: boolean,
) => invoke<void>("start_wb_import", { wbPath, thumbnailFolderPath, registerWatchFolders });
export const openWbImportLog = () => invoke<void>("open_wb_import_log");
export const listUnmatchedThumbnails = () =>
  invoke<UnmatchedThumbnailDto[]>("list_unmatched_thumbnails");
export const searchLinkCandidates = (term: string, limit: number) =>
  invoke<LinkCandidateDto[]>("search_link_candidates", { term, limit });
export const linkUnmatchedThumbnail = (folderPath: string, fileName: string, videoId: string) =>
  invoke<void>("link_unmatched_thumbnail", { folderPath, fileName, videoId });
export const dismissUnmatchedThumbnail = (folderPath: string, fileName: string) =>
  invoke<void>("dismiss_unmatched_thumbnail", { folderPath, fileName });
export const listDuplicateGroups = () => invoke<DuplicateGroup[]>("list_duplicate_groups");
export const refreshDuplicateGroups = () => invoke<void>("refresh_duplicate_groups");
export const deleteDuplicateVideo = (videoId: string) =>
  invoke<void>("delete_duplicate_video", { videoId });
export const deleteDuplicateVideoAndFile = (videoId: string) =>
  invoke<void>("delete_duplicate_video_and_file", { videoId });
export const unregisterVideos = (videoIds: string[]) =>
  invoke<number>("unregister_videos", { videoIds });
export const listGenerationFailures = () =>
  invoke<GenerationFailuresDto>("list_generation_failures");
export const retryThumbnailGeneration = (videoId: string) =>
  invoke<void>("retry_thumbnail_generation", { videoId });
export const retryMetadataProbe = (videoId: string) =>
  invoke<void>("retry_metadata_probe", { videoId });
export const countMissingThumbnails = () => invoke<number>("count_missing_thumbnails");
export const regenerateMissingThumbnails = () => invoke<number>("regenerate_missing_thumbnails");
export const countMissingMetadata = () => invoke<number>("count_missing_metadata");
export const reprobeMissingMetadata = () => invoke<number>("reprobe_missing_metadata");
export const getRestoreViewStateEnabled = () => invoke<boolean>("get_restore_view_state_enabled");
export const setRestoreViewStateEnabled = (enabled: boolean) =>
  invoke<void>("set_restore_view_state_enabled", { enabled });
export const getRememberWindowSizeEnabled = () =>
  invoke<boolean>("get_remember_window_size_enabled");
export const setRememberWindowSizeEnabled = (enabled: boolean) =>
  invoke<void>("set_remember_window_size_enabled", { enabled });
/** 復元が無効なら null。有効なら、存在しない項目を除いた保存済みの状態。 */
export const loadViewState = () => invoke<SavedViewState | null>("load_view_state");
export const saveViewState = (state: SavedViewState) =>
  invoke<void>("save_view_state", { state });
export const getLibraryCounts = () => invoke<LibraryCounts>("get_library_counts");
// 文字列のまま受け取り、未知の値の扱い(既定へ倒す)は呼び出し側で決める。
export const getAppearance = () => invoke<{ theme: string; mode: string }>("get_appearance");
export const setTheme = (theme: Theme) => invoke<void>("set_theme", { theme });
export const setAppearanceMode = (mode: Mode) => invoke<void>("set_appearance_mode", { mode });
/**
 * タイトルバーの明暗をアプリの外観に揃える。`system` は
 * 強制を解いて OS の設定に従う(null)。WebView 内の配色は CSS の color-scheme が
 * 受け持つので、これはウィンドウ枠側だけの指定。
 */
export const setWindowTheme = (mode: Mode) =>
  getCurrentWindow().setTheme(mode === "system" ? null : mode);

/**
 * Starts a manual database backup and returns at once; the result is shown in a
 * native message dialog by the backend once the backup finishes.
 */
export const runManualBackup = () => invoke<void>("run_manual_backup");

/**
 * Quits by closing the main window, so it goes through the same path as the
 * title bar's close button (including saving the window size).
 */
export const quitApp = () => invoke<void>("quit_app");
