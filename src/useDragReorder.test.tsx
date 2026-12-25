// フォルダ管理とタグの編集の、ドラッグでの並べ替え。
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import * as api from "./api";
import { FolderDialog } from "./components/FolderDialog";
import { TagBarEditDialog } from "./components/TagBarEditDialog";
import { never } from "./testing/async";
import { lowerHalf, moveTo, press, release, stubDragLayout, upperHalf } from "./testing/dragList";
import { renderWithProviders } from "./testing/render";
import type { FolderLayoutItemDto, TagLayoutItemDto } from "./types";

vi.mock("./api", () => ({
  getFolderLayout: vi.fn(),
  getTagLayout: vi.fn(),
  listWatchCheckDisabledFolders: vi.fn(),
  moveFolderLayoutItemTo: vi.fn(),
  moveTagLayoutItemTo: vi.fn(),
}));

// 行は 0:猫 1:[動物] 2:鳥 3:犬
const TAGS: TagLayoutItemDto[] = [
  { kind: "tag", id: 1, name: "猫", video_count: 0 },
  { kind: "group", id: 10, name: "動物", tags: [{ id: 3, name: "鳥", video_count: 0 }] },
  { kind: "tag", id: 2, name: "犬", video_count: 0 },
];
// 行は 0:A 1:[g] 2:B
const FOLDERS: FolderLayoutItemDto[] = [
  { kind: "folder", path: "A" },
  { kind: "group", id: 1, name: "g", folders: ["B"] },
];

let layout: ReturnType<typeof stubDragLayout>;

beforeEach(() => {
  layout = stubDragLayout();
  vi.mocked(api.getTagLayout).mockResolvedValue(TAGS);
  vi.mocked(api.getFolderLayout).mockResolvedValue(FOLDERS);
  vi.mocked(api.listWatchCheckDisabledFolders).mockResolvedValue([]);
  vi.mocked(api.moveTagLayoutItemTo).mockResolvedValue(TAGS);
  vi.mocked(api.moveFolderLayoutItemTo).mockResolvedValue(FOLDERS);
});

afterEach(() => {
  // 次のテストへ、押したままの状態を持ち越さない。
  fireEvent.blur(window);
});

const indicator = () => screen.queryByTestId("drag-indicator");
const nextTask = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

async function renderTags() {
  const onClose = vi.fn();
  const onChanged = vi.fn();
  const view = renderWithProviders(
    <TagBarEditDialog open onClose={onClose} onChanged={onChanged} onTagDeleted={vi.fn()} />,
  );
  await screen.findByText("猫");
  const overlay = document.querySelector(".dialog-overlay")!;
  return { ...view, onClose, onChanged, overlay };
}

/** 猫を掴んで、動物グループの先頭の上まで動かす。 */
function dragCatIntoGroup() {
  press(screen.getByText("猫"), upperHalf(0));
  moveTo(lowerHalf(1));
}

