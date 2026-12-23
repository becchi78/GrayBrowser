import {
  useCallback,
  useEffect,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from "react";
import {
  clearSelection,
  clickSelect,
  pruneSelection,
  selectAll,
  selectionForContextMenu,
  type ClickModifiers,
  type SelectionState,
} from "./lib/multiSelect";
import { isTextEditTarget, isTextEntryTarget } from "./lib/textEntryTarget";
import type { VideoDto } from "./types";

// 一覧の複数選択(クリック・Ctrl/⌘/Shift のクリック・Ctrl/⌘+A・Esc、取り直しで
// 消えた行の整理、件数の通知)。listRef はキー操作を受ける一覧のスクロール要素で、
// 修飾キー付きのクリックでフォーカスを移す。onTransfer は Ctrl/⌘+C(cut=false)と
// Ctrl/⌘+X(cut=true)で、選択中の id を一覧の並び順で受け取る。
export function useListSelection(
  videos: VideoDto[],
  onSelectionCountChange: (count: number) => void,
  listRef: RefObject<HTMLDivElement | null>,
  onTransfer: (videoIds: string[], cut: boolean) => void,
) {
  // Selection only highlights rows (via the CSS classes VideoRow applies
  // itself). Held by id so rows scrolled out of the virtualizer's window stay
  // selected.
  const [selection, setSelection] = useState<SelectionState>(clearSelection);

  useEffect(() => {
    onSelectionCountChange(selection.ids.size);
  }, [selection.ids.size, onSelectionCountChange]);

  // 取り直した一覧に合わせて選択を整理する。setSelection しか使わないので
  // 描画をまたいで同じ関数のまま。
  // Only videos that vanished from the list (e.g. a watch folder was
  // removed) are dropped; a plain refresh must not wipe the user's
  // selection.
  const prune = useCallback((rows: VideoDto[]) => {
    setSelection((prev) =>
      pruneSelection(
        prev,
        rows.map((v) => v.id),
      ),
    );
  }, []);

  // 選択を全部外す。setSelection しか使わないので描画をまたいで同じ関数のまま。
  const clear = useCallback(() => {
    setSelection(clearSelection());
  }, []);

  function handleSelect(video: VideoDto, mods: ClickModifiers) {
    const orderedIds = videos.map((v) => v.id);
    setSelection((prev) => clickSelect(prev, orderedIds, video.id, mods));
  }

  // 右クリックやドラッグを始めた行に合わせて選択を決め、操作の対象にする id を返す。
  function selectForContextMenu(videoId: string): string[] {
    const next = selectionForContextMenu(selection, videoId);
    setSelection(next);
    return [...next.ids];
  }

  function orderedSelectedIds(ids: ReadonlySet<string>): string[] {
    return videos.filter((v) => ids.has(v.id)).map((v) => v.id);
  }

  // 文字列を選択しているとき(ファイル名のコピーなど)と文字の入力欄では、標準の
  // コピー・切り取りを残す。チェックボックスには標準の動作がないので対象にする。
  function handleTransferKey(e: KeyboardEvent<HTMLDivElement>) {
    const key = e.key.toLowerCase();
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.repeat) return;
    if (key !== "c" && key !== "x") return;
    if (isTextEditTarget(e.target) || window.getSelection()?.toString()) return;
    const ids = orderedSelectedIds(selection.ids);
    if (ids.length === 0) return;
    e.preventDefault();
    onTransfer(ids, key === "x");
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    handleTransferKey(e);
    if (isTextEntryTarget(e.target)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSelection(selectAll(videos.map((v) => v.id)));
    } else if (e.key === "Escape") {
      setSelection(clearSelection());
    }
  }

  // Shift/Ctrl+click would otherwise start the browser's own text selection.
  // preventDefault also suppresses the focus change, and the keyboard
  // shortcuts need the list focused, so focus it by hand.
  function handleMouseDown(e: MouseEvent<HTMLDivElement>) {
    // ドラッグできる領域では preventDefault するとドラッグが始まらない
    // (Shift+ドラッグの移動ができなくなる)。代わりに文字列の選択を外し、
    // Ctrl/⌘+C が前に選んだ文字列ではなく選択中の動画に効くようにする。
    if (e.target instanceof Element && e.target.closest('[draggable="true"]')) {
      if (e.button === 0) window.getSelection()?.removeAllRanges();
      return;
    }
    if (!(e.ctrlKey || e.metaKey || e.shiftKey)) return;
    if (e.target instanceof Element && e.target.closest("input, textarea, select, button, a")) {
      return;
    }
    e.preventDefault();
    listRef.current?.focus({ preventScroll: true });
  }

  return {
    selectedIds: selection.ids,
    multiSelected: selection.ids.size >= 2,
    prune,
    clear,
    handleSelect,
    selectForContextMenu,
    orderedSelectedIds,
    handleKeyDown,
    handleMouseDown,
  };
}
