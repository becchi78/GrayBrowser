// FolderDialog の現状の動作を固定する特性テスト。
import { beforeEach, expect, test, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import * as api from "../api";
import { deferred, never } from "../testing/async";
import { dragTo, lowerHalf, stubDragLayout, upperHalf } from "../testing/dragList";
import { renderWithProviders } from "../testing/render";
import type { FolderLayoutItemDto, RenameWatchFolderResult, ScanSummary } from "../types";
import { FolderDialog } from "./FolderDialog";

vi.mock("../api", () => ({
  getCollapsedFolderDialogGroups: vi.fn(),
  setCollapsedFolderDialogGroups: vi.fn(),
  countVideosUnderFolder: vi.fn(),
  createFolderGroup: vi.fn(),
  deleteFolderGroup: vi.fn(),
  getFolderLayout: vi.fn(),
  listWatchCheckDisabledFolders: vi.fn(),
  moveFolderLayoutItemTo: vi.fn(),
  pickWatchFolders: vi.fn(),
  removeWatchFolder: vi.fn(),
  renameFolderGroup: vi.fn(),
  renameWatchFolder: vi.fn(),
  setWatchFolderCheckEnabled: vi.fn(),
  startScan: vi.fn(),
}));

const SUMMARY: ScanSummary = {
  scanned: 5,
  registered: 2,
  reconciled: 1,
  unchanged: 1,
  skipped: 1,
  went_offline: 0,
  reactivated: 0,
  unreachable_folders: [],
};
const SUMMARY_TEXT =
  "検出: 5 / 登録: 2 / 更新: 1 / 変化なし: 1 / スキップ: 1 / オフライン化: 0 / 復帰: 0";

const flat = (...paths: string[]): FolderLayoutItemDto[] =>
  paths.map((path) => ({ kind: "folder", path }));
const group = (id: number, name: string, folders: string[] = []): FolderLayoutItemDto => ({
  kind: "group",
  id,
  name,
  folders,
});
/** これ以降の一覧の取得が返す内容(追加・解除・パス変更のあとの取り直し)。 */
const nextLayout = (...paths: string[]) =>
  vi.mocked(api.getFolderLayout).mockResolvedValue(flat(...paths));

beforeEach(() => {
  vi.mocked(api.getCollapsedFolderDialogGroups).mockResolvedValue([]);
  vi.mocked(api.setCollapsedFolderDialogGroups).mockResolvedValue(undefined);
  // 失敗の経路では console.error に出すだけなので、テストの出力を汚さないよう黙らせる。
  vi.spyOn(console, "error").mockImplementation(() => {});
  stubDragLayout();
  nextLayout("A", "B", "C");
  vi.mocked(api.listWatchCheckDisabledFolders).mockResolvedValue([]);
});

function dialog(open: boolean, onClose: () => void, onChanged: () => void) {
  return <FolderDialog open={open} onClose={onClose} onChanged={onChanged} />;
}

/** 開いて、2つの一覧の取得が反映されるまで待つ。 */
async function renderOpen({ expectRows = 3 }: { expectRows?: number } = {}) {
  const onClose = vi.fn();
  const onChanged = vi.fn();
  const view = renderWithProviders(dialog(true, onClose, onChanged));
  await waitFor(() => expect(api.listWatchCheckDisabledFolders).toHaveBeenCalled());
  if (expectRows > 0) {
    await waitFor(() => expect(rows()).toHaveLength(expectRows));
  }
  // 取得の結果を落ち着かせる。
  await act(async () => {});
  const setOpen = (open: boolean) => view.rerender(dialog(open, onClose, onChanged));
  return { ...view, onClose, onChanged, setOpen };
}

const rows = () => screen.queryAllByTestId("folder-row");
const paths = () => screen.queryAllByTestId("folder-row-path").map((el) => el.textContent);
const row = (path: string) => {
  const found = rows().find(
    (r) => within(r).queryByTestId("folder-row-path")?.textContent === path,
  );
  if (!found) {
    throw new Error(`行が見つからない: ${path}`);
  }
  return found;
};
const inRow = (path: string, testId: string) => within(row(path)).getByTestId(testId);
const checkbox = (path: string) => inRow(path, "folder-row-check-toggle") as HTMLInputElement;
/** 上から並ぶ A, B, C の行を、1つ下の行の後ろへドラッグする。 */
const moveAfterNext = (path: string) => {
  const index = rows().indexOf(row(path));
  return dragTo(row(path), upperHalf(index), lowerHalf(index + 1));
};
const addButton = () => screen.getByTestId("folder-dialog-add-btn");
const scanButton = () => screen.getByTestId("folder-dialog-scan-btn");
const orderCheckError = () => screen.queryByTestId("folder-dialog-order-check-error");
const renameSummary = () => screen.queryByTestId("folder-dialog-rename-summary");
const confirmDialog = () => screen.queryByTestId("confirm-dialog");

// ---- 開閉と一覧の取得 ----

test("閉じているときは何も描画しない", () => {
  renderWithProviders(dialog(false, vi.fn(), vi.fn()));

  expect(screen.queryByTestId("folder-dialog")).toBeNull();
  expect(api.getFolderLayout).not.toHaveBeenCalled();
  expect(api.listWatchCheckDisabledFolders).not.toHaveBeenCalled();
});

test("開くと一覧を取得して表示し、チェックを外したフォルダのチェックは外れている", async () => {
  vi.mocked(api.listWatchCheckDisabledFolders).mockResolvedValue(["B"]);
  await renderOpen();

  expect(paths()).toEqual(["A", "B", "C"]);
  expect(checkbox("A").checked).toBe(true);
  expect(checkbox("B").checked).toBe(false);
  expect(checkbox("C").checked).toBe(true);
});

test("登録解除ボタンには、ゴミ箱アイコンが出る", async () => {
  await renderOpen();

  const btn = inRow("B", "folder-row-delete-btn");
  expect(btn.querySelector("svg")).not.toBeNull();
  expect(btn).not.toHaveTextContent("✕");
});

test("フォルダが無いときは、空の案内を出す", async () => {
  nextLayout();
  await renderOpen({ expectRows: 0 });

  expect(screen.getByText("登録済みのフォルダはありません。")).toBeInTheDocument();
});

test("チェックを外したフォルダの取得が失敗しても、一覧は表示する", async () => {
  vi.mocked(api.listWatchCheckDisabledFolders).mockRejectedValue(new Error("boom"));
  await renderOpen();

  expect(paths()).toEqual(["A", "B", "C"]);
  expect(checkbox("A").checked).toBe(true);
});

test("一覧の取得が失敗しても、チェックを外したフォルダの取得は反映する", async () => {
  vi.mocked(api.getFolderLayout).mockRejectedValue(new Error("boom"));
  // 開いたときの取得だけ成功させ、追加のあとの取得し直しは失敗させる。
  // 表示されるチェック状態は、開いたときに取得したものになる。
  vi.mocked(api.listWatchCheckDisabledFolders)
    .mockResolvedValueOnce(["B"])
    .mockRejectedValueOnce(new Error("refetch failed"));
  const { user } = await renderOpen({ expectRows: 0 });
  nextLayout("A", "B");

  await user.click(addButton());

  await waitFor(() => expect(paths()).toEqual(["A", "B"]));
  expect(checkbox("A").checked).toBe(true);
  expect(checkbox("B").checked).toBe(false);
});

test("閉じたあとに届いた一覧は捨て、開き直したときに反映しない", async () => {
  const first = deferred<FolderLayoutItemDto[]>();
  vi.mocked(api.getFolderLayout).mockReturnValueOnce(first.promise);
  const { setOpen } = await renderOpen({ expectRows: 0 });

  setOpen(false);
  await act(async () => {
    first.resolve(flat("STALE"));
  });
  vi.mocked(api.getFolderLayout).mockReturnValueOnce(never());
  setOpen(true);
  await act(async () => {});

  expect(screen.getByTestId("folder-dialog")).toBeInTheDocument();
  expect(paths()).toEqual([]);
  expect(screen.getByText("登録済みのフォルダはありません。")).toBeInTheDocument();
});

test("閉じたあとに届いたチェック状態は捨て、開き直したときに反映しない", async () => {
  const first = deferred<string[]>();
  vi.mocked(api.listWatchCheckDisabledFolders).mockReturnValueOnce(first.promise);
  const { setOpen } = await renderOpen();

  setOpen(false);
  await act(async () => {
    first.resolve(["A"]);
  });
  vi.mocked(api.listWatchCheckDisabledFolders).mockReturnValueOnce(never());
  setOpen(true);
  await waitFor(() => expect(rows()).toHaveLength(3));
  await act(async () => {});

  expect(checkbox("A").checked).toBe(true);
});

test("開き直したときは、前回のエラー表示を消す", async () => {
  vi.mocked(api.moveFolderLayoutItemTo).mockRejectedValue("rejected order");
  const { setOpen } = await renderOpen();

  await moveAfterNext("A");
  await waitFor(() => expect(orderCheckError()).toHaveTextContent("rejected order"));

  setOpen(false);
  setOpen(true);

  await waitFor(() => expect(orderCheckError()).toBeNull());
  expect(paths()).toEqual(["A", "B", "C"]);
});

// 前回の並べ替えの失敗は、開き直した時点では過去の操作の結果で、いまの一覧とは
// 対応しない。取得の成否を待たずに消し、取得が失敗したときは、その失敗だけを出す。
test("開き直したときに一覧の取得が失敗したら、前回のエラーを消し、取得失敗のエラーだけを出す", async () => {
  vi.mocked(api.moveFolderLayoutItemTo).mockRejectedValue("rejected order");
  const { setOpen } = await renderOpen();

  await moveAfterNext("A");
  await waitFor(() => expect(orderCheckError()).toHaveTextContent("rejected order"));

  vi.mocked(api.getFolderLayout).mockRejectedValueOnce(new Error("boom"));
  const fetchesBefore = vi.mocked(api.getFolderLayout).mock.calls.length;
  setOpen(false);
  setOpen(true);
  await waitFor(() =>
    expect(api.getFolderLayout).toHaveBeenCalledTimes(fetchesBefore + 1),
  );
  await act(async () => {});

  expect(orderCheckError()).toHaveTextContent("boom");
  expect(orderCheckError()).not.toHaveTextContent("rejected order");
  expect(paths()).toEqual(["A", "B", "C"]);
});

test("開き直して一覧の取得を待っているあいだは、前回のエラーが出ていない", async () => {
  vi.mocked(api.moveFolderLayoutItemTo).mockRejectedValue("rejected order");
  const { setOpen } = await renderOpen();

  await moveAfterNext("A");
  await waitFor(() => expect(orderCheckError()).toHaveTextContent("rejected order"));

  vi.mocked(api.getFolderLayout).mockReturnValueOnce(never());
  setOpen(false);
  setOpen(true);
  await act(async () => {});

  expect(orderCheckError()).toBeNull();
  expect(paths()).toEqual(["A", "B", "C"]);
});

test("「閉じる」で onClose を呼び、ダイアログの中のクリックでは呼ばない", async () => {
  const { user, onClose } = await renderOpen();

  await user.click(screen.getByTestId("folder-dialog"));
  expect(onClose).not.toHaveBeenCalled();

  await user.click(screen.getByTestId("folder-dialog-close-btn"));
  expect(onClose).toHaveBeenCalledTimes(1);
});

// ---- 並べ替え ----

test("ドラッグはパスで対象を指し、返ってきた並びで表示を置き換えて onChanged を呼ぶ", async () => {
  vi.mocked(api.moveFolderLayoutItemTo).mockResolvedValue(flat("C", "B", "A"));
  const { onChanged } = await renderOpen();

  await moveAfterNext("A");

  expect(api.moveFolderLayoutItemTo).toHaveBeenLastCalledWith(
    [{ kind: "folder", path: "A" }],
    null,
    { kind: "folder", path: "C" },
  );
  await waitFor(() => expect(paths()).toEqual(["C", "B", "A"]));
  expect(onChanged).toHaveBeenCalledTimes(1);
});

test("↑↓ のボタンは無い", async () => {
  await renderOpen();

  expect(screen.queryByRole("button", { name: /へ移動/ })).toBeNull();
});

test("保存が拒否されたら表示は変えずにエラーを出し、onChanged は呼ばない", async () => {
  vi.mocked(api.moveFolderLayoutItemTo).mockRejectedValue("list changed");
  const { onChanged } = await renderOpen();

  await moveAfterNext("A");

  await waitFor(() => expect(orderCheckError()).toHaveTextContent("list changed"));
  expect(paths()).toEqual(["A", "B", "C"]);
  expect(onChanged).not.toHaveBeenCalled();
  // 失敗のあとは、また掴める。
  expect(row("A")).toHaveClass("drag-row");
});

test("並べ替えの保存中は、ドラッグと追加ができない", async () => {
  const save = deferred<FolderLayoutItemDto[]>();
  vi.mocked(api.moveFolderLayoutItemTo).mockReturnValue(save.promise);
  await renderOpen();

  await moveAfterNext("B");
  await moveAfterNext("A");

  for (const path of ["A", "B", "C"]) {
    expect(row(path)).not.toHaveClass("drag-row");
  }
  expect(addButton()).toBeDisabled();
  expect(api.moveFolderLayoutItemTo).toHaveBeenCalledTimes(1);

  await act(async () => {
    save.resolve(flat("A", "C", "B"));
  });

  expect(paths()).toEqual(["A", "C", "B"]);
  expect(row("A")).toHaveClass("drag-row");
  expect(addButton()).toBeEnabled();
});

// ---- フォルダグループ ----

const addGroupButton = () => screen.getByTestId("folder-dialog-add-group-btn");
const groupRows = () => screen.queryAllByTestId("tag-bar-edit-group-row");
const createInput = () => screen.queryByTestId("folder-dialog-group-create-input");
const groupNameInput = () => screen.queryByTestId("tag-bar-edit-group-name-input");

async function renderGrouped(layout: FolderLayoutItemDto[], expectRows: number) {
  vi.mocked(api.getFolderLayout).mockResolvedValue(layout);
  return renderOpen({ expectRows });
}

test("グループの見出しと、字下げした中のフォルダを出す", async () => {
  await renderGrouped([group(1, "g", ["A"]), ...flat("B")], 2);

  expect(groupRows()).toHaveLength(1);
  expect(groupRows()[0]).toHaveTextContent("g");
  expect(row("A")).toHaveClass("folder-row--grouped");
  expect(row("B")).not.toHaveClass("folder-row--grouped");
});

test("空のグループだけでも、空の案内ではなく一覧を出す", async () => {
  await renderGrouped([group(1, "g")], 0);

  expect(groupRows()).toHaveLength(1);
  expect(screen.queryByText("登録済みのフォルダはありません。")).toBeNull();
});

test("グループのドラッグは id で指す", async () => {
  vi.mocked(api.moveFolderLayoutItemTo).mockResolvedValue([...flat("A"), group(1, "g")]);
  const { onChanged } = await renderGrouped([group(1, "g"), ...flat("A")], 1);

  await dragTo(groupRows()[0], upperHalf(0), lowerHalf(1));

  expect(api.moveFolderLayoutItemTo).toHaveBeenCalledWith([{ kind: "group", id: 1 }], null, null);
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
});

test("グループを作成すると返ってきた一覧を出し、失敗したら入力行にエラーを出す", async () => {
  vi.mocked(api.createFolderGroup)
    .mockRejectedValueOnce("duplicate name")
    .mockResolvedValueOnce([group(1, "g"), ...flat("A", "B", "C")]);
  const { user, onChanged } = await renderOpen();

  await user.click(addGroupButton());
  await user.type(createInput()!, "g");
  await user.click(screen.getByTestId("folder-dialog-group-create-btn"));
  expect(await screen.findByTestId("folder-dialog-group-create-error")).toHaveTextContent(
    "duplicate name",
  );
  expect(onChanged).not.toHaveBeenCalled();

  await user.click(screen.getByTestId("folder-dialog-group-create-btn"));

  expect(api.createFolderGroup).toHaveBeenLastCalledWith("g");
  await waitFor(() => expect(groupRows()).toHaveLength(1));
  expect(createInput()).toBeNull();
  expect(onChanged).toHaveBeenCalledTimes(1);
});

test("作成・グループ名の編集・パスの編集は、同時に1か所だけ", async () => {
  const { user } = await renderGrouped([group(1, "g"), ...flat("A")], 1);

  await user.click(addGroupButton());
  expect(createInput()).not.toBeNull();

  await user.click(screen.getByTestId("tag-bar-edit-group-edit-btn"));
  expect(createInput()).toBeNull();
  expect(groupNameInput()).not.toBeNull();

  await user.click(inRow("A", "folder-row-edit-btn"));
  expect(groupNameInput()).toBeNull();
  expect(screen.getByTestId("folder-row-path-input")).toBeInTheDocument();

  await user.click(addGroupButton());
  expect(screen.queryByTestId("folder-row-path-input")).toBeNull();
  expect(createInput()).not.toBeNull();
});

test("グループ名を保存する", async () => {
  vi.mocked(api.renameFolderGroup).mockResolvedValue([group(1, "g2"), ...flat("A")]);
  const { user } = await renderGrouped([group(1, "g"), ...flat("A")], 1);

  await user.click(screen.getByTestId("tag-bar-edit-group-edit-btn"));
  await user.clear(groupNameInput()!);
  await user.type(groupNameInput()!, "g2");
  await user.click(screen.getByTestId("tag-bar-edit-group-save-btn"));

  expect(api.renameFolderGroup).toHaveBeenCalledWith(1, "g2");
  await waitFor(() => expect(groupRows()[0]).toHaveTextContent("g2"));
  expect(groupNameInput()).toBeNull();
});

test("グループの削除は確認のあとで行う", async () => {
  vi.mocked(api.deleteFolderGroup).mockResolvedValue(flat("A"));
  const { user, onChanged } = await renderGrouped([group(1, "g", ["A"])], 1);

  const deleteBtn = screen.getByTestId("tag-bar-edit-group-delete-btn");
  expect(deleteBtn).toHaveAccessibleName("フォルダグループを削除");
  await user.click(deleteBtn);
  expect(api.deleteFolderGroup).not.toHaveBeenCalled();

  await user.click(screen.getByTestId("confirm-dialog-confirm-btn"));

  expect(api.deleteFolderGroup).toHaveBeenCalledWith(1);
  await waitFor(() => expect(groupRows()).toHaveLength(0));
  expect(paths()).toEqual(["A"]);
  expect(onChanged).toHaveBeenCalledTimes(1);
});

// ---- 更新チェックの切り替え ----

test("更新チェックを切り替えると、返ってきた状態を表示し、onChanged は呼ばない", async () => {
  vi.mocked(api.setWatchFolderCheckEnabled).mockResolvedValue(["A"]);
  const { user, onChanged } = await renderOpen();

  await user.click(checkbox("A"));

  expect(api.setWatchFolderCheckEnabled).toHaveBeenCalledWith("A", false);
  await waitFor(() => expect(checkbox("A").checked).toBe(false));
  expect(onChanged).not.toHaveBeenCalled();
});

test("外れているチェックを入れると、有効にする要求を送る", async () => {
  vi.mocked(api.listWatchCheckDisabledFolders).mockResolvedValue(["B"]);
  vi.mocked(api.setWatchFolderCheckEnabled).mockResolvedValue([]);
  const { user } = await renderOpen();

  await user.click(checkbox("B"));

  expect(api.setWatchFolderCheckEnabled).toHaveBeenCalledWith("B", true);
  await waitFor(() => expect(checkbox("B").checked).toBe(true));
});

test("切り替え中は、すべての行のチェックと追加を押せない", async () => {
  const toggle = deferred<string[]>();
  vi.mocked(api.setWatchFolderCheckEnabled).mockReturnValue(toggle.promise);
  const { user, onChanged } = await renderOpen();

  await user.click(checkbox("B"));

  for (const path of ["A", "B", "C"]) {
    expect(checkbox(path)).toBeDisabled();
  }
  expect(addButton()).toBeDisabled();

  await act(async () => {
    toggle.resolve(["B"]);
  });

  for (const path of ["A", "B", "C"]) {
    expect(checkbox(path)).toBeEnabled();
  }
  expect(addButton()).toBeEnabled();
  expect(checkbox("B").checked).toBe(false);
  expect(onChanged).not.toHaveBeenCalled();
});

test("切り替えが失敗したら、チェックは変えずにエラーを出す", async () => {
  vi.mocked(api.setWatchFolderCheckEnabled).mockRejectedValue("toggle failed");
  const { user, onChanged } = await renderOpen();

  await user.click(checkbox("A"));

  await waitFor(() => expect(orderCheckError()).toHaveTextContent("toggle failed"));
  expect(checkbox("A").checked).toBe(true);
  expect(checkbox("A")).toBeEnabled();
  expect(onChanged).not.toHaveBeenCalled();
});

test.each([
  {
    name: "並べ替え",
    // 1回目は失敗させてエラーを出し、2回目は終わらせない。
    arm: () =>
      vi
        .mocked(api.moveFolderLayoutItemTo)
        .mockRejectedValueOnce("list changed")
        .mockReturnValueOnce(never()),
    act: () => moveAfterNext("A"),
  },
  {
    name: "更新チェックの切り替え",
    arm: () =>
      vi
        .mocked(api.setWatchFolderCheckEnabled)
        .mockRejectedValueOnce("toggle failed")
        .mockReturnValueOnce(never()),
    act: (user: UserEvent) => user.click(checkbox("A")),
  },
])("次の$nameを始めると、前のエラー表示を消す", async ({ arm, act: start }) => {
  arm();
  const { user } = await renderOpen();

  await start(user);
  await waitFor(() => expect(orderCheckError()).not.toBeNull());

  await start(user);

  expect(orderCheckError()).toBeNull();
});

// ---- 追加 ----

test("追加すると、返ってきた一覧で置き換え、onChanged を呼び、チェック状態を取得し直す", async () => {
  const { user, onChanged } = await renderOpen();
  nextLayout("A", "B", "C", "D");
  vi.mocked(api.listWatchCheckDisabledFolders).mockResolvedValue(["D"]);
  const fetchesBefore = vi.mocked(api.listWatchCheckDisabledFolders).mock.calls.length;

  await user.click(addButton());

  await waitFor(() => expect(paths()).toEqual(["A", "B", "C", "D"]));
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(api.listWatchCheckDisabledFolders).toHaveBeenCalledTimes(fetchesBefore + 1);
  await waitFor(() => expect(checkbox("D").checked).toBe(false));
});

test("追加のあとのチェック状態の取得し直しが失敗しても、一覧と onChanged は反映する", async () => {
  const { user, onChanged } = await renderOpen();
  nextLayout("A", "B", "C", "D");
  vi.mocked(api.listWatchCheckDisabledFolders).mockRejectedValue(new Error("boom"));

  await user.click(addButton());

  await waitFor(() => expect(paths()).toEqual(["A", "B", "C", "D"]));
  expect(onChanged).toHaveBeenCalledTimes(1);
});

test("追加が失敗したら、一覧は変えず、onChanged も呼ばない", async () => {
  vi.mocked(api.pickWatchFolders).mockRejectedValue(new Error("cancelled"));
  const { user, onChanged } = await renderOpen();

  await user.click(addButton());
  await act(async () => {});

  expect(paths()).toEqual(["A", "B", "C"]);
  expect(onChanged).not.toHaveBeenCalled();
});

// ---- 再スキャン ----

test.each([
  {
    state: "フォルダが無い",
    arm: () => nextLayout(),
    expectRows: 0,
    enabled: false,
    note: "フォルダが登録されていないため、再スキャンできません。",
  },
  {
    state: "すべてのチェックが外れている",
    arm: () => vi.mocked(api.listWatchCheckDisabledFolders).mockResolvedValue(["A", "B", "C"]),
    expectRows: 3,
    enabled: false,
    note: "すべてのフォルダで「更新チェック」が外れているため、再スキャンできません。",
  },
  {
    state: "チェックが入っているフォルダがある",
    arm: () => vi.mocked(api.listWatchCheckDisabledFolders).mockResolvedValue(["A"]),
    expectRows: 3,
    enabled: true,
    note: "「更新チェック」が入っているフォルダを、あらためて全件確認します。チェックを外したフォルダは対象外です。",
  },
])(
  "$state とき、再スキャンの押せる状態は $enabled で、理由か対象の説明を出す",
  async ({ arm, expectRows, enabled, note }) => {
    arm();
    await renderOpen({ expectRows });

    if (enabled) {
      expect(scanButton()).toBeEnabled();
    } else {
      expect(scanButton()).toBeDisabled();
    }
    expect(scanButton()).toHaveTextContent("再スキャン");
    expect(screen.getByTestId("folder-dialog-scan-note")).toHaveTextContent(note);
  },
);

test("スキャン中は押せず、終わったら要約を出して onChanged を呼ぶ", async () => {
  const scan = deferred<ScanSummary>();
  vi.mocked(api.startScan).mockReturnValue(scan.promise);
  const { user, onChanged } = await renderOpen();

  await user.click(scanButton());

  expect(scanButton()).toBeDisabled();
  expect(scanButton()).toHaveTextContent("スキャン中...");
  expect(onChanged).not.toHaveBeenCalled();

  await act(async () => {
    scan.resolve(SUMMARY);
  });

  expect(scanButton()).toBeEnabled();
  expect(scanButton()).toHaveTextContent("再スキャン");
  expect(screen.getByText(SUMMARY_TEXT)).toHaveClass("scan-summary");
  expect(onChanged).toHaveBeenCalledTimes(1);
});

test("次のスキャンを始めると、前の要約を消す", async () => {
  vi.mocked(api.startScan).mockResolvedValueOnce(SUMMARY).mockReturnValueOnce(never());
  const { user } = await renderOpen();

  await user.click(scanButton());
  await waitFor(() => expect(screen.getByText(SUMMARY_TEXT)).toBeInTheDocument());

  await user.click(scanButton());

  expect(screen.queryByText(SUMMARY_TEXT)).toBeNull();
});

test("スキャンが失敗したら、また押せるようになり、onChanged は呼ばない", async () => {
  vi.mocked(api.startScan).mockRejectedValue(new Error("scan failed"));
  const { user, onChanged } = await renderOpen();

  await user.click(scanButton());

  await waitFor(() => expect(scanButton()).toBeEnabled());
  expect(screen.queryByText(SUMMARY_TEXT)).toBeNull();
  expect(onChanged).not.toHaveBeenCalled();
});

// ---- パスの変更 ----

test("編集を始めると、入力欄に今のパスが入り、ほかの行は通常の表示のまま", async () => {
  const { user } = await renderOpen();

  await user.click(inRow("B", "folder-row-edit-btn"));

  const input = screen.getByTestId("folder-row-path-input") as HTMLInputElement;
  expect(input.value).toBe("B");
  expect(within(row("A")).queryByTestId("folder-row-path-input")).toBeNull();
  expect(screen.getAllByTestId("folder-row-path-input")).toHaveLength(1);
});

test("キャンセルすると、編集をやめて元の表示に戻る", async () => {
  const { user } = await renderOpen();

  await user.click(inRow("B", "folder-row-edit-btn"));
  await user.click(screen.getByTestId("folder-row-cancel-btn"));

  expect(screen.queryByTestId("folder-row-path-input")).toBeNull();
  expect(paths()).toEqual(["A", "B", "C"]);
  expect(api.renameWatchFolder).not.toHaveBeenCalled();
});

test("空のパスは「パスを入力してください」で止める", async () => {
  const { user, onChanged } = await renderOpen();

  await user.click(inRow("B", "folder-row-edit-btn"));
  await user.clear(screen.getByTestId("folder-row-path-input"));
  await user.type(screen.getByTestId("folder-row-path-input"), "   ");
  await user.click(screen.getByTestId("folder-row-save-btn"));

  expect(screen.getByTestId("folder-row-edit-error")).toHaveTextContent("パスを入力してください");
  expect(api.renameWatchFolder).not.toHaveBeenCalled();
  expect(onChanged).not.toHaveBeenCalled();
});

test("変更に成功したら、件数を出し、一覧を置き換え、onChanged を呼び、チェック状態を取得し直す", async () => {
  vi.mocked(api.renameWatchFolder).mockResolvedValue({
    folders: ["A", "B2", "C"],
    renamed_count: 3,
    collision_skipped_count: 0,
  });
  const { user, onChanged } = await renderOpen();
  nextLayout("A", "B2", "C");
  const fetchesBefore = vi.mocked(api.listWatchCheckDisabledFolders).mock.calls.length;

  await user.click(inRow("B", "folder-row-edit-btn"));
  await user.clear(screen.getByTestId("folder-row-path-input"));
  await user.type(screen.getByTestId("folder-row-path-input"), "  B2  ");
  await user.click(screen.getByTestId("folder-row-save-btn"));

  expect(api.renameWatchFolder).toHaveBeenCalledWith("B", "B2");
  await waitFor(() => expect(renameSummary()).toHaveTextContent(/^3件のパスを更新しました$/));
  expect(paths()).toEqual(["A", "B2", "C"]);
  expect(screen.queryByTestId("folder-row-path-input")).toBeNull();
  expect(onChanged).toHaveBeenCalledTimes(1);
  await waitFor(() =>
    expect(api.listWatchCheckDisabledFolders).toHaveBeenCalledTimes(fetchesBefore + 1),
  );
});

test("衝突があれば、その件数も出す", async () => {
  vi.mocked(api.renameWatchFolder).mockResolvedValue({
    folders: ["A", "B2", "C"],
    renamed_count: 3,
    collision_skipped_count: 2,
  });
  const { user } = await renderOpen();
  nextLayout("A", "B2", "C");

  await user.click(inRow("B", "folder-row-edit-btn"));
  await user.clear(screen.getByTestId("folder-row-path-input"));
  await user.type(screen.getByTestId("folder-row-path-input"), "B2");
  await user.click(screen.getByTestId("folder-row-save-btn"));

  await waitFor(() =>
    expect(renameSummary()).toHaveTextContent(
      "3件のパスを更新しました（2件は既存の登録と衝突したためスキップされました）",
    ),
  );
});

test("変更のあとのチェック状態の取得し直しが失敗しても、件数と onChanged は反映する", async () => {
  vi.mocked(api.renameWatchFolder).mockResolvedValue({
    folders: ["A", "B2", "C"],
    renamed_count: 1,
    collision_skipped_count: 0,
  });
  const { user, onChanged } = await renderOpen();
  nextLayout("A", "B2", "C");
  vi.mocked(api.listWatchCheckDisabledFolders).mockRejectedValue(new Error("boom"));

  await user.click(inRow("B", "folder-row-edit-btn"));
  await user.clear(screen.getByTestId("folder-row-path-input"));
  await user.type(screen.getByTestId("folder-row-path-input"), "B2");
  await user.click(screen.getByTestId("folder-row-save-btn"));

  await waitFor(() => expect(renameSummary()).toHaveTextContent("1件のパスを更新しました"));
  expect(paths()).toEqual(["A", "B2", "C"]);
  expect(onChanged).toHaveBeenCalledTimes(1);
});

test("変更が失敗したら、行の中にエラーを出し、編集を続ける", async () => {
  vi.mocked(api.renameWatchFolder).mockRejectedValue("duplicate path");
  const { user, onChanged } = await renderOpen();

  await user.click(inRow("B", "folder-row-edit-btn"));
  await user.clear(screen.getByTestId("folder-row-path-input"));
  await user.type(screen.getByTestId("folder-row-path-input"), "A");
  await user.click(screen.getByTestId("folder-row-save-btn"));

  // 編集中の行はパスの表示を持たないので、位置で取る。
  const error = await within(rows()[1]).findByTestId("folder-row-edit-error");
  expect(error).toHaveTextContent("duplicate path");
  expect(screen.getByTestId("folder-row-path-input")).toBeEnabled();
  expect(screen.getByTestId("folder-row-save-btn")).toBeEnabled();
  expect(renameSummary()).toBeNull();
  expect(onChanged).not.toHaveBeenCalled();
});

test("保存中は、入力とボタンを押せない", async () => {
  const save = deferred<RenameWatchFolderResult>();
  vi.mocked(api.renameWatchFolder).mockReturnValue(save.promise);
  const { user } = await renderOpen();

  await user.click(inRow("B", "folder-row-edit-btn"));
  await user.clear(screen.getByTestId("folder-row-path-input"));
  await user.type(screen.getByTestId("folder-row-path-input"), "B2");
  await user.click(screen.getByTestId("folder-row-save-btn"));

  expect(screen.getByTestId("folder-row-path-input")).toBeDisabled();
  expect(screen.getByTestId("folder-row-save-btn")).toBeDisabled();
  expect(screen.getByTestId("folder-row-save-btn")).toHaveTextContent("保存中...");
  expect(screen.getByTestId("folder-row-cancel-btn")).toBeDisabled();

  nextLayout("A", "B2", "C");
  await act(async () => {
    save.resolve({ folders: ["A", "B2", "C"], renamed_count: 1, collision_skipped_count: 0 });
  });

  expect(screen.queryByTestId("folder-row-path-input")).toBeNull();
  expect(paths()).toEqual(["A", "B2", "C"]);
});

test("編集を始めると、前回の変更結果の表示を消す", async () => {
  vi.mocked(api.renameWatchFolder).mockResolvedValue({
    folders: ["A", "B2", "C"],
    renamed_count: 1,
    collision_skipped_count: 0,
  });
  const { user } = await renderOpen();

  await user.click(inRow("B", "folder-row-edit-btn"));
  await user.clear(screen.getByTestId("folder-row-path-input"));
  await user.type(screen.getByTestId("folder-row-path-input"), "B2");
  await user.click(screen.getByTestId("folder-row-save-btn"));
  await waitFor(() => expect(renameSummary()).not.toBeNull());

  await user.click(inRow("A", "folder-row-edit-btn"));

  expect(renameSummary()).toBeNull();
});

test("別の行で編集を始めると、前の行のエラーを消す", async () => {
  const { user } = await renderOpen();

  await user.click(inRow("B", "folder-row-edit-btn"));
  await user.clear(screen.getByTestId("folder-row-path-input"));
  await user.click(screen.getByTestId("folder-row-save-btn"));
  expect(screen.getByTestId("folder-row-edit-error")).toHaveTextContent("パスを入力してください");

  await user.click(inRow("A", "folder-row-edit-btn"));

  expect(screen.queryByTestId("folder-row-edit-error")).toBeNull();
  const inputs = screen.getAllByTestId("folder-row-path-input") as HTMLInputElement[];
  expect(inputs).toHaveLength(1);
  expect(inputs[0].value).toBe("A");
});

test("編集のエラーを出したまま閉じて開き直すと、編集をやめた通常の表示に戻り、エラーは消えている", async () => {
  const { user, setOpen } = await renderOpen();

  await user.click(inRow("B", "folder-row-edit-btn"));
  await user.clear(screen.getByTestId("folder-row-path-input"));
  await user.click(screen.getByTestId("folder-row-save-btn"));
  expect(screen.getByTestId("folder-row-edit-error")).toHaveTextContent("パスを入力してください");

  setOpen(false);
  setOpen(true);
  await waitFor(() => expect(rows()).toHaveLength(3));
  await act(async () => {});

  expect(screen.queryByTestId("folder-row-edit-error")).toBeNull();
  expect(screen.queryByTestId("folder-row-path-input")).toBeNull();
  expect(paths()).toEqual(["A", "B", "C"]);
  expect(within(row("B")).getByTestId("folder-row-edit-btn")).toBeInTheDocument();
  expect(api.renameWatchFolder).not.toHaveBeenCalled();

  // 同じ行で編集を始め直しても、前のエラーや入力値は出てこない。
  await user.click(inRow("B", "folder-row-edit-btn"));
  expect(screen.queryByTestId("folder-row-edit-error")).toBeNull();
  expect((screen.getByTestId("folder-row-path-input") as HTMLInputElement).value).toBe("B");
});

test("保存中に閉じて開き直すと、その行は保存中のまま見え、終わったら件数を出して一覧を置き換える", async () => {
  const save = deferred<RenameWatchFolderResult>();
  vi.mocked(api.renameWatchFolder).mockReturnValue(save.promise);
  const { user, setOpen, onChanged } = await renderOpen();
  const fetchesBefore = vi.mocked(api.listWatchCheckDisabledFolders).mock.calls.length;

  await user.click(inRow("B", "folder-row-edit-btn"));
  await user.clear(screen.getByTestId("folder-row-path-input"));
  await user.type(screen.getByTestId("folder-row-path-input"), "B2");
  await user.click(screen.getByTestId("folder-row-save-btn"));
  expect(screen.getByTestId("folder-row-save-btn")).toHaveTextContent("保存中...");

  setOpen(false);
  setOpen(true);
  await waitFor(() => expect(rows()).toHaveLength(3));
  await act(async () => {});

  // 編集中の行はパスの表示を持たないので、位置で取る。
  const savingRow = rows()[1];
  expect(within(savingRow).getByTestId("folder-row-path-input")).toBeDisabled();
  expect(within(savingRow).getByTestId("folder-row-save-btn")).toBeDisabled();
  expect(within(savingRow).getByTestId("folder-row-save-btn")).toHaveTextContent("保存中...");
  expect(within(savingRow).queryByTestId("folder-row-edit-btn")).toBeNull();

  nextLayout("A", "B2", "C");
  await act(async () => {
    save.resolve({ folders: ["A", "B2", "C"], renamed_count: 2, collision_skipped_count: 0 });
  });

  await waitFor(() => expect(renameSummary()).toHaveTextContent(/^2件のパスを更新しました$/));
  expect(paths()).toEqual(["A", "B2", "C"]);
  expect(screen.queryByTestId("folder-row-path-input")).toBeNull();
  expect(screen.queryByTestId("folder-row-edit-error")).toBeNull();
  expect(api.renameWatchFolder).toHaveBeenCalledWith("B", "B2");
  expect(onChanged).toHaveBeenCalledTimes(1);
  // 開き直したときの取得と、保存のあとの取得し直しの2回。
  await waitFor(() =>
    expect(api.listWatchCheckDisabledFolders).toHaveBeenCalledTimes(fetchesBefore + 2),
  );
});

test("保存中に閉じて開き直したあと、保存が失敗すると、その行にエラーを出して編集を続ける", async () => {
  const save = deferred<RenameWatchFolderResult>();
  vi.mocked(api.renameWatchFolder).mockReturnValue(save.promise);
  const { user, setOpen, onChanged } = await renderOpen();

  await user.click(inRow("B", "folder-row-edit-btn"));
  await user.clear(screen.getByTestId("folder-row-path-input"));
  await user.type(screen.getByTestId("folder-row-path-input"), "A");
  await user.click(screen.getByTestId("folder-row-save-btn"));

  setOpen(false);
  setOpen(true);
  await waitFor(() => expect(rows()).toHaveLength(3));
  await act(async () => {});

  await act(async () => {
    save.reject("duplicate path");
  });

  const error = await within(rows()[1]).findByTestId("folder-row-edit-error");
  expect(error).toHaveTextContent("duplicate path");
  const input = screen.getByTestId("folder-row-path-input") as HTMLInputElement;
  expect(input).toBeEnabled();
  expect(input.value).toBe("A");
  expect(screen.getByTestId("folder-row-save-btn")).toBeEnabled();
  expect(renameSummary()).toBeNull();
  expect(onChanged).not.toHaveBeenCalled();
});

// ---- 登録解除 ----

test("登録解除は、件数を取得してから確認を出す", async () => {
  const count = deferred<number>();
  vi.mocked(api.countVideosUnderFolder).mockReturnValue(count.promise);
  const { user } = await renderOpen();

  await user.click(inRow("B", "folder-row-delete-btn"));

  expect(api.countVideosUnderFolder).toHaveBeenCalledWith("B");
  expect(confirmDialog()).toBeNull();

  await act(async () => {
    count.resolve(42);
  });

  const confirm = confirmDialog()!;
  expect(confirm).toBeInTheDocument();
  expect(within(confirm).getByRole("heading")).toHaveTextContent("フォルダの登録を解除");
  expect(screen.getByTestId("confirm-dialog-confirm-btn")).toHaveTextContent("登録を解除する");
  expect(screen.getByTestId("confirm-dialog-confirm-btn")).toHaveClass(
    "confirm-dialog-confirm--danger",
  );
  expect(within(confirm).getByText("42").tagName).toBe("STRONG");
  expect(confirm.querySelector(".folder-delete-confirm-path")).toHaveTextContent(/^B$/);
  expect(api.removeWatchFolder).not.toHaveBeenCalled();
});

test("件数の取得が失敗したら、確認を出さない", async () => {
  vi.mocked(api.countVideosUnderFolder).mockRejectedValue(new Error("boom"));
  const { user } = await renderOpen();

  await user.click(inRow("B", "folder-row-delete-btn"));
  await act(async () => {});

  expect(confirmDialog()).toBeNull();
});

test("確認でキャンセルすると、解除せずに閉じる", async () => {
  vi.mocked(api.countVideosUnderFolder).mockResolvedValue(1);
  const { user, onChanged, onClose } = await renderOpen();

  await user.click(inRow("B", "folder-row-delete-btn"));
  await screen.findByTestId("confirm-dialog");
  await user.click(screen.getByTestId("confirm-dialog-cancel-btn"));

  expect(confirmDialog()).toBeNull();
  expect(api.removeWatchFolder).not.toHaveBeenCalled();
  expect(paths()).toEqual(["A", "B", "C"]);
  expect(onChanged).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

test("解除中は、ボタンを押せない。終わったら一覧を置き換えて onChanged を呼ぶ", async () => {
  vi.mocked(api.countVideosUnderFolder).mockResolvedValue(1);
  const removal = deferred<string[]>();
  vi.mocked(api.removeWatchFolder).mockReturnValue(removal.promise);
  const { user, onChanged } = await renderOpen();
  vi.mocked(api.listWatchCheckDisabledFolders).mockResolvedValue(["C"]);
  const fetchesBefore = vi.mocked(api.listWatchCheckDisabledFolders).mock.calls.length;

  await user.click(inRow("B", "folder-row-delete-btn"));
  await screen.findByTestId("confirm-dialog");
  await user.click(screen.getByTestId("confirm-dialog-confirm-btn"));

  expect(api.removeWatchFolder).toHaveBeenCalledWith("B");
  expect(screen.getByTestId("confirm-dialog-confirm-btn")).toBeDisabled();
  expect(screen.getByTestId("confirm-dialog-confirm-btn")).toHaveTextContent("処理中...");
  expect(screen.getByTestId("confirm-dialog-cancel-btn")).toBeDisabled();

  expect(confirmDialog()).toBeInTheDocument();
  expect(onChanged).not.toHaveBeenCalled();

  nextLayout("A", "C");
  await act(async () => {
    removal.resolve(["A", "C"]);
  });

  expect(confirmDialog()).toBeNull();
  expect(paths()).toEqual(["A", "C"]);
  expect(onChanged).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(checkbox("C").checked).toBe(false));
  expect(api.listWatchCheckDisabledFolders).toHaveBeenCalledTimes(fetchesBefore + 1);
});

test("解除のあとのチェック状態の取得し直しが失敗しても、一覧と onChanged は反映する", async () => {
  vi.mocked(api.countVideosUnderFolder).mockResolvedValue(1);
  vi.mocked(api.removeWatchFolder).mockResolvedValue(["A", "C"]);
  const { user, onChanged } = await renderOpen();
  vi.mocked(api.listWatchCheckDisabledFolders).mockRejectedValue(new Error("boom"));
  nextLayout("A", "C");

  await user.click(inRow("B", "folder-row-delete-btn"));
  await screen.findByTestId("confirm-dialog");
  await user.click(screen.getByTestId("confirm-dialog-confirm-btn"));

  await waitFor(() => expect(paths()).toEqual(["A", "C"]));
  expect(confirmDialog()).toBeNull();
  expect(onChanged).toHaveBeenCalledTimes(1);
});

test("解除が失敗したら、確認を開いたまま押せる状態に戻し、onChanged は呼ばない", async () => {
  vi.mocked(api.countVideosUnderFolder).mockResolvedValue(1);
  vi.mocked(api.removeWatchFolder).mockRejectedValue(new Error("remove failed"));
  const { user, onChanged } = await renderOpen();

  await user.click(inRow("B", "folder-row-delete-btn"));
  await screen.findByTestId("confirm-dialog");
  await user.click(screen.getByTestId("confirm-dialog-confirm-btn"));

  await waitFor(() => expect(screen.getByTestId("confirm-dialog-confirm-btn")).toBeEnabled());
  expect(confirmDialog()).toBeInTheDocument();
  expect(paths()).toEqual(["A", "B", "C"]);
  expect(onChanged).not.toHaveBeenCalled();
});

// ---- グループの開閉 ----

const groupToggle = () => screen.getByTestId("tag-bar-edit-group-toggle");
const groupCount = () => screen.getByTestId("tag-bar-edit-group-count");

test("見出しのクリックで開閉し、件数を出して、開閉を保存する", async () => {
  const { user } = await renderGrouped([group(1, "g", ["A", "B"]), ...flat("C")], 3);
  expect(groupCount()).toHaveTextContent("2");
  expect(groupToggle()).toHaveAttribute("aria-expanded", "true");

  await user.click(groupRows()[0]);

  expect(paths()).toEqual(["C"]);
  expect(groupCount()).toHaveTextContent("2");
  expect(groupToggle()).toHaveAttribute("aria-expanded", "false");
  expect(api.setCollapsedFolderDialogGroups).toHaveBeenLastCalledWith([1]);

  await user.click(groupRows()[0]);

  expect(paths()).toEqual(["A", "B", "C"]);
  expect(api.setCollapsedFolderDialogGroups).toHaveBeenLastCalledWith([]);
});

test("開閉ボタンはキーボードで押せる", async () => {
  const { user } = await renderGrouped([group(1, "g", ["A"])], 1);

  groupToggle().focus();
  await user.keyboard("{Enter}");
  expect(paths()).toEqual([]);
  await user.keyboard(" ");
  expect(paths()).toEqual(["A"]);
});

test("保存してある開閉の状態で開く", async () => {
  vi.mocked(api.getCollapsedFolderDialogGroups).mockResolvedValue([1]);
  await renderGrouped([group(1, "g", ["A"]), ...flat("B")], 1);

  expect(paths()).toEqual(["B"]);
});

test("閉じたグループの下半分へ落とすと、グループの末尾に入る", async () => {
  vi.mocked(api.getCollapsedFolderDialogGroups).mockResolvedValue([1]);
  vi.mocked(api.moveFolderLayoutItemTo).mockResolvedValue([group(1, "g", ["A", "B"])]);
  await renderGrouped([group(1, "g", ["A"]), ...flat("B")], 1);

  // 行は 0:[g] 1:B。
  await dragTo(row("B"), upperHalf(1), lowerHalf(0));

  expect(api.moveFolderLayoutItemTo).toHaveBeenCalledWith(
    [{ kind: "folder", path: "B" }],
    1,
    null,
  );
  await waitFor(() => expect(groupCount()).toHaveTextContent("2"));
  expect(paths()).toEqual([]);
});

test("パスの編集中の行があるグループは、閉じられない", async () => {
  const { user } = await renderGrouped([group(1, "g", ["A"])], 1);

  await user.click(inRow("A", "folder-row-edit-btn"));
  expect(groupToggle()).toBeDisabled();
  await user.click(groupRows()[0]);

  expect(screen.getByTestId("folder-row-path-input")).toBeInTheDocument();
  expect(api.setCollapsedFolderDialogGroups).not.toHaveBeenCalled();
});
