-- Folder groups: a display-only container for registered folders. The folders
-- themselves have no table; settings.watch_folders (a JSON array of paths)
-- stays the authoritative list, and these tables only add where each one is
-- shown.
--
-- AUTOINCREMENT so a deleted group's id is never handed to a new group: the
-- collapsed/expanded state is stored by group id in settings, and a reused id
-- would make a new group inherit another group's saved state.
CREATE TABLE folder_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  sort_order INTEGER
);

-- group_id NULL = top level. No FOREIGN KEY: the app runs with
-- foreign_keys=OFF, so a dangling value is read as top level. A folder without
-- a row is shown after the placed ones, in watch_folders order, so the display
-- of an existing database does not change.
CREATE TABLE folder_placements (
  folder_path TEXT PRIMARY KEY,
  group_id INTEGER,
  sort_order INTEGER NOT NULL
);
