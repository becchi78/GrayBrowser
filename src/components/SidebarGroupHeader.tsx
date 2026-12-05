import { ChevronRightIcon, TagGroupIcon } from "./SidebarIcons";

interface Props {
  name: string;
  open: boolean;
  onToggle: () => void;
  testId: string;
  /** アイコンの色を変えるための追加のクラス。 */
  iconClassName?: string;
}

// 左ペインのグループの見出し行。クリックは開閉だけで、絞り込みは変えない。
// クラス名はタグとフォルダで共通(見た目をそろえる)。
export function SidebarGroupHeader({
  name,
  open,
  onToggle,
  testId,
  iconClassName,
}: Props) {
  return (
    <button
      type="button"
      className="folder-sidebar-item tag-bar-group"
      title={name}
      aria-expanded={open}
      onClick={onToggle}
      data-testid={testId}
    >
      <ChevronRightIcon className="tag-bar-group-chevron" />
      <TagGroupIcon
        className={iconClassName ? `tag-bar-group-icon ${iconClassName}` : "tag-bar-group-icon"}
      />
      <span className="tag-bar-group-name">{name}</span>
    </button>
  );
}
