import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { abbreviatePath } from "./lib/abbreviatePath";
import { findDropTarget, isUnchanged, skipMoving } from "./lib/dragReorder";
import type { DragRow, DropTarget, MeasuredRow } from "./lib/dragReorder";
import { clearSelection, clickSelect, pruneSelection } from "./lib/multiSelect";
import type { ClickModifiers, SelectionState } from "./lib/multiSelect";

/** これだけ動かすまではドラッグにしない(ただの押下やクリックと区別する)。 */
const DRAG_THRESHOLD_PX = 5;
/** 一覧の端からこの幅に入ると自動でスクロールする。 */
const SCROLL_EDGE_PX = 32;
const SCROLL_MAX_STEP_PX = 14;
/** 一覧の上端からこれより上で離したら、取り消しにする。 */
const ABOVE_LIST_SLACK_PX = 40;

// 行の中でも、押してもドラッグを始めない部品。
const NO_DRAG_SELECTOR = "button, input, textarea, select, label, a";
const BODY_CLASS = "is-row-dragging";
/** カーソルの上に出す名前の最大の文字数。 */
const LABEL_MAX_CHARS = 40;

interface Indicator {
  top: number;
  left: number;
  width: number;
  grouped: boolean;
}

/** ドラッグ中にカーソルに付いて動く表示。 */
interface Ghost {
  x: number;
  y: number;
  label: string;
  /** 掴んだ行のほかに、一緒に動く行の数。 */
  others: number;
}

interface Options<R> {
  /** 画面が開いているか。閉じたら選択を捨てる。 */
  open: boolean;
  /** 表示順の行。行の要素には同じキーの data-drag-key を付ける。 */
  rows: DragRow<R>[];
  /** false の間はドラッグを始めない。ドラッグ中に false になれば取り消す。 */
  enabled: boolean;
  /** 確認ダイアログなどが上に重なっている。その間の Escape は受け取らない。 */
  covered: boolean;
  onDrop: (items: R[], groupId: number | null, before: R | null) => void;
}

interface Session {
  pointerId: number;
  key: string;
  startX: number;
  startY: number;
  x: number;
  y: number;
  list: HTMLElement;
  /** 動かし始めの距離を超えて、ドラッグになった。 */
  active: boolean;
  /** 取り消し済み。ボタンが離されるのだけを待つ。 */
  cancelled: boolean;
  modifiers: ClickModifiers;
  /** ドラッグする、選択した行のキー。掴んだ行だけを動かすときは null。 */
  selected: ReadonlySet<string> | null;
  target: DropTarget<unknown> | null;
  frame: number | null;
  detach: () => void;
}

// ドラッグの終わりの pointerup が、押した場所と離した場所の共通の祖先(ダイアログの
// 背景)の click になって、ダイアログが閉じないようにする。click は pointerup と同じ
// タスクで届くので、次のタスクで外す。
function suppressNextClick() {
  const stop = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener("click", stop, true);
  setTimeout(() => window.removeEventListener("click", stop, true), 0);
}

/**
 * ドロップと自動スクロールが効く範囲に、ポインターがあるか。左右と下はダイアログの
 * 端まで。上は、誤って先頭へ移さないように、一覧のすぐ上までにする。
 */
function isOverDropZone(session: Session): boolean {
  const { x, y, list } = session;
  const zone = (list.closest(".dialog") ?? list).getBoundingClientRect();
  const top = Math.max(zone.top, list.getBoundingClientRect().top - ABOVE_LIST_SLACK_PX);
  return x >= zone.left && x <= zone.right && y >= top && y <= zone.bottom;
}

function measureRows<R>(list: HTMLElement, rows: DragRow<R>[]): MeasuredRow<R>[] {
  const elements = new Map(
    Array.from(list.querySelectorAll<HTMLElement>("[data-drag-key]"), (el) => [
      el.dataset.dragKey,
      el,
    ]),
  );
  return rows.flatMap((row) => {
    const rect = elements.get(row.key)?.getBoundingClientRect();
    return rect ? [{ ...row, top: rect.top, bottom: rect.bottom }] : [];
  });
}

/** 掴んだ行と一緒に動く行のキー。グループは、見出しと中の行。 */
function movingKeys<R>(session: Session, rows: DragRow<R>[]): ReadonlySet<string> {
  const grabbed = rows.find((row) => row.key === session.key);
  if (grabbed?.isGroup) {
    return new Set(rows.filter((row) => row.groupId === grabbed.groupId).map((row) => row.key));
  }
  return session.selected ?? new Set([session.key]);
}

