import { Fragment } from "react";
import { getCollapsedFolderDialogGroups, setCollapsedFolderDialogGroups } from "../api";
import type { DragRow } from "../lib/dragReorder";
import type { FolderLayoutItemDto, FolderLayoutItemRef } from "../types";
import { useCollapsedGroups } from "../useCollapsedGroups";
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

// 閉じたグループの中の行は、描画もせず、ドラッグの対象にもしない。
function dragRows(
  layout: FolderLayoutItemDto[],
  collapsed: number[],
): DragRow<FolderLayoutItemRef>[] {
  const folderRow = (path: string, groupId: number | null): DragRow<FolderLayoutItemRef> => ({
    key: `folder:${path}`,
    ref: { kind: "folder", path },
    label: path,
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
            label: item.name,
            isGroup: true,
            groupId: item.id,
          },
          ...(collapsed.includes(item.id)
            ? []
            : item.folders.map((path) => folderRow(path, item.id))),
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

  const { collapsed, toggleGroup } = useCollapsedGroups(
    getCollapsedFolderDialogGroups,
    setCollapsedFolderDialogGroups,
  );
  const groupIds = layout.flatMap((item) => (item.kind === "group" ? [item.id] : []));

  const confirming = deleteTarget !== null || groupDeleteTarget !== null;
  const canDrag =
    open &&
    !reordering &&
    !deleting &&
    !savingEdit &&
    togglingPath === null &&
    editingPath === null &&
    editingGroupId === null &&
    !confirming;
  const { onPointerDown, rowProps, dragging, overlay } = useDragReorder({
    open,
    rows: dragRows(layout, collapsed),
    enabled: canDrag,
    covered: confirming,
    onDrop: handleDrop,
  });

  if (!open) {
    return null;
  }

  // パスの保存中も、グループの編集を始めさせない(編集は同時に1か所だけ)。
  const groupBusy = reordering || deleting || savingEdit;

  function renderFolder(path: string, grouped: boolean) {
    return (
      <FolderRow
        key={`folder-${path}`}
        {...rowProps(`folder:${path}`)}
        path={path}
        grouped={grouped}
        checkEnabled={!checkDisabled.includes(path)}
        reordering={reordering}
        toggling={togglingPath !== null}
        editing={editingPath === path}
        editingValue={editingValue}
        editError={editError}
        savingEdit={savingEdit}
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
            {layout.map((item) => {
              if (item.kind === "folder") {
                return renderFolder(item.path, false);
              }
              const closed = collapsed.includes(item.id);
              return (
                // 見出しと中のフォルダは、同じ平らな <ul> の兄弟の <li> にする。
                <Fragment key={`group-${item.id}`}>
                  <TagGroupRow
                    {...rowProps(`group:${item.id}`)}
                    name={item.name}
                    count={item.folders.length}
                    collapsed={closed}
                    toggleDisabled={editingPath !== null && item.folders.includes(editingPath)}
                    onToggle={() => toggleGroup(item.id, groupIds)}
                    busy={groupBusy}
                    editing={editingGroupId === item.id}
                    editingValue={groupValue}
                    editError={groupError}
                    deleteLabel="フォルダグループを削除"
                    onStartEdit={() => startGroupEdit(item.id, item.name)}
                    onDelete={() => setGroupDeleteTarget(item.id)}
                    onEditingValueChange={setGroupValue}
                    onSaveEdit={saveGroupEdit}
                    onCancelEdit={cancelGroupEdit}
                  />
                  {!closed && item.folders.map((path) => renderFolder(path, true))}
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
      {overlay}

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
