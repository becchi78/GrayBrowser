import { Fragment } from "react";
import type { DragRow } from "../lib/dragReorder";
import type { FolderLayoutItemDto, FolderLayoutItemRef } from "../types";
import { useDragReorder } from "../useDragReorder";
import { useWatchFolders } from "../useWatchFolders";
import { ConfirmDialog } from "./ConfirmDialog";
import { FolderRow } from "./FolderRow";
import { ModalShell } from "./ModalShell";
import { TagGroupRow } from "./TagGroupRow";

interface Props {
  open: boolean;
  onClose: () => void;
  /** Called whenever a folder is added, removed, or (re-)scanned, so the
   * parent can bump its refresh key and the sidebar/grid/status bar pick it
   * up without a full remount. */
  onChanged: () => void;
}

function dragRows(layout: FolderLayoutItemDto[]): DragRow<FolderLayoutItemRef>[] {
  const folderRow = (path: string, groupId: number | null): DragRow<FolderLayoutItemRef> => ({
    key: `folder:${path}`,
    ref: { kind: "folder", path },
    isGroup: false,
    groupId,
  });
  return layout.flatMap((item) =>
    item.kind === "folder"
      ? [folderRow(item.path, null)]
      : [
          {
            key: `group:${item.id}`,
            ref: { kind: "group", id: item.id } as const,
            isGroup: true,
            groupId: item.id,
          },
          ...item.folders.map((path) => folderRow(path, item.id)),
        ],
  );
}

