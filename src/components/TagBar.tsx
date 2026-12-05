import { useEffect, useState } from "react";
import { getCollapsedTagGroups, getTagLayout, setCollapsedTagGroups } from "../api";
import { onCatalogChanged } from "../events";
import { createTrailingDebounce } from "../lib/timing";
import { useCollapsedGroups } from "../useCollapsedGroups";
import { REFETCH_DELAY_MS } from "../useLibraryCounts";
import type { TagLayoutItemDto, TagWithCountDto } from "../types";
import { CountPill } from "./CountPill";
import { SidebarGroupHeader } from "./SidebarGroupHeader";

interface Props {
  selected: number[];
  onChange: (tagIds: number[]) => void;
  /** 編集モーダル保存後にparentがbumpする(FolderSidebarのrefreshKeyと同じ形) */
  refreshKey?: number;
  /** 各タグの件数のピルを出すか。 */
  showCounts?: boolean;
}

// 左ペイン用のタグ絞り込み(複数選択)。タグとタググループをフォルダ一覧と同じ縦の
// ボタンリストで出す。順序は [すべて解除] の後に、編集画面で決めた並び
// (バックエンドが返す順そのまま)。
// グループは表示上の入れ物で、クリックは開閉だけ。絞り込みは選択中のタグ
// そのものの AND のままで、グループの有無で意味は変わらない。
// 並びの編集は、ハンバーガーメニューの「タグの編集...」からのみ開く。
// この部品自体には編集への導線は置かない。
export function TagBar({ selected, onChange, refreshKey, showCounts = false }: Props) {
  const [layout, setLayout] = useState<TagLayoutItemDto[]>([]);
  const { collapsed, toggleGroup } = useCollapsedGroups(
    getCollapsedTagGroups,
    setCollapsedTagGroups,
  );

  // get_tag_layout on mount + re-fetch on catalog:changed -- a newly assigned
  // tag (via a video's own TagEditor) must appear as a candidate here without
  // a full app reload. refreshKey is bumped by the parent once the edit
  // dialog saves a new order, which re-runs this effect to pick it up.
  useEffect(() => {
    let cancelled = false;
    const reload = () => {
      getTagLayout()
        .then((items) => {
          if (!cancelled) setLayout(items);
        })
        .catch(console.error);
    };
    reload();
    // 生成中は通知が続けて届くので、最後の通知から待って1回だけ取り直す。
    const debounced = createTrailingDebounce(reload, REFETCH_DELAY_MS);
    const unlisten = onCatalogChanged(debounced.call);
    return () => {
      cancelled = true;
      debounced.cancel();
      unlisten();
    };
  }, [refreshKey]);

  if (layout.length === 0) return null;

  function toggle(tagId: number) {
    onChange(
      selected.includes(tagId) ? selected.filter((id) => id !== tagId) : [...selected, tagId],
    );
  }

  function renderTag(tag: TagWithCountDto, grouped: boolean) {
    const active = selected.includes(tag.id);
    let className = "folder-sidebar-item";
    if (active) className += " folder-sidebar-item--active";
    if (grouped) className += " tag-bar-chip--grouped";
    return (
      <button
        key={`tag-${tag.id}`}
        type="button"
        className={className}
        title={tag.name}
        onClick={() => toggle(tag.id)}
        aria-pressed={active}
        data-testid="tag-bar-chip"
      >
        {tag.name}
        {showCounts && <CountPill count={tag.video_count} />}
      </button>
    );
  }

  const groupIds = layout.flatMap((item) => (item.kind === "group" ? [item.id] : []));

  return (
    <div className="tag-bar" data-testid="tag-bar">
      <button
        type="button"
        className="folder-sidebar-item tag-bar-clear-all"
        data-testid="tag-bar-clear-all"
        disabled={selected.length === 0}
        onClick={() => onChange([])}
      >
        すべて解除
      </button>
      {layout.map((item) => {
        if (item.kind === "tag") return renderTag(item, false);
        const open = !collapsed.includes(item.id);
        const selectedCount = item.tags.filter((t) => selected.includes(t.id)).length;
        return (
          <div key={`group-${item.id}`} className="tag-bar-group-block">
            <SidebarGroupHeader
              name={item.name}
              open={open}
              selectedCount={selectedCount}
              onToggle={() => toggleGroup(item.id, groupIds)}
              testId="tag-bar-group"
              badgeTestId="tag-bar-group-badge"
            />
            {open && item.tags.map((tag) => renderTag(tag, true))}
          </div>
        );
      })}
    </div>
  );
}
