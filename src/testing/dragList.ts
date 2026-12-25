import { act, fireEvent } from "@testing-library/react";
import { vi } from "vitest";

/**
 * jsdom にはレイアウトが無いので、行を高さ20で上から並べた矩形を返す。戻り値を
 * 書き換えると、一覧の表示範囲と、行の並び始め(スクロール量)を変えられる。
 */
export function stubDragLayout() {
  const layout = { listTop: 0, listHeight: 400, rowsTop: 0 };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const row = this.hasAttribute("data-drag-key");
    const index = row ? Array.from(document.querySelectorAll("[data-drag-key]")).indexOf(this) : 0;
    if (row) return new DOMRect(0, layout.rowsTop + index * 20, 300, 20);
    if (this.tagName === "UL") return new DOMRect(0, layout.listTop, 300, layout.listHeight);
    return new DOMRect(0, 0, 300, 400);
  });
  return layout;
}

export const upperHalf = (index: number) => index * 20 + 5;
export const lowerHalf = (index: number) => index * 20 + 15;

const pointer = { pointerId: 1, isPrimary: true, button: 0, buttons: 1, clientX: 10 };

export function press(element: Element, y: number) {
  fireEvent.pointerDown(element, { ...pointer, clientY: y });
}

export function moveTo(y: number) {
  fireEvent.pointerMove(window, { ...pointer, clientY: y });
}

export function release(y: number) {
  fireEvent.pointerUp(window, { ...pointer, buttons: 0, clientY: y });
}

/** 行を掴んで `toY` で離す。直後の click を抑える処理が終わるまで待つ。 */
export async function dragTo(element: Element, fromY: number, toY: number) {
  press(element, fromY);
  moveTo(toY);
  release(toY);
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

/** 動かさずに押して離す(行のクリック)。ブラウザと同じく、続けて click も届く。 */
export async function tap(element: Element, keys: { ctrlKey?: boolean; shiftKey?: boolean } = {}) {
  fireEvent.pointerDown(element, { ...pointer, ...keys, clientY: 5 });
  fireEvent.pointerUp(window, { ...pointer, ...keys, buttons: 0, clientY: 5 });
  fireEvent.click(element, keys);
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}
