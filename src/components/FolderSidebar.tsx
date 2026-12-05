import { useEffect, useState } from "react";
import {
  checkFolderReachability,
  getCollapsedFolderGroups,
  getFolderLayout,
  setCollapsedFolderGroups,
} from "../api";
import type { FolderLayoutItemDto, LibraryCounts } from "../types";
import { useIsFolderUnreachable } from "../reachabilityContext";
import { useCollapsedGroups } from "../useCollapsedGroups";
import { CountPill } from "./CountPill";
import { SidebarGroupHeader } from "./SidebarGroupHeader";

interface Props {
  /** `null` = "すべて" (no folder filter). */
  selected: string | null;
  onSelect: (folderPath: string | null) => void;
  /**
   * Bumped by the parent after a scan/folder-add/folder-remove completes so
   * this list picks up watch folder changes without a full remount. Folder
   * management itself lives in `FolderDialog` -- this component only
   * mirrors `get_folder_layout` for the selection UI.
   */
  refreshKey?: number;
  /** 件数のピル。省略・未取得の間は出さない。 */
  counts?: LibraryCounts | null;
}

// Registered-folder list + selection state. "すべて" clears the filter;
// clicking a folder scopes the grid to it via `list_videos`'s `folder_path`
// argument (wired end-to-end through ThumbnailGrid -> api.listVideos).
// グループは表示上の入れ物で、クリックは開閉だけ。
export function FolderSidebar({ selected, onSelect, refreshKey, counts }: Props) {
  const [layout, setLayout] = useState<FolderLayoutItemDto[]>([]);
  const { collapsed, toggleGroup } = useCollapsedGroups(
    getCollapsedFolderGroups,
    setCollapsedFolderGroups,
  );
  const folderCounts = new Map(counts?.folders.map((f) => [f.folder_path, f.count]));

  useEffect(() => {
    let cancelled = false;
    getFolderLayout()
      .then((items) => {
        if (!cancelled) setLayout(items);
      })
      .catch(console.error);
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const groupIds = layout.flatMap((item) => (item.kind === "group" ? [item.id] : []));

  function renderFolder(folder: string, grouped: boolean) {
    return (
      <FolderSidebarItem
        key={`folder-${folder}`}
        folder={folder}
        grouped={grouped}
        active={selected === folder}
        onSelect={onSelect}
        count={folderCounts.get(folder)}
      />
    );
  }

  return (
    <div className="folder-sidebar" data-testid="folder-sidebar">
      <button
        type="button"
        className={
          selected === null
            ? "folder-sidebar-item folder-sidebar-item--active"
            : "folder-sidebar-item"
        }
        data-testid="folder-sidebar-all"
        onClick={() => onSelect(null)}
      >
        すべて
        <CountPill count={counts?.total} />
      </button>
      {layout.map((item) => {
        if (item.kind === "folder") return renderFolder(item.path, false);
        const open = !collapsed.includes(item.id);
        return (
          <div key={`group-${item.id}`} className="folder-sidebar-group-block">
            <SidebarGroupHeader
              name={item.name}
              open={open}
              selectedCount={item.folders.filter((f) => f === selected).length}
              onToggle={() => toggleGroup(item.id, groupIds)}
              testId="folder-sidebar-group"
              badgeTestId="folder-sidebar-group-badge"
              iconClassName="folder-sidebar-group-icon"
            />
            {open && item.folders.map((folder) => renderFolder(folder, true))}
          </div>
        );
      })}
    </div>
  );
}

interface ItemProps {
  folder: string;
  grouped: boolean;
  active: boolean;
  onSelect: (folderPath: string | null) => void;
  count: number | undefined;
}

// A separate component because the reachability hook cannot be called inside
// the parent's map(). The badge comes before the path so that it stays
// visible when a long path is ellipsized at the end.
function FolderSidebarItem({ folder, grouped, active, onSelect, count }: ItemProps) {
  const unreachable = useIsFolderUnreachable(folder);
  let className = "folder-sidebar-item";
  if (active) className += " folder-sidebar-item--active";
  if (grouped) className += " folder-sidebar-item--grouped";
  return (
    <button
      type="button"
      className={className}
      data-testid="folder-sidebar-item"
      title={unreachable ? "到達できません(オフライン)" : folder}
      onClick={() => {
        onSelect(folder);
        // Not awaited: the answer arrives as a reachability event, and a
        // stalled share must not delay the folder switch. Clicking the
        // already selected folder checks again on purpose.
        checkFolderReachability(folder).catch(console.error);
      }}
    >
      {unreachable && (
        <span className="folder-sidebar-badge" role="img" aria-label="到達できません">
          ⚠
        </span>
      )}
      {folder}
      <CountPill count={count} />
    </button>
  );
}
