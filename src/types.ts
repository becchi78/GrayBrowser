// Mirrors of the Rust DTOs returned by src-tauri/src/commands/*.rs. Field
// names are kept as-is (snake_case) since Tauri's JSON payloads are not
// case-converted; only top-level command *argument names* are camelCased.

export interface VideoDto {
  id: string;
  file_path: string;
  file_name: string;
  file_size: number;
  duration: number | null;
  status: "online" | "offline";
  rating: number;
  thumbnail_ready: boolean;
  /** 自動の再試行を使い切っても、まだサムネイルがない状態。 */
  thumbnail_failed: boolean;
}

export interface SkippedFileDto {
  id: number;
  file_path: string;
  file_name: string;
  reason: string;
  detected_char: string | null;
  /** 元のファイルが確実にないと確認できた行。 */
  file_missing: boolean;
}

export interface MissingRegistrationResult {
  /** `false` のとき、.wbの情報がなくタグ・レーティングは付いていない。 */
  carried_wb_data: boolean;
}

export interface FfmpegStatusDto {
  available: boolean;
}

export interface TagDto {
  id: number;
  name: string;
}

export interface TagWithCountDto extends TagDto {
  video_count: number;
}

/** 左ペインのタグ一覧の1行。グループなしのタグか、中にタグを持つグループ。 */
export type TagLayoutItemDto =
  | ({ kind: "tag" } & TagWithCountDto)
  | { kind: "group"; id: number; name: string; tags: TagWithCountDto[] };

export type TagLayoutKind = TagLayoutItemDto["kind"];
export type TagMoveDirection = "up" | "down";

/** 登録フォルダ一覧の1行。グループなしのフォルダか、中にフォルダを持つグループ。 */
export type FolderLayoutItemDto =
  | { kind: "folder"; path: string }
  | { kind: "group"; id: number; name: string; folders: string[] };

/** 移動の対象。フォルダはパスで指す。 */
export type FolderLayoutItemRef = { kind: "folder"; path: string } | { kind: "group"; id: number };

// Mirrors src-tauri's SortFieldParam/SortDirectionParam (serde
// rename_all = "snake_case") -- these are the only valid strings the
// list_videos command accepts for sorting.
export type SortField =
  | "file_name"
  | "created_at"
  | "updated_date"
  | "rating"
  | "file_size"
  | "folder";
export type SortDirection = "asc" | "desc";

export interface VideoPropertiesDto {
  width: number | null;
  height: number | null;
  video_codec: string | null;
  audio_codec: string | null;
  bitrate: number | null;
  fps: number | null;
  /** null means "not yet probed" -- render as a pending state, not blank fields. */
  probed_at: string | null;
}

// "Wb" / "wb" throughout the frontend abbreviates WhiteBrowser (its `.wb`
// database files are what the import reads).
//
// Mirrors src-tauri/src/events.rs's WbImportSummary, the payload of the
// wb_import:complete event emitted once when an import finishes.
export interface WbImportSummary {
  /** Number of movie rows in the `.wb`. Equals
   * `registered + skipped + skipped_invalid_name + failed_rows`. */
  total: number;
  /** Always `registered_online + registered_offline`. */
  registered: number;
  registered_online: number;
  registered_offline: number;
  /** Rows that could not be imported (bad date, failed database write). */
  failed_rows: number;
  skipped: number;
  /** Rows not registered because the file name has a machine-dependent
   * character; they are listed in the unregistered-files panel. */
  skipped_invalid_name: number;
  clamped_scores: number;
  tags_assigned: number;
  /** Total tags present in the raw `.wb` source across every row, so the
   * import dialog can tell "tags_assigned === 0 because the source had
   * none" apart from "...because something went wrong". */
  source_tag_count: number;
  thumbnails_linked: number;
  /** thumbnails_linked のうち、名前の一致で自動的に紐付けたもの。 */
  thumbnails_linked_by_name: number;
  thumbnails_failed: number;
  thumbnails_unmatched: number;
  /** thumbnails_unmatched のうち、ファイル名のハッシュが空のもの。 */
  thumbnails_unmatched_empty_hash: number;
  /** Folders this import newly added to the watch-folder list. */
  watch_folders_added: string[];
  watch_folders_skipped_roots: string[];
  /** `::ラベル\…` のパスをドライブ文字に直して登録した行数。 */
  volume_label_resolved: number;
  /** 接続されていない、または同名のドライブが複数あるため直せなかった行数。 */
  volume_label_unresolved: number;
  /** volume_label_unresolved の原因になったラベル。 */
  volume_label_unresolved_labels: string[];
}

// Payload of the wb_import:stage event: gb_core::wb_import::WbImportStage::as_str.
export type WbImportStageId = "reading" | "registering" | "linking";

// Mirrors src-tauri/src/events.rs's TauriWbImportNotifier::notify_progress
// anonymous Progress struct, the payload of the wb_import:progress event.
// `total` is null while the stage cannot know its size yet.
export interface WbImportProgress {
  stage: WbImportStageId;
  processed: number;
  total: number | null;
}

