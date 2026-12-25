import { useEffect, useState } from "react";
import {
  countVideosUnderFolder,
  createFolderGroup,
  deleteFolderGroup,
  getFolderLayout,
  listWatchCheckDisabledFolders,
  moveFolderLayoutItem,
  moveFolderLayoutItemTo,
  pickWatchFolders,
  removeWatchFolder,
  renameFolderGroup,
  renameWatchFolder,
  setWatchFolderCheckEnabled,
  startScan,
} from "./api";
import { buildScanSummaryMessage } from "./lib/scanSummaryMessage";
import { rescanState } from "./lib/scanTargets";
import { errorText } from "./lib/errorText";
import type { FolderLayoutItemDto, FolderLayoutItemRef } from "./types";

interface DeleteTarget {
  path: string;
  count: number;
}

// フォルダ管理ダイアログの状態と操作(一覧の取得、追加、再スキャン、並べ替え、
// グループの操作、更新チェックの切り替え、パスの変更、登録解除)。パスの編集、
// グループ名の編集、グループの作成は、ダイアログ全体で同時に1か所だけなので、
// ここにまとめて持つ。
export function useWatchFolders(open: boolean, onChanged: () => void) {
  const [layout, setLayout] = useState<FolderLayoutItemDto[]>([]);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [renameSummary, setRenameSummary] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [lastScanSummary, setLastScanSummary] = useState<string | null>(null);
  const [checkDisabled, setCheckDisabled] = useState<string[]>([]);
  const [reordering, setReordering] = useState(false);
  const [togglingPath, setTogglingPath] = useState<string | null>(null);
  const [orderCheckError, setOrderCheckError] = useState<string | null>(null);
  const [prevOpen, setPrevOpen] = useState(open);
  const [creating, setCreating] = useState(false);
  const [createValue, setCreateValue] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<number | null>(null);
  const [groupValue, setGroupValue] = useState("");
  const [groupError, setGroupError] = useState<string | null>(null);
  const [groupDeleteTarget, setGroupDeleteTarget] = useState<number | null>(null);

  // ダイアログは閉じても unmount されずこの状態が残るので、開き直したときは
  // 編集の途中の状態(行・入力値・エラー)を捨てる。ただし保存中は捨てない。
  // 捨てると行が通常の表示に戻り、保存の失敗のエラーを出す場所が無くなるため、
  // 行を「保存中...」のまま見せ、結果(成功なら編集を閉じ、失敗ならエラー)を
  // その行で届ける。実行中の処理の状態と変更結果の表示は、開き直しても残す。
  // effect の中ではなく描画の途中で直すのは、古い編集の表示を一度でも
  // 描画させないため。初回のマウントは prevOpen が open と同じなので何もしない。
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      // 前回の並べ替えの失敗は、保存中かどうかとは無関係に、開き直した時点で
      // いまの一覧と対応しなくなる。
      setOrderCheckError(null);
    }
    if (open && !savingEdit) {
      setEditingPath(null);
      setEditingValue("");
      setEditError(null);
    }
    // 保存中のグループ操作も、同じ理由で結果を届ける場所を残す。
    if (open && !reordering) {
      setCreating(false);
      setCreateError(null);
      setEditingGroupId(null);
      setGroupError(null);
    }
  }

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    // Independent so one failing call does not keep the other list stale.
    getFolderLayout()
      .then((items) => {
        if (!cancelled) {
          setLayout(items);
        }
      })
      .catch((e) => {
        console.error(e);
        if (!cancelled) {
          setOrderCheckError(errorText(e));
        }
      });
    listWatchCheckDisabledFolders()
      .then((disabled) => {
        if (!cancelled) {
          setCheckDisabled(disabled);
        }
      })
      .catch(console.error);
    return () => {
      cancelled = true;
    };
  }, [open]);

  const folders = layout.flatMap((item) =>
    item.kind === "folder" ? [item.path] : item.folders,
  );
  const rescan = rescanState(folders, checkDisabled);

  // 以下の操作は useCallback で包まず、描画のたびに作り直す。そのため、
  // どの操作もその描画時点の状態を読む。

  // The backend rewrites the check-disabled list on rename/remove/add, so the
  // dialog refetches it rather than mirroring the change. A failed refetch
  // must not block the other updates.
  async function refreshCheckDisabled() {
    try {
      setCheckDisabled(await listWatchCheckDisabledFolders());
    } catch (e) {
      console.error(e);
    }
  }

  // 追加・解除・パスの変更は、グループと並びを含めた一覧を取り直して反映する。
  // 取り直しの失敗は、操作そのものの失敗にはしない。
  async function refreshLayout() {
    try {
      setLayout(await getFolderLayout());
    } catch (e) {
      setOrderCheckError(errorText(e));
    }
  }

  async function handleAdd() {
    try {
      await pickWatchFolders();
      await refreshLayout();
      onChanged();
      await refreshCheckDisabled();
    } catch (e) {
      console.error(e);
    }
  }

  // Folders are registered automatically when added (watcher start / diff
  // scan), so this is a manual full re-check, not a required first step. The
  // backend skips folders whose update check is off.
  async function handleScan() {
    setScanning(true);
    setLastScanSummary(null);
    try {
      const summary = await startScan();
      setLastScanSummary(buildScanSummaryMessage(summary));
      onChanged();
    } catch (e) {
      console.error(e);
    } finally {
      setScanning(false);
    }
  }

  // Where an item goes (including in and out of a group) is decided by the
  // backend, which returns the whole new layout; the display is only ever
  // replaced by that, so a failed save leaves it untouched. `reordering` blocks
  // overlapping layout saves.
  async function handleMove(item: FolderLayoutItemRef, direction: "up" | "down") {
    setOrderCheckError(null);
    setReordering(true);
    try {
      setLayout(await moveFolderLayoutItem(item, direction));
      onChanged();
    } catch (e) {
      setOrderCheckError(errorText(e));
    } finally {
      setReordering(false);
    }
  }

  async function handleDrop(
    item: FolderLayoutItemRef,
    groupId: number | null,
    before: FolderLayoutItemRef | null,
  ) {
    setOrderCheckError(null);
    setReordering(true);
    try {
      setLayout(await moveFolderLayoutItemTo(item, groupId, before));
      onChanged();
    } catch (e) {
      setOrderCheckError(errorText(e));
    } finally {
      setReordering(false);
    }
  }

  function startCreate() {
    cancelEdit();
    cancelGroupEdit();
    setCreateValue("");
    setCreateError(null);
    setCreating(true);
  }

  function cancelCreate() {
    setCreating(false);
    setCreateError(null);
  }

  async function handleCreate() {
    setCreateError(null);
    setReordering(true);
    try {
      setLayout(await createFolderGroup(createValue));
      setCreating(false);
      onChanged();
    } catch (e) {
      setCreateError(errorText(e));
    } finally {
      setReordering(false);
    }
  }

  function startGroupEdit(id: number, name: string) {
    cancelEdit();
    cancelCreate();
    setEditingGroupId(id);
    setGroupValue(name);
    setGroupError(null);
  }

  function cancelGroupEdit() {
    setEditingGroupId(null);
    setGroupError(null);
  }

  async function saveGroupEdit() {
    if (editingGroupId === null) {
      return;
    }
    setGroupError(null);
    setReordering(true);
    try {
      setLayout(await renameFolderGroup(editingGroupId, groupValue));
      setEditingGroupId(null);
      onChanged();
    } catch (e) {
      setGroupError(errorText(e));
    } finally {
      setReordering(false);
    }
  }

  async function confirmGroupDelete() {
    if (groupDeleteTarget === null) {
      return;
    }
    setOrderCheckError(null);
    setDeleting(true);
    try {
      setLayout(await deleteFolderGroup(groupDeleteTarget));
      if (editingGroupId === groupDeleteTarget) {
        cancelGroupEdit();
      }
      onChanged();
    } catch (e) {
      setOrderCheckError(errorText(e));
    } finally {
      setDeleting(false);
      setGroupDeleteTarget(null);
    }
  }

  async function handleToggleCheck(path: string, enabled: boolean) {
    setOrderCheckError(null);
    setTogglingPath(path);
    try {
      const disabled = await setWatchFolderCheckEnabled(path, enabled);
      setCheckDisabled(disabled);
    } catch (e) {
      setOrderCheckError(errorText(e));
    } finally {
      setTogglingPath(null);
    }
  }

  function startEdit(path: string) {
    cancelCreate();
    cancelGroupEdit();
    setEditingPath(path);
    setEditingValue(path);
    setEditError(null);
    setRenameSummary(null);
  }

  function cancelEdit() {
    setEditingPath(null);
    setEditingValue("");
    setEditError(null);
  }

  // The backend rewrites every video path under the old folder path while
  // keeping each video's id/tags/rating/created_at intact, then replaces the
  // folder entry itself. Frontend-side validation is limited to "non-empty";
  // the backend rejects duplicates and containment, so any such rejection
  // surfaces here only as the error string it returns.
  async function saveEdit() {
    if (!editingPath) {
      return;
    }
    const trimmed = editingValue.trim();
    if (!trimmed) {
      setEditError("パスを入力してください");
      return;
    }
    setEditError(null);
    setSavingEdit(true);
    try {
      const result = await renameWatchFolder(editingPath, trimmed);
      await refreshLayout();
      setRenameSummary(
        result.collision_skipped_count > 0
          ? `${result.renamed_count}件のパスを更新しました（${result.collision_skipped_count}件は既存の登録と衝突したためスキップされました）`
          : `${result.renamed_count}件のパスを更新しました`,
      );
      cancelEdit();
      onChanged();
      await refreshCheckDisabled();
    } catch (e) {
      // Surfaced in the UI, not just console.error -- e.g. the backend's
      // duplicate/containment rejection (validate_rename_target) or the
      // folder no longer being registered.
      setEditError(errorText(e));
    } finally {
      setSavingEdit(false);
    }
  }

  async function openDeleteConfirm(path: string) {
    try {
      const count = await countVideosUnderFolder(path);
      setDeleteTarget({ path, count });
    } catch (e) {
      console.error(e);
    }
  }

  function cancelDelete() {
    setDeleteTarget(null);
  }

  async function confirmDelete() {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    try {
      await removeWatchFolder(deleteTarget.path);
      await refreshLayout();
      setDeleteTarget(null);
      onChanged();
      await refreshCheckDisabled();
    } catch (e) {
      console.error(e);
    } finally {
      setDeleting(false);
    }
  }

  return {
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
  };
}
