import { dragRowClass } from "../lib/dragReorder";
import type { TagWithCountDto } from "../types";
import { TrashIcon } from "./SidebarIcons";

interface Props {
  /** 指定すると、行を掴んで移せる。 */
  dragKey?: string;
  /** この行を含むまとまりをドラッグ中。 */
  dragged?: boolean;
  /** 選択中の行。 */
  selected?: boolean;
  tag: TagWithCountDto;
  /** グループの中の行か。インデントだけが変わる。 */
  grouped: boolean;
  /** 保存中・削除中。すべてのボタンを押せなくする。 */
  busy: boolean;
  /** この行が名前の編集中か。 */
  editing: boolean;
  editingValue: string;
  editError: string | null;
  onStartEdit: () => void;
  onDelete: () => void;
  onEditingValueChange: (value: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
}

// タグの編集画面の、タグ1行。状態は持たず、値と操作は呼び出し側から受け取る。
export function TagRow({
  dragKey,
  dragged,
  selected,
  tag,
  grouped,
  busy,
  editing,
  editingValue,
  editError,
  onStartEdit,
  onDelete,
  onEditingValueChange,
  onSaveEdit,
  onCancelEdit,
}: Props) {
  return (
    <li
      className={dragRowClass(
        grouped ? "tag-bar-edit-row tag-bar-edit-row--grouped" : "tag-bar-edit-row",
        dragKey,
        dragged,
        selected,
      )}
      data-drag-key={dragKey}
      data-testid="tag-bar-edit-row"
    >
      {editing ? (
        <div className="tag-bar-edit-group-edit">
          <div className="tag-bar-edit-input-controls">
            <input
              className="tag-bar-edit-name-input"
              data-testid="tag-bar-edit-tag-name-input"
              aria-label="タグ名"
              value={editingValue}
              onChange={(e) => onEditingValueChange(e.target.value)}
              disabled={busy}
            />
            <button
              type="button"
              data-testid="tag-bar-edit-tag-save-btn"
              onClick={onSaveEdit}
              disabled={busy}
            >
              {busy ? "保存中..." : "保存"}
            </button>
            <button
              type="button"
              data-testid="tag-bar-edit-tag-cancel-btn"
              onClick={onCancelEdit}
              disabled={busy}
            >
              キャンセル
            </button>
          </div>
          {editError && (
            <p className="tag-bar-edit-error" data-testid="tag-bar-edit-tag-edit-error">
              {editError}
            </p>
          )}
        </div>
      ) : (
        <>
          <span className="tag-bar-edit-row-name" title={tag.name}>
            {tag.name}
          </span>
          <button
            type="button"
            className="tag-bar-edit-rename-btn"
            aria-label="タグ名を編集"
            data-testid="tag-bar-edit-tag-edit-btn"
            onClick={onStartEdit}
            disabled={busy}
          >
            ✎
          </button>
          <button
            type="button"
            className="tag-bar-edit-delete-btn"
            aria-label="タグを削除"
            data-testid="tag-bar-edit-delete-btn"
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