// Mirrors src-tauri/src/dedup/mod.rs's DuplicateGroupMember/DuplicateGroupKind/
// DuplicateGroup. DuplicateGroupKind is #[serde(rename_all = "snake_case")]
// over its PascalCase Rust variant names.
export interface DuplicateGroupMember {
  video_id: string;
  file_path: string;
  file_name: string;
  file_size: number;
  status: "online" | "offline";
  created_at: string;
  /** 秒。未取得なら null。 */
  duration: number | null;
  /** probe 未実施・取得不能なら null。 */
  width: number | null;
  height: number | null;
}

export type DuplicateGroupKind =
  | "quick_hash_confirmed"
  | "path_collision_confirmed"
  | "path_collision_unconfirmed"
  | "quick_hash_candidate_unverified";

export interface DuplicateGroup {
  kind: DuplicateGroupKind;
  members: DuplicateGroupMember[];
}

// Mirrors src-tauri/src/commands/generation_retry_cmds.rs's ExhaustedThumbnailDto/
// ExhaustedMetadataDto/GenerationFailuresDto: videos whose automatic
// thumbnail/metadata generation has exhausted its retry budget.
export interface ExhaustedThumbnailDto {
  id: string;
  file_path: string;
  file_name: string;
  thumbnail_attempts: number;
}

export interface ExhaustedMetadataDto {
  id: string;
  file_path: string;
  file_name: string;
  metadata_attempts: number;
}

export interface GenerationFailuresDto {
  thumbnail_failures: ExhaustedThumbnailDto[];
  metadata_failures: ExhaustedMetadataDto[];
}

// Mirrors src-tauri/src/commands/settings_cmds.rs's RenameWatchFolderResult,
// the return payload of `rename_watch_folder`: the updated folder list plus
// how many `videos` rows were rewritten vs. left untouched due to a path
// collision, so FolderDialog can surface both without a second round trip.
export interface RenameWatchFolderResult {
  folders: string[];
  renamed_count: number;
  collision_skipped_count: number;
}

export interface ScanSummary {
  scanned: number;
  registered: number;
  /** A known path reconciled: content changed and/or reconnected offline -> online. */
  reconciled: number;
  /** A known path whose mtime+file_size still matched -- no DB write occurred. */
  unchanged: number;
  skipped: number;
  /** A known online video confirmed missing this scan and flipped to offline. */
  went_offline: number;
  /** An offline row matched by quick_hash+file_size at a new path and reactivated there. */
  reactivated: number;
  /** Watch folders skipped because they could not be reached; they are neither scanned nor marked offline. */
  unreachable_folders: string[];
}

/** `total === 0` means no thumbnail generation is in progress. */
export interface ThumbnailProgress {
  done: number;
  total: number;
}

export interface RenameSkippedFileResult {
  registered: boolean;
}

export interface LogEntryDto {
  /** ERROR / WARN / INFO / DEBUG / TRACE / UNKNOWN */
  level: string;
  target: string;
  message: string;
}

export interface LogChunkDto {
  entries: LogEntryDto[];
  next_offset: number;
  /** true のとき、保持している分を捨ててから entries を使う。 */
  reset: boolean;
}

// Mirrors gb-core's SavedViewState (the state restored at the next launch).
export interface SavedViewState {
  search: string;
  /** `null` = "すべて". */
  folder_path: string | null;
  sort_field: SortField;
  sort_direction: SortDirection;
  tag_ids: number[];
  ratings: number[];
}

// Mirrors src-tauri/src/commands/wb_unmatched_cmds.rs's UnmatchedThumbnail:
// a legacy thumbnail the .wb import could not attach to a video.
export type UnmatchedThumbnailKind = "empty_hash" | "no_matching_video";

export interface UnmatchedThumbnailDto {
  folder_path: string;
  file_name: string;
  kind: UnmatchedThumbnailKind;
  /** null when the file name carries no usable video name. */
  default_search_term: string | null;
}

// Mirrors wb_unmatched_cmds.rs's LinkCandidate (an offline video).
export interface LinkCandidateDto {
  id: string;
  file_name: string;
  file_path: string;
  /** The video already has thumbnails; linking replaces them. */
  thumbnail_ready: boolean;
}

// Mirrors src-tauri's LibraryCountsDto: whole-library counts that ignore the
// current filters.
export interface LibraryCounts {
  total: number;
  /** One entry per watch folder, including folders with no videos. */
  folders: { folder_path: string; count: number }[];
  /** Only ratings that at least one video has; 0 is "unrated". */
  ratings: { rating: number; count: number }[];
}

/** 動画ファイルをコピー・ドラッグした結果。 */
export interface FileTransferOutcome {
  transferred: number;
  /** オフラインなどで、渡すファイルがなく除外した件数。 */
  skipped: number;
}
