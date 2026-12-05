// SearchBox の検索履歴。いつ登録するか(IME の確定を数えない)、候補の絞り込みと
// 選択、削除、キーボード操作を確かめる。
import { act, fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import * as api from "../api";
import { settle } from "../testing/async";
import { renderWithProviders } from "../testing/render";
import { SearchBox } from "./SearchBox";

vi.mock("../api", () => ({
  listSearchHistory: vi.fn(),
  addSearchHistory: vi.fn(),
  removeSearchHistory: vi.fn(),
  clearSearchHistory: vi.fn(),
}));

const HISTORY = ["Cat video", "dog", "catalog"];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listSearchHistory).mockResolvedValue(HISTORY);
  vi.mocked(api.addSearchHistory).mockImplementation(async (term) => [
    term,
    ...HISTORY.filter((t) => t !== term),
  ]);
  vi.mocked(api.removeSearchHistory).mockImplementation(async (term) =>
    HISTORY.filter((t) => t !== term),
  );
  vi.mocked(api.clearSearchHistory).mockResolvedValue(undefined);
});

function renderBox(initial = "") {
  const onChange = vi.fn();
  function Harness() {
    const [value, setValue] = useState(initial);
    return (
      <>
        <SearchBox
          value={value}
          onChange={(next) => {
            onChange(next);
            setValue(next);
          }}
        />
        <button type="button">外側</button>
      </>
    );
  }
  return { ...renderWithProviders(<Harness />), onChange };
}

const input = () => screen.getByTestId<HTMLInputElement>("header-search-input");
const list = () => screen.queryByTestId("search-history");
const terms = () => screen.queryAllByRole("option").map((o) => o.textContent);
const selected = () =>
  screen.queryAllByRole("option", { selected: true }).map((o) => o.textContent);

async function focusBox() {
  act(() => input().focus());
  await settle();
}

test("フォーカスで履歴を出し、外へ移ると閉じる", async () => {
  const { user } = renderBox();
  expect(list()).toBeNull();
  await focusBox();
  expect(terms()).toEqual(HISTORY);
  expect(input()).toHaveAttribute("aria-expanded", "true");

  await user.click(screen.getByRole("button", { name: "外側" }));
  expect(list()).toBeNull();
});

test("履歴が無いときは何も出さない", async () => {
  vi.mocked(api.listSearchHistory).mockResolvedValue([]);
  renderBox();
  await focusBox();
  expect(list()).toBeNull();
  expect(input()).toHaveAttribute("aria-expanded", "false");
});

test("入力中は部分一致(大文字小文字を区別しない)で絞り、一致が無ければ閉じる", async () => {
  const { user } = renderBox();
  await focusBox();
  await user.type(input(), "CAT");
  expect(terms()).toEqual(["Cat video", "catalog"]);
  await user.type(input(), "zzz");
  expect(list()).toBeNull();
});

test("入力しただけ・フォーカスを外しただけでは登録しない", async () => {
  const { user, onChange } = renderBox();
  await user.type(input(), "abc");
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith("abc"));
  await user.click(screen.getByRole("button", { name: "外側" }));
  expect(api.addSearchHistory).not.toHaveBeenCalled();
});

test("Enter で入力中の語を登録して閉じる。空白のみは登録しない", async () => {
  const { user } = renderBox();
  await user.type(input(), "   {Enter}");
  expect(api.addSearchHistory).not.toHaveBeenCalled();

  await user.clear(input());
  await user.type(input(), "cat{Enter}");
  await settle();
  expect(api.addSearchHistory).toHaveBeenCalledExactlyOnceWith("cat");
  expect(list()).toBeNull();
});

test.each([
  ["isComposing", { isComposing: true }],
  ["keyCode 229", { keyCode: 229 }],
])("日本語変換中(%s)のキーは横取りしない", async (_name, ime) => {
  const { user, onChange } = renderBox();
  await focusBox();
  await user.keyboard("{ArrowDown}");
  expect(selected()).toEqual(["Cat video"]);

  expect(fireEvent.keyDown(input(), { key: "ArrowDown", ...ime })).toBe(true);
  expect(selected()).toEqual(["Cat video"]);
  expect(fireEvent.keyDown(input(), { key: "Enter", ...ime })).toBe(true);
  expect(fireEvent.keyDown(input(), { key: "Escape", ...ime })).toBe(true);

  expect(list()).not.toBeNull();
  expect(api.addSearchHistory).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
});