describe("タグの編集", () => {
  test("ドラッグで落とした位置を保存し、onChanged を呼ぶ", async () => {
    const { onChanged } = await renderTags();

    dragCatIntoGroup();
    expect(indicator()).toHaveClass("drag-indicator--grouped");
    release(lowerHalf(1));

    expect(api.moveTagLayoutItemTo).toHaveBeenCalledWith("tag", 1, 10, { kind: "tag", id: 3 });
    expect(indicator()).toBeNull();
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  });

  test("グループの見出しを掴むと、グループごと移る", async () => {
    await renderTags();

    press(screen.getByText("動物"), upperHalf(1));
    moveTo(lowerHalf(3));
    release(lowerHalf(3));

    expect(api.moveTagLayoutItemTo).toHaveBeenCalledWith("group", 10, null, null);
  });

  test("数ピクセル動かすまではドラッグにならず、いまの位置に落としても保存しない", async () => {
    await renderTags();

    press(screen.getByText("猫"), 5);
    moveTo(8);
    expect(indicator()).toBeNull();
    release(8);

    press(screen.getByText("猫"), 5);
    moveTo(15);
    expect(indicator()).not.toBeNull();
    release(15);

    expect(api.moveTagLayoutItemTo).not.toHaveBeenCalled();
  });

  test("ボタンを押して動かしても、ドラッグにならない", async () => {
    await renderTags();

    press(screen.getAllByTestId("tag-bar-edit-move-down-btn")[0], upperHalf(0));
    moveTo(lowerHalf(3));

    expect(indicator()).toBeNull();
  });

  test("Escape はドラッグだけを取り消し、ボタンを離してもダイアログは閉じない", async () => {
    const { onClose, overlay } = await renderTags();

    dragCatIntoGroup();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(indicator()).toBeNull();
    moveTo(lowerHalf(3));
    expect(indicator()).toBeNull();
    release(lowerHalf(3));
    fireEvent.click(overlay);

    expect(onClose).not.toHaveBeenCalled();
    expect(api.moveTagLayoutItemTo).not.toHaveBeenCalled();
    // ドラッグの後は、Escape も背景のクリックも元どおり。
    await nextTask();
    fireEvent.click(overlay);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test("取り消した後も、ボタンを離すまでは Escape を2度押しや押し続けでも閉じない", async () => {
    const { onClose } = await renderTags();

    dragCatIntoGroup();
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.keyDown(document.body, { key: "Escape", repeat: true });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    release(lowerHalf(1));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("一覧より大きく上で離すと、線を出さず、保存しない", async () => {
    await renderTags();
    layout.listTop = layout.rowsTop = 100;

    press(screen.getByText("犬"), 100 + upperHalf(3));
    moveTo(70);
    expect(indicator()).not.toBeNull();
    moveTo(50);
    expect(indicator()).toBeNull();
    release(50);

    expect(api.moveTagLayoutItemTo).not.toHaveBeenCalled();
  });

  test("区切りが表示範囲の外なら、線を出さず、保存しない", async () => {
    await renderTags();

    press(screen.getByText("犬"), upperHalf(3));
    // 一覧を下へ送って、グループの中ほどだけが見えている状態。
    layout.listTop = 100;
    layout.listHeight = 20;
    layout.rowsTop = 71;
    moveTo(100);
    expect(indicator()).toBeNull();
    release(100);

    expect(api.moveTagLayoutItemTo).not.toHaveBeenCalled();
  });

  test("端に近づくと自動でスクロールし、有効範囲の外では止まる", async () => {
    await renderTags();
    layout.listHeight = 100;
    const list = screen.getByTestId("tag-bar-edit-list");
    let scrollTop = 0;
    Object.defineProperties(list, {
      scrollTop: { get: () => scrollTop, set: (v: number) => (scrollTop = v) },
      scrollHeight: { get: () => 1000 },
      clientHeight: { get: () => 100 },
    });
    const frame = () => act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));

    press(screen.getByText("猫"), upperHalf(0));
    moveTo(95);
    await frame();
    await frame();
    expect(scrollTop).toBeGreaterThan(0);

    fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, clientX: 900, clientY: 95 });
    const stopped = scrollTop;
    await frame();
    await frame();
    expect(scrollTop).toBe(stopped);
  });

  test.each([
    ["ポインターキャプチャを失ったら", (list: Element) =>
      fireEvent.lostPointerCapture(list, { pointerId: 1 })],
    ["ボタンが離れた状態の移動が届いたら", () =>
      fireEvent.pointerMove(window, { pointerId: 1, buttons: 0, clientX: 10, clientY: 30 })],
  ])("%s、後始末をする", async (_, lose) => {
    await renderTags();

    dragCatIntoGroup();
    lose(screen.getByTestId("tag-bar-edit-list"));

    expect(indicator()).toBeNull();
    expect(document.body).not.toHaveClass("is-row-dragging");
    release(lowerHalf(1));
    expect(api.moveTagLayoutItemTo).not.toHaveBeenCalled();
  });

  test("ダイアログの外で離すと、何も保存せず、閉じない", async () => {
    const { onClose, overlay } = await renderTags();

    dragCatIntoGroup();
    fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, clientX: 900, clientY: 900 });
    expect(indicator()).toBeNull();
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 900, clientY: 900 });
    fireEvent.click(overlay);

    expect(onClose).not.toHaveBeenCalled();
    expect(api.moveTagLayoutItemTo).not.toHaveBeenCalled();
  });

  test("pointercancel で取り消し、その後の動きには反応しない", async () => {
    await renderTags();

    dragCatIntoGroup();
    fireEvent.pointerCancel(window, { pointerId: 1 });
    moveTo(lowerHalf(3));
    release(lowerHalf(3));

    expect(indicator()).toBeNull();
    expect(document.body).not.toHaveClass("is-row-dragging");
    expect(api.moveTagLayoutItemTo).not.toHaveBeenCalled();
  });

  test("ドラッグ中に画面が閉じたら、後始末をする", async () => {
    const view = await renderTags();
    const cancelFrame = vi.spyOn(window, "cancelAnimationFrame");

    dragCatIntoGroup();
    view.unmount();

    expect(cancelFrame).toHaveBeenCalled();
    expect(document.body).not.toHaveClass("is-row-dragging");
    release(lowerHalf(1));
    expect(api.moveTagLayoutItemTo).not.toHaveBeenCalled();
  });

  test("保存中と名前の編集中は、ドラッグできない", async () => {
    const { user } = await renderTags();

    await user.click(screen.getAllByTestId("tag-bar-edit-tag-edit-btn")[0]);
    press(screen.getByText("犬"), upperHalf(3));
    moveTo(upperHalf(0));
    expect(indicator()).toBeNull();
    release(upperHalf(0));
    await user.click(screen.getByTestId("tag-bar-edit-tag-cancel-btn"));

    vi.mocked(api.moveTagLayoutItemTo).mockReturnValue(never());
    dragCatIntoGroup();
    release(lowerHalf(1));
    await nextTask();
    dragCatIntoGroup();
    expect(indicator()).toBeNull();
    expect(api.moveTagLayoutItemTo).toHaveBeenCalledTimes(1);
  });

  test("保存に失敗したら、エラーを出して表示は変えない", async () => {
    await renderTags();
    vi.mocked(api.moveTagLayoutItemTo).mockRejectedValue("保存に失敗");

    const shown = () => screen.getAllByRole("listitem").map((li) => li.textContent);
    const before = shown();
    dragCatIntoGroup();
    release(lowerHalf(1));

    expect(await screen.findByTestId("tag-bar-edit-error")).toHaveTextContent("保存に失敗");
    expect(shown()).toEqual(before);
  });
});

