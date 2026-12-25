import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { findDropTarget, isCurrentPosition } from "./lib/dragReorder";
import type { DragRow, DropTarget, MeasuredRow } from "./lib/dragReorder";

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

interface Indicator {
  top: number;
  left: number;
  width: number;
  grouped: boolean;
}

interface Options<R> {
  /** 表示順の行。行の要素には同じキーの data-drag-key を付ける。 */
  rows: DragRow<R>[];
  /** false の間はドラッグを始めない。ドラッグ中に false になれば取り消す。 */
  enabled: boolean;
  onDrop: (item: R, groupId: number | null, before: R | null) => void;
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

/**
 * 一覧の行をポインターで掴んで移す操作。`onPointerDown` を一覧の要素に付け、
 * `indicator` を描く。行を押してから離すまでの Escape はここで受け止め、ドラッグ
 * だけを取り消す。呼び出し側は `dragging` の間、背景のクリックなどでもダイアログを
 * 閉じられないようにする。
 */
export function useDragReorder<R>(options: Options<R>) {
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });

  const sessionRef = useRef<Session | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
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
    setDragKey(null);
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
      const dragged = rows.find((row) => row.key === session.key);
      if (!dragged) {
        cancel();
        return;
      }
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
      let target = findDropTarget(measureRows(list, rows), dragged, effectiveY);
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
          setDragKey(session.key);
          autoScroll(session);
        }
        event.preventDefault();
        update(session);
      };

      const onUp = (event: PointerEvent) => {
        if (event.pointerId !== session.pointerId) return;
        if (!session.active) {
          teardown();
          return;
        }
        suppressNextClick();
        if (!session.cancelled) {
          session.x = event.clientX;
          session.y = event.clientY;
          update(session);
        }
        const target = session.cancelled ? null : (session.target as DropTarget<R> | null);
        teardown();
        const { rows, enabled, onDrop } = optionsRef.current;
        const dragged = rows.find((row) => row.key === session.key);
        if (!target || !dragged || !enabled) return;
        if (isCurrentPosition(rows, dragged, target)) return;
        onDrop(dragged.ref, target.groupId, target.before);
      };

      const onAbort = (event: Event) => {
        if ("pointerId" in event && event.pointerId !== session.pointerId) return;
        teardown();
      };

      // ダイアログの Escape(document で受ける)より先に受けて、そちらへは渡さない。
      // 取り消した後もボタンが離されるまでは受け止め、キーの押し続けや2度押しで
      // ダイアログが閉じないようにする。
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (session.cancelled) return;
        session.cancelled = true;
        if (session.active) stopVisuals(session);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onAbort);
      window.addEventListener("blur", onAbort);
      window.addEventListener("keydown", onKeyDown, true);
      list.addEventListener("lostpointercapture", onAbort);
      session.detach = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onAbort);
        window.removeEventListener("blur", onAbort);
        window.removeEventListener("keydown", onKeyDown, true);
        list.removeEventListener("lostpointercapture", onAbort);
      };
      sessionRef.current = session;
    },
    [autoScroll, stopVisuals, teardown, update],
  );

  useEffect(() => {
    if (!options.enabled) cancel();
  }, [options.enabled, cancel]);

  useEffect(() => teardown, [teardown]);

  return {
    onPointerDown,
    /** 掴んで動かしている行のキー。 */
    dragKey,
    dragging: dragKey !== null,
    indicator:
      indicator &&
      createPortal(
        <div
          className={
            indicator.grouped ? "drag-indicator drag-indicator--grouped" : "drag-indicator"
          }
          data-testid="drag-indicator"
          aria-hidden="true"
          style={{ top: indicator.top, left: indicator.left, width: indicator.width }}
        />,
        document.body,
      ),
  };
}
