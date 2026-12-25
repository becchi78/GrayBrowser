import { dragRowClass } from "../lib/dragReorder";
import { TagGroupIcon, TrashIcon } from "./SidebarIcons";

interface Props {
  /** 指定すると、行を掴んで移せる。 */
  dragKey?: string;
  /** この行を含むまとまりをドラッグ中。 */
  dragged?: boolean;
  /** 選択中の行。 */
  selected?: boolean;
  name: string;
  /** 保存中・削除中。すべてのボタンを押せなくする。 */
  busy: boolean;
  /** この行が名前の編集中か。 */
  editing: boolean;
  editingValue: string;
  editError: string | null;
  /** 削除ボタンの読み上げ名。省略時はタググループ。 */
  deleteLabel?: string;
  onStartEdit: () => void;
  onDelete: () => void;
  onEditingValueChange: (value: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
}

// タグの編集画面とフォルダ管理の、グループ見出し1行。状態は持たず、値と操作は呼び出し側から受け取る。
export function TagGroupRow({
  dragKey,
  dragged,
  selected,
  name,
  busy,
  editing,
  editingValue,
  editError,
  deleteLabel = "タググループを削除",
  onStartEdit,
  onDelete,
  onEditingValueChange,
  onSaveEdit,
  onCancelEdit,
}: Props) {
  return (
    <li
      className={dragRowClass("tag-bar-edit-group-row", dragKey, dragged, selected)}
      data-drag-key={dragKey}
      data-testid="tag-bar-edit-group-row"
    >
      {editing ? (
        <div className="tag-bar-edit-group-edit">
          <div className="tag-bar-edit-input-controls">
            <input
              className="tag-bar-edit-name-input"
              data-testid="tag-bar-edit-group-name-input"
              aria-label="グループ名"
              value={editingValue}
              onChange={(e) => onEditingValueChange(e.target.value)}
              disabled={busy}
            />
            <button
              type="button"
              data-testid="tag-bar-edit-group-save-btn"
              onClick={onSaveEdit}
              disabled={busy}
            >
              {busy ? "保存中..." : "保存"}
            </button>
            <button
              type="button"
              data-testid="tag-bar-edit-group-cancel-btn"
              onClick={onCancelEdit}
              disabled={busy}
            >
              キャンセル
            </button>
          </div>
          {editError && (
            <p className="tag-bar-edit-error" data-testid="tag-bar-edit-group-edit-error">
              {editError}
            </p>
          )}
        </div>
      ) : (
        <>
          <TagGroupIcon className="tag-bar-edit-group-icon" />
          <span className="tag-bar-edit-row-name tag-bar-edit-group-name" title={name}>
            {name}
          </span>
          <button
            type="button"
            className="tag-bar-edit-rename-btn"
            aria-label="グループ名を編集"
            data-testid="tag-bar-edit-group-edit-btn"
            onClick={onStartEdit}
            disabled={busy}
          >
            ✎
          </button>
          <button
            type="button"
            className="tag-bar-edit-delete-btn"
            aria-label={deleteLabel}
            data-testid="tag-bar-edit-group-delete-btn"
            onClick={onDelete}
            disabled={busy}
          >
            <TrashIcon className="delete-btn-icon" />
          </button>
        </>
      )}
    </li>
  );
}