describe("フォルダ管理", () => {
  async function renderFolders() {
    const onClose = vi.fn();
    const onChanged = vi.fn();
    const dialog = (open: boolean) => (
      <FolderDialog open={open} onClose={onClose} onChanged={onChanged} />
    );
    const view = renderWithProviders(dialog(true));
    await screen.findByText("A");
    await act(async () => {});
    return { ...view, onClose, onChanged, setOpen: (open: boolean) => view.rerender(dialog(open)) };
  }

  test("フォルダをグループの外へ、ドラッグで出して保存する", async () => {
    const { onChanged } = await renderFolders();

    press(screen.getByText("B"), upperHalf(2));
    moveTo(upperHalf(0));
    release(upperHalf(0));

    expect(api.moveFolderLayoutItemTo).toHaveBeenCalledWith(
      { kind: "folder", path: "B" },
      null,
      { kind: "folder", path: "A" },
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  });

  test("ドラッグ中に閉じたら取り消し、開き直しても残らない", async () => {
    const { setOpen } = await renderFolders();

    press(screen.getByText("A"), upperHalf(0));
    moveTo(lowerHalf(2));
    setOpen(false);
    expect(indicator()).toBeNull();
    expect(document.body).not.toHaveClass("is-row-dragging");
    setOpen(true);
    release(lowerHalf(2));

    expect(api.moveFolderLayoutItemTo).not.toHaveBeenCalled();
  });
});
