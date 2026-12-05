//! Migration runner: applies `gb_core::migrations`-ordered SQL against a real
//! `rusqlite::Connection`. The ordering/selection logic itself lives in
//! `gb_core::migrations::pending_migrations` (pure); this module is the
//! adapter that actually executes SQL and owns the transaction.

pub const MIGRATIONS: &[gb_core::migrations::Migration] = &[
    gb_core::migrations::Migration {
        version: 1,
        description: "initial schema: videos, tags, video_tags, schema_version, skipped_files, settings + 6 indexes",
        sql: include_str!("../../migrations/0001_initial.sql"),
    },
    gb_core::migrations::Migration {
        version: 2,
        description: "add videos.mtime for cheap change-detection filtering",
        sql: include_str!("../../migrations/0002_add_mtime.sql"),
    },
    gb_core::migrations::Migration {
        version: 3,
        description: "add videos.kana/roma, a nullable receiving bin for .wb import",
        sql: include_str!("../../migrations/0003_add_kana_roma.sql"),
    },
    gb_core::migrations::Migration {
        version: 4,
        description: "add ffprobe-derived video metadata columns + probed_at",
        sql: include_str!("../../migrations/0004_add_video_metadata.sql"),
    },
    gb_core::migrations::Migration {
        version: 5,
        description: "add sort-order indexes on created_at/rating, verified used via EXPLAIN QUERY PLAN",
        sql: include_str!("../../migrations/0005_add_sort_indexes.sql"),
    },
    gb_core::migrations::Migration {
        version: 6,
        description: "add path_collisions table to persist duplicate candidates from both a path-follow UNIQUE path collision (register_new_path) and a coincidental rehash match (reconcile_known_path)",
        sql: include_str!("../../migrations/0006_add_path_collisions.sql"),
    },
    gb_core::migrations::Migration {
        version: 7,
        description: "add thumbnail_attempts/metadata_attempts to videos for retry-limit tracking",
        sql: include_str!("../../migrations/0007_add_generation_retry_columns.sql"),
    },
    gb_core::migrations::Migration {
        version: 8,
        description: "add videos.thumbnail_ready to remove the per-row filesystem stat() call from list_videos's hot path",
        sql: include_str!("../../migrations/0008_add_thumbnail_ready.sql"),
    },
    gb_core::migrations::Migration {
        version: 9,
        description: "add skipped_files.dismissed (hide a missing file's row without a re-import resurrecting it) and skipped_files.wb_payload (.wb data for registering it offline)",
        sql: include_str!("../../migrations/0009_add_skipped_files_dismissed.sql"),
    },
    gb_core::migrations::Migration {
        version: 10,
        description: "add tags.sort_order (user-defined tag order, NULL = after placed tags by name) and migrate the pinned-tags setting into it",
        sql: include_str!("../../migrations/0010_add_tags_sort_order.sql"),
    },
    gb_core::migrations::Migration {
        version: 11,
        description: "add wb_unmatched_thumbnails: legacy thumbnail files a .wb import could not link, kept for manual linking",
        sql: include_str!("../../migrations/0011_create_wb_unmatched_thumbnails.sql"),
    },
    gb_core::migrations::Migration {
        version: 12,
        description: "drop idx_videos_path, idx_videos_full_hash and idx_path_collisions_video: unused or duplicating an automatic UNIQUE index",
        sql: include_str!("../../migrations/0012_drop_unused_indexes.sql"),
    },
    gb_core::migrations::Migration {
        version: 13,
        description: "add tag_groups and tags.group_id: display-only grouping of tags in the left pane",
        sql: include_str!("../../migrations/0013_add_tag_groups.sql"),
    },
    gb_core::migrations::Migration {
        version: 14,
        description: "add folder_groups and folder_placements: display-only grouping of registered folders",
        sql: include_str!("../../migrations/0014_add_folder_groups.sql"),
    },
];

/// Applies any pending migrations to `conn` inside a single transaction.
/// Re-running this against an already-migrated connection is a no-op.
pub fn run_migrations(conn: &mut rusqlite::Connection) -> rusqlite::Result<()> {
    // Bootstrap: schema_version must exist before we can read the current
    // version from it, even on a brand-new empty database file. The initial
    // migration's own `CREATE TABLE IF NOT EXISTS schema_version` (in
    // 0001_initial.sql) is therefore a no-op the first time it runs.
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at DATETIME DEFAULT CURRENT_TIMESTAMP);",
    )?;

    let current: i64 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_version",
        [],
        |row| row.get(0),
    )?;

    let pending = gb_core::migrations::pending_migrations(current, MIGRATIONS);
    if pending.is_empty() {
        return Ok(());
    }

    let tx = conn.transaction()?;
    for migration in &pending {
        tx.execute_batch(migration.sql)?;
        tx.execute(
            "INSERT INTO schema_version (version) VALUES (?1)",
            [migration.version],
        )?;
    }
    // If anything above returned Err, `tx` is dropped here without being
    // committed and rusqlite rolls it back automatically -- no partial
    // schema is left behind.
    tx.commit()?;
    Ok(())
}