const itemKeys = <R,>(rows: DragRow<R>[]) =>
  rows.filter((row) => !row.isGroup).map((row) => row.key);

/**
 * 一覧の行をポインターで選び、掴んで移す操作。`onPointerDown` を一覧の要素に、
 * `rowProps` を各行に付け、`overlay` を描く。動かさずに離すと選択(クリック、Ctrl、
 * Shift)、動かすとドラッグになる。Escape は、行を押してから離すまではドラッグの
 * 取り消し、そうでなく選択があれば選択の解除として、ここで受け止める。呼び出し側は `dragging` の間、背景のクリックなどでもダイアログを
 * 閉じられないようにする。
 */
export function useDragReorder<R>(options: Options<R>) {
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });

  const sessionRef = useRef<Session | null>(null);
  const [dragged, setDragged] = useState<ReadonlySet<string> | null>(null);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const [selection, setSelection] = useState<SelectionState>(clearSelection);
  /** 選択を持っている一覧。余白のクリックを見分けるのに使う。 */
  const listRef = useRef<HTMLElement | null>(null);

  // 一覧の取り直しや削除で消えた行は、選択に残さない。古い選択を一度も描かないよう、
  // 描画の途中で直す。
  const pruned = options.open
    ? pruneSelection(selection, itemKeys(options.rows))
    : clearSelection();
  if (pruned.ids.size !== selection.ids.size || pruned.anchorId !== selection.anchorId) {
    setSelection(pruned);
  }
  const hasSelection = pruned.ids.size > 0;
  const selectionRef = useRef(pruned);
  useLayoutEffect(() => {
    selectionRef.current = pruned;
  });
  /** 選択を書き換える。次の描画を待たずに、続く操作からも読めるようにする。 */
  const select = useCallback((next: SelectionState) => {
    selectionRef.current = next;
    setSelection(next);
  }, []);
  const [indicator, setIndicator] = useState<Indicator | null>(null);

  const show = useCallback((next: Indicator | null) => {
    setIndicator((prev) =>
      prev &&
      next &&
      prev.top === next.top &&
      prev.left === next.left &&
      prev.width === next.width &&
      prev.grouped === next.grouped
        ? prev
        : next,
    );
  }, []);

  /** 見た目と自動スクロールを止める。ポインターの監視は残す。 */
  const stopVisuals = useCallback((session: Session) => {
    if (session.frame !== null) cancelAnimationFrame(session.frame);
    session.frame = null;
    session.target = null;
    document.body.classList.remove(BODY_CLASS);
    setDragged(null);
    setGhost(null);
    setIndicator(null);
  }, []);

  const teardown = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    sessionRef.current = null;
    stopVisuals(session);
    session.detach();
  }, [stopVisuals]);

  const cancel = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    // まだドラッグになっていない押下は、そのまま忘れる。
    if (!session.active || !session.list.isConnected) {
      teardown();
      return;
    }
    session.cancelled = true;
    stopVisuals(session);
  }, [stopVisuals, teardown]);

  /** いまのポインターの位置から移動先を決め直して、線を描く。 */
  const update = useCallback(
    (session: Session) => {
      const { rows } = optionsRef.current;
      const grabbed = rows.find((row) => row.key === session.key);
      if (!grabbed) {
        cancel();
        return;
      }
      const moving = movingKeys(session, rows);
      const next: Ghost = {
        x: session.x,
        y: session.y,
        label: grabbed.label,
        others: grabbed.isGroup ? 0 : moving.size - 1,
      };
      setGhost((prev) =>
        prev &&
        prev.x === next.x &&
        prev.y === next.y &&
        prev.label === next.label &&
        prev.others === next.others
          ? prev
          : next,
      );
      const list = session.list;
      const listRect = list.getBoundingClientRect();
      const { y } = session;
      if (!isOverDropZone(session)) {
        session.target = null;
        show(null);
        return;
      }
      // スクロールで隠れている行は狙えないようにする。
      let effectiveY = y;
      if (y < listRect.top && list.scrollTop > 0) effectiveY = listRect.top + 1;
      if (y > listRect.bottom && list.scrollTop + list.clientHeight < list.scrollHeight - 1) {
        effectiveY = listRect.bottom - 1;
      }
      let target = findDropTarget(measureRows(list, rows), grabbed, effectiveY);
      if (target) target = skipMoving(rows, target, moving);
      // 区切りが表示範囲の外(大きいグループの端など)なら、線を出さず、そこへは
      // 落とせないようにする。自動スクロールで見えてから狙える。
      if (target && (target.lineY < listRect.top - 1 || target.lineY > listRect.bottom + 1)) {
        target = null;
      }
      session.target = target;
      show(
        target && {
          top: target.lineY,
          left: listRect.left,
          width: list.clientWidth || listRect.width,
          grouped: target.groupId !== null,
        },
      );
    },
    [cancel, show],
  );

  const autoScroll = useCallback(
    (session: Session) => {
      const step = () => {
        if (sessionRef.current !== session || session.cancelled) return;
        const list = session.list;
        const rect = list.getBoundingClientRect();
        const above = rect.top + SCROLL_EDGE_PX - session.y;
        const below = session.y - (rect.bottom - SCROLL_EDGE_PX);
        const speed = (distance: number) =>
          Math.ceil(Math.min(distance / SCROLL_EDGE_PX, 1) * SCROLL_MAX_STEP_PX);
        if (isOverDropZone(session)) {
          if (above > 0) list.scrollTop -= speed(above);
          else if (below > 0) list.scrollTop += speed(below);
        }
        // ホイールでのスクロールにも追従するため、毎回決め直す。
        update(session);
        if (sessionRef.current === session && !session.cancelled) {
          session.frame = requestAnimationFrame(step);
        }
      };
      session.frame = requestAnimationFrame(step);
    },
    [update],
  );

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      // 前の押下の終わりを受け取り損ねていても、ここで片付ける。
      teardown();
      const element = e.target as Element;
      if (!optionsRef.current.enabled || e.button !== 0 || !e.isPrimary) return;
      if (element.closest(NO_DRAG_SELECTOR)) return;
      const key = element.closest<HTMLElement>("[data-drag-key]")?.dataset.dragKey;
      const list = e.currentTarget;
      if (key === undefined) return;

      const session: Session = {
        pointerId: e.pointerId,
        key,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        list,
        active: false,
        cancelled: false,
        modifiers: { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey },
        selected: null,
        target: null,
        frame: null,
        detach: () => {},
      };

      const onMove = (event: PointerEvent) => {
        if (event.pointerId !== session.pointerId) return;
        // ボタンが押されていないのは、離したことを受け取れなかったとき。
        if ((event.buttons & 1) === 0) {
          teardown();
          return;
        }
        if (session.cancelled) return;
        session.x = event.clientX;
        session.y = event.clientY;
        if (!session.active) {
          const moved = Math.hypot(session.x - session.startX, session.y - session.startY);
          if (moved < DRAG_THRESHOLD_PX) return;
          session.active = true;
          // 一覧の外で離しても pointerup を受け取れるようにする。
          list.setPointerCapture?.(session.pointerId);
          document.body.classList.add(BODY_CLASS);
          window.getSelection()?.removeAllRanges();
          // 選んでいる行を掴んだら選択ごと、そうでなければその行だけを動かす。
          const { rows } = optionsRef.current;
          if (selectionRef.current.ids.has(session.key)) {
            session.selected = selectionRef.current.ids;
          } else {
            select(clearSelection());
          }
          setDragged(movingKeys(session, rows));
          autoScroll(session);
        }
        event.preventDefault();
        update(session);
      };

      const onUp = (event: PointerEvent) => {
        if (event.pointerId !== session.pointerId) return;
        suppressNextClick();
        if (!session.active) {
          teardown();
          const moved = Math.hypot(
            event.clientX - session.startX,
            event.clientY - session.startY,
          );
          if (session.cancelled || moved >= DRAG_THRESHOLD_PX) return;
          const { rows } = optionsRef.current;
          const row = rows.find((r) => r.key === session.key);
          if (!row) return;
          listRef.current = list;
          const { ctrl, shift } = session.modifiers;
          // グループの見出しは選べない。ふつうに押したときは、余白と同じく解除する。
          if (!row.isGroup) {
            select(clickSelect(selectionRef.current, itemKeys(rows), row.key, session.modifiers));
          } else if (!ctrl && !shift) {
            select(clearSelection());
          }
          return;
        }
        if (!session.cancelled) {
          session.x = event.clientX;
          session.y = event.clientY;
          update(session);
        }
        const target = session.cancelled ? null : (session.target as DropTarget<R> | null);
        teardown();
        const { rows, enabled, onDrop } = optionsRef.current;
        const grabbed = rows.find((row) => row.key === session.key);
        if (!target || !grabbed || !enabled) return;
        const moving = movingKeys(session, rows);
        if (isUnchanged(rows, moving, target)) return;
        // グループは、見出しを指せば中の行も一緒に動く。
        const items = grabbed.isGroup ? [grabbed] : rows.filter((row) => moving.has(row.key));
        onDrop(
          items.map((row) => row.ref),
          target.groupId,
          target.before,
        );
      };

      const onAbort = (event: Event) => {
        if ("pointerId" in event && event.pointerId !== session.pointerId) return;
        teardown();
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onAbort);
      window.addEventListener("blur", onAbort);
      list.addEventListener("lostpointercapture", onAbort);
      session.detach = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onAbort);
        window.removeEventListener("blur", onAbort);
        list.removeEventListener("lostpointercapture", onAbort);
      };
      sessionRef.current = session;
    },
    [autoScroll, select, teardown, update],
  );

  useEffect(() => {
    if (!options.enabled) cancel();
  }, [options.enabled, cancel]);

  useEffect(() => teardown, [teardown]);

  // ダイアログの Escape(document で受ける)より先に受けて、そちらへは渡さない。
  /** 直前の Escape をここで受け止めた。押し続けの繰り返しも渡さない。 */
  const heldEscapeRef = useRef(false);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const swallow = () => {
        event.preventDefault();
        event.stopPropagation();
      };
      const session = sessionRef.current;
      if (session) {
        // 取り消した後もボタンが離されるまでは受け止め、2度押しで閉じないようにする。
        swallow();
        heldEscapeRef.current = true;
        if (!session.cancelled) {
          session.cancelled = true;
          if (session.active) stopVisuals(session);
        }
        return;
      }
      if (event.repeat && heldEscapeRef.current) {
        swallow();
        return;
      }
      heldEscapeRef.current = false;
      // 名前の編集中も先に選択を解除する。ここで渡すと、ダイアログが閉じて入力中の
      // 値が失われる。
      if (!optionsRef.current.covered && selectionRef.current.ids.size > 0) {
        swallow();
        heldEscapeRef.current = true;
        select(clearSelection());
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [select, stopVisuals]);

  // ダイアログの中の、行でも部品でもない所を押したら、選択を解除する。
  useEffect(() => {
    if (!hasSelection) return;
    const onDown = (event: PointerEvent) => {
      const dialog = listRef.current?.closest(".dialog");
      const target = event.target as HTMLElement;
      if (!optionsRef.current.enabled || event.button !== 0 || !dialog?.contains(target)) return;
      // 複数選択の途中で行を少し外しても、選択が消えないようにする。
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (target.closest(`${NO_DRAG_SELECTOR}, [data-drag-key]`)) return;
      // スクロールバーの操作は、余白のクリックに数えない。
      const right = target.getBoundingClientRect().left + target.clientLeft + target.clientWidth;
      if (target.clientWidth > 0 && event.clientX >= right) return;
      select(clearSelection());
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [hasSelection, select]);

  const rowProps = (key: string) => ({
    dragKey: options.enabled ? key : undefined,
    dragged: dragged?.has(key) ?? false,
    selected: pruned.ids.has(key),
  });

  return {
    onPointerDown,
    rowProps,
    dragging: dragged !== null,
    overlay: createPortal(
      <>
        {indicator && (
          <div
            className={
              indicator.grouped ? "drag-indicator drag-indicator--grouped" : "drag-indicator"
            }
            data-testid="drag-indicator"
            aria-hidden="true"
            style={{ top: indicator.top, left: indicator.left, width: indicator.width }}
          />
        )}
        {ghost && (
          // カーソルの上に出して、下の挿入位置の線と行を隠さない。右半分では左へ
          // 伸ばして、画面の外へはみ出さないようにする。
          <div
            className="drag-ghost"
            data-testid="drag-ghost"
            aria-hidden="true"
            style={{
              top: ghost.y - 12,
              left: ghost.x,
              transform: `translate(${ghost.x > window.innerWidth / 2 ? "-100%" : "0"}, -100%)`,
            }}
          >
            <span className="drag-ghost-label">
              {abbreviatePath(ghost.label, LABEL_MAX_CHARS)}
            </span>
            {ghost.others > 0 && <span>ほか {ghost.others} 件</span>}
          </div>
        )}
      </>,
      document.body,
    ),
  };
}