test("候補をクリックすると、すぐに検索して先頭へ移す", async () => {
  const { user, onChange } = renderBox();
  await focusBox();
  vi.useFakeTimers();
  try {
    fireEvent.click(screen.getByRole("option", { name: "dog" }));
    // デバウンスの時間を進めずに反映されている。
    expect(onChange).toHaveBeenCalledExactlyOnceWith("dog");
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(onChange).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
  expect(input()).toHaveValue("dog");
  expect(api.addSearchHistory).toHaveBeenCalledExactlyOnceWith("dog");
  expect(list()).toBeNull();

  // フォーカスしたままでも、クリックで開き直せる。欄に語があっても全件を出す。
  await user.click(input());
  expect(terms()).toEqual(["dog", "Cat video", "catalog"]);
});

test("デバウンス前に候補を選ぶと、入力途中の語は後から検索されない", async () => {
  const { onChange } = renderBox();
  await focusBox();
  vi.useFakeTimers();
  try {
    fireEvent.change(input(), { target: { value: "do" } });
    await act(() => vi.advanceTimersByTimeAsync(100));
    fireEvent.click(screen.getByRole("option", { name: "dog" }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
  } finally {
    vi.useRealTimers();
  }
  expect(onChange.mock.calls).toEqual([["dog"]]);
  expect(input()).toHaveValue("dog");
});

test("復元された語があっても全件を出し、文字を変えてから絞る。開き直すと全件に戻る", async () => {
  const { user } = renderBox("do");
  await focusBox();
  expect(terms()).toEqual(HISTORY);
  await user.type(input(), "g");
  expect(terms()).toEqual(["dog"]);
  // 開いている一覧を押しても、絞り込みは変わらない。
  await user.click(input());
  expect(terms()).toEqual(["dog"]);

  await user.click(screen.getByRole("button", { name: "外側" }));
  await focusBox();
  expect(terms()).toEqual(HISTORY);
});

test("Enter で閉じたあとに開き直すと全件を出す", async () => {
  const { user } = renderBox();
  await user.type(input(), "dog{Enter}");
  await settle();
  expect(list()).toBeNull();
  await user.keyboard("{ArrowDown}");
  expect(terms()).toEqual(["dog", "Cat video", "catalog"]);
});

test("× にフォーカスした状態の Escape は、一覧を閉じて入力欄へ戻る", async () => {
  const behind = vi.fn();
  const { user } = renderBox();
  await focusBox();
  await user.tab();
  expect(screen.getByRole("button", { name: "履歴から「Cat video」を削除" })).toHaveFocus();
  document.addEventListener("keydown", behind);
  try {
    await user.keyboard("{Escape}");
  } finally {
    document.removeEventListener("keydown", behind);
  }
  expect(list()).toBeNull();
  expect(input()).toHaveFocus();
  expect(behind).not.toHaveBeenCalled();
  expect(api.removeSearchHistory).not.toHaveBeenCalled();
});

test("上下キーは入力欄を含めて巡回し、Enter で決定する", async () => {
  const { user, onChange } = renderBox();
  await focusBox();
  expect(selected()).toEqual([]);

  await user.keyboard("{ArrowUp}");
  expect(selected()).toEqual(["catalog"]);
  await user.keyboard("{ArrowDown}");
  expect(selected()).toEqual([]);
  expect(input()).not.toHaveAttribute("aria-activedescendant");
  await user.keyboard("{ArrowDown}{ArrowDown}");
  expect(selected()).toEqual(["dog"]);
  expect(input()).toHaveAttribute(
    "aria-activedescendant",
    screen.getByRole("option", { name: "dog" }).id,
  );

  await user.keyboard("{Enter}");
  await settle();
  expect(onChange).toHaveBeenCalledExactlyOnceWith("dog");
  expect(api.addSearchHistory).toHaveBeenCalledExactlyOnceWith("dog");
  expect(list()).toBeNull();
});

test("Escape は一覧を閉じるだけで背後へ伝えず、閉じていれば伝える", async () => {
  const behind = vi.fn();
  const { user } = renderBox("ca");
  await focusBox();
  document.addEventListener("keydown", behind);
  try {
    expect(fireEvent.keyDown(input(), { key: "Escape" })).toBe(false);
    expect(list()).toBeNull();
    expect(input()).toHaveValue("ca");
    expect(behind).not.toHaveBeenCalled();

    expect(fireEvent.keyDown(input(), { key: "Escape" })).toBe(true);
    expect(behind).toHaveBeenCalledTimes(1);

    await user.keyboard("{ArrowDown}");
    expect(terms()).toEqual(HISTORY);
  } finally {
    document.removeEventListener("keydown", behind);
  }
});

test("× は1件だけ削除し、検索せず、一覧は開いたままにする", async () => {
  const { user, onChange } = renderBox();
  await focusBox();
  await user.click(screen.getByRole("button", { name: "履歴から「dog」を削除" }));
  await settle();
  expect(api.removeSearchHistory).toHaveBeenCalledExactlyOnceWith("dog");
  expect(terms()).toEqual(["Cat video", "catalog"]);
  expect(input()).toHaveFocus();
  expect(onChange).not.toHaveBeenCalled();
  expect(api.addSearchHistory).not.toHaveBeenCalled();
});

test("キーボードで × へ移って削除できる", async () => {
  const { user } = renderBox();
  await focusBox();
  await user.tab();
  expect(screen.getByRole("button", { name: "履歴から「Cat video」を削除" })).toHaveFocus();
  await user.keyboard("{Enter}");
  await settle();
  expect(api.removeSearchHistory).toHaveBeenCalledExactlyOnceWith("Cat video");
  expect(api.addSearchHistory).not.toHaveBeenCalled();
  expect(terms()).toEqual(["dog", "catalog"]);
});

test("履歴をすべて削除すると一覧が消える", async () => {
  const { user } = renderBox();
  await focusBox();
  await user.click(screen.getByRole("button", { name: "履歴をすべて削除" }));
  await settle();
  expect(api.clearSearchHistory).toHaveBeenCalledTimes(1);
  expect(list()).toBeNull();
});

test("履歴の読み込みに失敗しても検索はできる", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(api.listSearchHistory).mockRejectedValue(new Error("boom"));
  const { user, onChange } = renderBox();
  await user.type(input(), "abc");
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith("abc"));
  expect(list()).toBeNull();
});