export function FolderDialog({ open, onClose, onChanged }: Props) {
  const {
    layout,
    checkDisabled,
    rescan,
    orderCheckError,
    renameSummary,
    lastScanSummary,
    scanning,
    reordering,
    togglingPath,
    editingPath,
    editingValue,
    setEditingValue,
    editError,
    savingEdit,
    deleteTarget,
    deleting,
    handleAdd,
    handleScan,
    handleMove,
    handleDrop,
    handleToggleCheck,
    creating,
    createValue,
    setCreateValue,
    createError,
    startCreate,
    cancelCreate,
    handleCreate,
    editingGroupId,
    groupValue,
    setGroupValue,
    groupError,
    startGroupEdit,
    cancelGroupEdit,
    saveGroupEdit,
    groupDeleteTarget,
    setGroupDeleteTarget,
    confirmGroupDelete,
    startEdit,
    cancelEdit,
    saveEdit,
    openDeleteConfirm,
    cancelDelete,
    confirmDelete,
  } = useWatchFolders(open, onChanged);

  const canDrag =
    open &&
    !reordering &&
    !deleting &&
    !savingEdit &&
    togglingPath === null &&
    editingPath === null &&
    editingGroupId === null &&
    deleteTarget === null &&
    groupDeleteTarget === null;
  const { onPointerDown, dragKey, dragging, indicator } = useDragReorder({
    rows: dragRows(layout),
    enabled: canDrag,
    onDrop: handleDrop,
  });
  const keyFor = (key: string) => (canDrag ? key : undefined);

  if (!open) {
    return null;
  }

  const lastIndex = layout.length - 1;
  // パスの保存中も、グループの編集を始めさせない(編集は同時に1か所だけ)。
  const groupBusy = reordering || deleting || savingEdit;

  function renderFolder(path: string, groupId: number | null, isFirst: boolean, isLast: boolean) {
    const grouped = groupId !== null;
    return (
      <FolderRow
        key={`folder-${path}`}
        dragKey={keyFor(`folder:${path}`)}
        dragged={dragKey === `folder:${path}` || dragKey === `group:${groupId}`}
        path={path}
        grouped={grouped}
        isFirst={isFirst}
        isLast={isLast}
        checkEnabled={!checkDisabled.includes(path)}
        reordering={reordering}
        toggling={togglingPath !== null}
        editing={editingPath === path}
        editingValue={editingValue}
        editError={editError}
        savingEdit={savingEdit}
        onMove={(direction) => handleMove({ kind: "folder", path }, direction)}
        onToggleCheck={(enabled) => handleToggleCheck(path, enabled)}
        onStartEdit={() => startEdit(path)}
        onDelete={() => openDeleteConfirm(path)}
        onEditingValueChange={setEditingValue}
        onSaveEdit={saveEdit}
        onCancelEdit={cancelEdit}
      />
    );
  }

  return (
    <>
      <ModalShell
        label="フォルダ管理"
        className="folder-dialog"
        testId="folder-dialog"
        onDismiss={onClose}
        // 登録解除の確認が開いている間は、Escape で確認だけを閉じる。
        dismissible={!dragging && deleteTarget === null && groupDeleteTarget === null}
      >
        <h2>フォルダ管理</h2>
        {creating && (
          <div className="tag-bar-edit-create" data-testid="folder-dialog-group-create">
            <div className="tag-bar-edit-input-controls">
              <input
                className="tag-bar-edit-name-input"
                data-testid="folder-dialog-group-create-input"
                aria-label="新しいグループ名"
                placeholder="グループ名"
                value={createValue}
                onChange={(e) => setCreateValue(e.target.value)}
                disabled={groupBusy}
              />
              <button
                type="button"
                data-testid="folder-dialog-group-create-btn"
                onClick={handleCreate}
                disabled={groupBusy}
              >
                作成
              </button>
              <button
                type="button"
                data-testid="folder-dialog-group-create-cancel-btn"
                onClick={cancelCreate}
                disabled={groupBusy}
              >
                キャンセル
              </button>
            </div>
            {createError && (
              <p className="tag-bar-edit-error" data-testid="folder-dialog-group-create-error">
                {createError}
              </p>
            )}
          </div>
        )}
        {layout.length === 0 ? (
          <p className="folder-dialog-empty">
            登録済みのフォルダはありません。
          </p>
        ) : (
          <ul className="folder-dialog-list" onPointerDown={onPointerDown}>
            {layout.map((item, index) => {
              if (item.kind === "folder") {
                return renderFolder(item.path, null, index === 0, index === lastIndex);
              }
              return (
                // 見出しと中のフォルダは、同じ平らな <ul> の兄弟の <li> にする。
                <Fragment key={`group-${item.id}`}>
                  <TagGroupRow
                    dragKey={keyFor(`group:${item.id}`)}
                    dragged={dragKey === `group:${item.id}`}
                    name={item.name}
                    disableUp={index === 0}
                    disableDown={index === lastIndex}
                    busy={groupBusy}
                    editing={editingGroupId === item.id}
                    editingValue={groupValue}
                    editError={groupError}
                    deleteLabel="フォルダグループを削除"
                    onMove={(direction) => handleMove({ kind: "group", id: item.id }, direction)}
                    onStartEdit={() => startGroupEdit(item.id, item.name)}
                    onDelete={() => setGroupDeleteTarget(item.id)}
                    onEditingValueChange={setGroupValue}
                    onSaveEdit={saveGroupEdit}
                    onCancelEdit={cancelGroupEdit}
                  />
                  {/* グループの中のフォルダの ↑↓ は、端でもグループの外へ出られるので常に有効。 */}
                  {item.folders.map((path) => renderFolder(path, item.id, false, false))}
                </Fragment>
              );
            })}
          </ul>
        )}
        {orderCheckError && (
          <p
            className="folder-dialog-order-check-error"
            data-testid="folder-dialog-order-check-error"
          >
            {orderCheckError}
          </p>
        )}
        {renameSummary && (
          <p
            className="folder-dialog-rename-summary"
            data-testid="folder-dialog-rename-summary"
          >
            {renameSummary}
          </p>
        )}
        <div className="folder-dialog-scan-row">
          <button
            type="button"
            data-testid="folder-dialog-scan-btn"
            onClick={handleScan}
            disabled={scanning || !rescan.enabled}
          >
            {scanning ? "スキャン中..." : "再スキャン"}
          </button>
          {lastScanSummary && (
            <span className="scan-summary">{lastScanSummary}</span>
          )}
        </div>
        <p
          className="folder-dialog-scan-note"
          data-testid="folder-dialog-scan-note"
        >
          {rescan.enabled
            ? "「更新チェック」が入っているフォルダを、あらためて全件確認します。チェックを外したフォルダは対象外です。"
            : rescan.reason === "all-check-off"
              ? "すべてのフォルダで「更新チェック」が外れているため、再スキャンできません。"
              : "フォルダが登録されていないため、再スキャンできません。"}
        </p>
        <div className="dialog-footer">
          <button
            type="button"
            data-testid="folder-dialog-add-btn"
            onClick={handleAdd}
            disabled={reordering || togglingPath !== null}
          >
            + フォルダを追加
          </button>
          <button
            type="button"
            data-testid="folder-dialog-add-group-btn"
            onClick={startCreate}
            disabled={groupBusy}
          >
            + フォルダグループを追加
          </button>
          <button
            type="button"
            data-testid="folder-dialog-close-btn"
            onClick={onClose}
          >
            閉じる
          </button>
        </div>
      </ModalShell>
      {indicator}

      {/* A sibling of the ModalShell, not a child; see ModalShell for why. */}
      <ConfirmDialog
        open={deleteTarget !== null}
        title="フォルダの登録を解除"
        confirmLabel="登録を解除する"
        danger
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={cancelDelete}
      >
        {deleteTarget && (
          <>
            <p>
              このフォルダの登録を解除します。配下の{" "}
              <strong>{deleteTarget.count}</strong>{" "}
              件の動画について、GrayBrowser上のタグ・レーティング・登録日の情報が失われます（動画ファイル自体は削除されません）。
            </p>
            <p className="folder-delete-confirm-path">{deleteTarget.path}</p>
          </>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={groupDeleteTarget !== null}
        title="フォルダグループを削除"
        confirmLabel="削除する"
        danger
        busy={deleting}
        onConfirm={confirmGroupDelete}
        onCancel={() => setGroupDeleteTarget(null)}
      >
        <p>グループを削除します。中のフォルダは登録されたまま、グループなしに戻ります。</p>
      </ConfirmDialog>
    </>
  );
}
