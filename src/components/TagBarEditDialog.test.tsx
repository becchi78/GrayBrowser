// TagBarEditDialog の、グループ混在の描画・↑/↓(即保存)・グループの作成/改名/削除・
// タグの削除を確かめるテスト。閉じ方の共通規則(背景・Escape・処理中)は dialogs.test.tsx が受け持つ。
import { beforeEach, expect, test, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import * as api from "../api";
import {
  dragTo,
  lowerHalf,
  moveTo,
  press,
  release,
  stubDragLayout,
  tap,
  upperHalf,
} from "../testing/dragList";
import { never } from "../testing/async";
import { renderWithProviders } from "../testing/render";
import type { TagLayoutItemDto } from "../types";
import { TagBarEditDialog } from "./TagBarEditDialog";

vi.mock("../api", () => ({
  getCollapsedTagDialogGroups: vi.fn(),
  setCollapsedTagDialogGroups: vi.fn(),
  getTagLayout: vi.fn(),
  moveTagLayoutItemTo: vi.fn(),
  createTagGroup: vi.fn(),
  renameTag: vi.fn(),
  renameTagGroup: vi.fn(),
  deleteTagGroup: vi.fn(),
  deleteTag: vi.fn(),
}));

const tag = (id: number, name: string, video_count = 0): TagLayoutItemDto => ({
  kind: "tag",
  id,
  name,
  video_count,
});
const group = (id: number, name: string, tags: [number, string][] = []): TagLayoutItemDto => ({
  kind: "group",
  id,
  name,
  tags: tags.map(([tid, tname]) => ({ id: tid, name: tname, video_count: 0 })),
});

// 猫 / グループ(鳥, 魚) / 犬
const LAYOUT: TagLayoutItemDto[] = [
  tag(1, "猫", 2),
  group(10, "動物", [
    [3, "鳥"],
    [4, "魚"],
  ]),
  tag(2, "犬", 1),
];

/** 描画順どおりの行(タグは名前、グループは「[名前]」)。 */
function rows(): string[] {
  return screen.getAllByRole("listitem").map((li) => {
    const name = li.querySelector(".tag-bar-edit-row-name")?.textContent ?? "";
    return li.dataset.testid === "tag-bar-edit-group-row" ? `[${name}]` : name;
  });
}

async function renderDialog(
  overrides: { onChanged?: () => void; onTagDeleted?: (id: number) => void } = {},
) {
  const onClose = vi.fn();
  const onChanged = overrides.onChanged ?? vi.fn();
  const onTagDeleted = overrides.onTagDeleted ?? vi.fn();
  const view = renderWithProviders(
    <TagBarEditDialog
      open={true}
      onClose={onClose}
      onChanged={onChanged}
      onTagDeleted={onTagDeleted}
    />,
  );
  await screen.findByTestId("tag-bar-edit-list");
  return { ...view, onClose, onChanged, onTagDeleted };
}

/** 行は 0:猫 1:[動物] 2:鳥 3:魚 4:犬。猫を犬の後ろ(末尾)へドラッグする。 */
const moveCatToEnd = () => dragTo(screen.getByText("猫"), upperHalf(0), lowerHalf(4));

beforeEach(() => {
  vi.mocked(api.getCollapsedTagDialogGroups).mockResolvedValue([]);
  vi.mocked(api.setCollapsedTagDialogGroups).mockResolvedValue(undefined);
  stubDragLayout();
  vi.mocked(api.getTagLayout).mockResolvedValue(LAYOUT);
  vi.mocked(api.moveTagLayoutItemTo).mockResolvedValue(LAYOUT);
});

test("トップレベルのタグとグループが並び順どおりに混在し、グループ内の行はインデントのクラスを持つ", async () => {
  await renderDialog();

  expect(rows()).toEqual(["猫", "[動物]", "鳥", "魚", "犬"]);
  const tagRows = screen.getAllByTestId("tag-bar-edit-row");
  expect(tagRows.map((r) => r.classList.contains("tag-bar-edit-row--grouped"))).toEqual([
    false,
    true,
    true,
    false,
  ]);
});

test("タグをドラッグすると保存し、返った並びで表示が変わり onChanged が呼ばれる", async () => {
  const { onChanged } = await renderDialog();
  vi.mocked(api.moveTagLayoutItemTo).mockResolvedValue([
    group(10, "動物", [
      [3, "鳥"],
      [4, "魚"],
    ]),
    tag(2, "犬", 1),
    tag(1, "猫", 2),
  ]);

  await moveCatToEnd();

  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(api.moveTagLayoutItemTo).toHaveBeenCalledWith([{ kind: "tag", id: 1 }], null, null);
  expect(rows()).toEqual(["[動物]", "鳥", "魚", "犬", "猫"]);
});

test("移動に失敗すると、表示は変わらずエラーが出て、onChanged は呼ばれない", async () => {
  vi.mocked(api.moveTagLayoutItemTo).mockRejectedValue("保存に失敗");
  const { onChanged } = await renderDialog();

  await moveCatToEnd();

  expect(await screen.findByTestId("tag-bar-edit-error")).toHaveTextContent("保存に失敗");
  expect(rows()).toEqual(["猫", "[動物]", "鳥", "魚", "犬"]);
  expect(onChanged).not.toHaveBeenCalled();
});

test("↑↓ のボタンは無い", async () => {
  await renderDialog();

  expect(screen.queryByRole("button", { name: /へ移動/ })).toBeNull();
});

test("タグとグループの削除ボタンには、ゴミ箱アイコンが出る", async () => {
  await renderDialog();

  for (const id of ["tag-bar-edit-delete-btn", "tag-bar-edit-group-delete-btn"]) {
    for (const btn of screen.getAllByTestId(id)) {
      expect(btn.querySelector("svg")).not.toBeNull();
      expect(btn).not.toHaveTextContent("✕");
    }
  }
});

test("保存中は、編集・削除・追加・閉じるのボタンが押せない", async () => {
  vi.mocked(api.moveTagLayoutItemTo).mockReturnValue(never());
  await renderDialog();

  await moveCatToEnd();

  await waitFor(() => expect(screen.getByTestId("tag-bar-edit-close-btn")).toBeDisabled());
  expect(screen.getByTestId("tag-bar-edit-add-group-btn")).toBeDisabled();
  for (const id of [
    "tag-bar-edit-delete-btn",
    "tag-bar-edit-tag-edit-btn",
    "tag-bar-edit-group-edit-btn",
    "tag-bar-edit-group-delete-btn",
  ]) {
    for (const btn of screen.getAllByTestId(id)) expect(btn).toBeDisabled();
  }
});

test("「閉じる」で onClose が呼ばれる", async () => {
  const { user, onClose } = await renderDialog();

  await user.click(screen.getByTestId("tag-bar-edit-close-btn"));

  expect(onClose).toHaveBeenCalledTimes(1);
});

test("グループの作成: 入力して「作成」すると、先頭に空のグループが出て、入力行が閉じ onChanged が呼ばれる", async () => {
  vi.mocked(api.createTagGroup).mockResolvedValue([group(11, "新"), ...LAYOUT]);
  const { user, onChanged } = await renderDialog();

  expect(screen.queryByTestId("tag-bar-edit-create")).toBeNull();
  await user.click(screen.getByTestId("tag-bar-edit-add-group-btn"));
  await user.type(screen.getByTestId("tag-bar-edit-create-input"), "新");
  await user.click(screen.getByTestId("tag-bar-edit-create-btn"));

  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(api.createTagGroup).toHaveBeenCalledWith("新");
  expect(rows()).toEqual(["[新]", "猫", "[動物]", "鳥", "魚", "犬"]);
  expect(screen.queryByTestId("tag-bar-edit-create")).toBeNull();
});

test("グループの作成に失敗すると、入力行は開いたまま、その場にエラーが出る", async () => {
  vi.mocked(api.createTagGroup).mockRejectedValue("同じ名前のグループがあります。");
  const { user, onChanged } = await renderDialog();

  await user.click(screen.getByTestId("tag-bar-edit-add-group-btn"));
  await user.type(screen.getByTestId("tag-bar-edit-create-input"), "動物");
  await user.click(screen.getByTestId("tag-bar-edit-create-btn"));

  expect(await screen.findByTestId("tag-bar-edit-create-error")).toHaveTextContent(
    "同じ名前のグループがあります。",
  );
  expect(screen.getByTestId("tag-bar-edit-create-input")).toHaveValue("動物");
  expect(onChanged).not.toHaveBeenCalled();
  expect(rows()).toEqual(["猫", "[動物]", "鳥", "魚", "犬"]);
});

test("作成のキャンセルで入力行が閉じ、何も呼ばれない", async () => {
  const { user } = await renderDialog();

  await user.click(screen.getByTestId("tag-bar-edit-add-group-btn"));
  await user.click(screen.getByTestId("tag-bar-edit-create-cancel-btn"));

  expect(screen.queryByTestId("tag-bar-edit-create")).toBeNull();
  expect(api.createTagGroup).not.toHaveBeenCalled();
});

test("グループの改名: ✎ で行内編集になり、保存で renameTagGroup が呼ばれ、新しい名前が出る", async () => {
  vi.mocked(api.renameTagGroup).mockResolvedValue([
    tag(1, "猫", 2),
    group(10, "生き物", [
      [3, "鳥"],
      [4, "魚"],
    ]),
    tag(2, "犬", 1),
  ]);
  const { user, onChanged } = await renderDialog();

  await user.click(screen.getByTestId("tag-bar-edit-group-edit-btn"));
  const input = screen.getByTestId("tag-bar-edit-group-name-input");
  expect(input).toHaveValue("動物");
  await user.clear(input);
  await user.type(input, "生き物");
  await user.click(screen.getByTestId("tag-bar-edit-group-save-btn"));

  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(api.renameTagGroup).toHaveBeenCalledWith(10, "生き物");
  expect(screen.queryByTestId("tag-bar-edit-group-name-input")).toBeNull();
  expect(rows()).toEqual(["猫", "[生き物]", "鳥", "魚", "犬"]);
});

test("改名に失敗すると、行内にエラーが出て、編集は開いたまま・保存済みの名前は変わらない", async () => {
  vi.mocked(api.renameTagGroup).mockRejectedValue("グループ名を入力してください。");
  const { user, onChanged } = await renderDialog();

  await user.click(screen.getByTestId("tag-bar-edit-group-edit-btn"));
  await user.clear(screen.getByTestId("tag-bar-edit-group-name-input"));
  await user.click(screen.getByTestId("tag-bar-edit-group-save-btn"));

  expect(await screen.findByTestId("tag-bar-edit-group-edit-error")).toHaveTextContent(
    "グループ名を入力してください。",
  );
  expect(screen.getByTestId("tag-bar-edit-group-name-input")).toBeInTheDocument();
  expect(onChanged).not.toHaveBeenCalled();

  await user.click(screen.getByTestId("tag-bar-edit-group-cancel-btn"));
  expect(rows()).toEqual(["猫", "[動物]", "鳥", "魚", "犬"]);
});

test("タグの改名: ✎ で行内編集になり、保存で renameTag が呼ばれ、新しい名前が出て onChanged が呼ばれる", async () => {
  vi.mocked(api.renameTag).mockResolvedValue([
    tag(1, "猫", 2),
    group(10, "動物", [
      [3, "小鳥"],
      [4, "魚"],
    ]),
    tag(2, "犬", 1),
  ]);
  const { user, onChanged } = await renderDialog();

  // タグ行は 猫, 鳥, 魚, 犬 の順。2番目はグループ内の「鳥」
  await user.click(screen.getAllByTestId("tag-bar-edit-tag-edit-btn")[1]);
  const input = screen.getByTestId("tag-bar-edit-tag-name-input");
  expect(input).toHaveValue("鳥");
  await user.clear(input);
  await user.type(input, "小鳥");
  await user.click(screen.getByTestId("tag-bar-edit-tag-save-btn"));

  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(api.renameTag).toHaveBeenCalledWith(3, "小鳥");
  expect(screen.queryByTestId("tag-bar-edit-tag-name-input")).toBeNull();
  expect(rows()).toEqual(["猫", "[動物]", "小鳥", "魚", "犬"]);
});

test("✎ ボタンは、名前とゴミ箱の間にあり、「タグ名を編集」の名前を持つ", async () => {
  await renderDialog();

  const row = screen.getAllByTestId("tag-bar-edit-row")[0];
  const buttons = within(row).getAllByRole("button");
  expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
    "タグ名を編集",
    "タグを削除",
  ]);
});

test("タグの改名に失敗すると、行内にエラーが出て、編集は開いたまま・onChanged は呼ばれない", async () => {
  vi.mocked(api.renameTag).mockRejectedValue("同じ名前のタグが既にあります: 犬");
  const { user, onChanged } = await renderDialog();

  await user.click(screen.getAllByTestId("tag-bar-edit-tag-edit-btn")[0]);
  const input = screen.getByTestId("tag-bar-edit-tag-name-input");
  await user.clear(input);
  await user.type(input, "犬");
  await user.click(screen.getByTestId("tag-bar-edit-tag-save-btn"));

  expect(await screen.findByTestId("tag-bar-edit-tag-edit-error")).toHaveTextContent(
    "同じ名前のタグが既にあります: 犬",
  );
  expect(screen.getByTestId("tag-bar-edit-tag-name-input")).toHaveValue("犬");
  expect(onChanged).not.toHaveBeenCalled();

  await user.click(screen.getByTestId("tag-bar-edit-tag-cancel-btn"));
  expect(screen.queryByTestId("tag-bar-edit-tag-name-input")).toBeNull();
  expect(rows()).toEqual(["猫", "[動物]", "鳥", "魚", "犬"]);
});

test("タグの改名のキャンセルで編集が閉じ、renameTag は呼ばれない", async () => {
  const { user } = await renderDialog();

  await user.click(screen.getAllByTestId("tag-bar-edit-tag-edit-btn")[0]);
  await user.click(screen.getByTestId("tag-bar-edit-tag-cancel-btn"));

  expect(screen.queryByTestId("tag-bar-edit-tag-name-input")).toBeNull();
  expect(api.renameTag).not.toHaveBeenCalled();
});

test("編集は同時に1行だけ: タグ→別のタグ→グループ→作成の順に開くと、前の編集は閉じる", async () => {
  const { user } = await renderDialog();

  await user.click(screen.getAllByTestId("tag-bar-edit-tag-edit-btn")[0]);
  expect(screen.getAllByTestId("tag-bar-edit-tag-name-input")).toHaveLength(1);
  expect(screen.getByTestId("tag-bar-edit-tag-name-input")).toHaveValue("猫");

  // 編集中の行の ✎ は消えるので、残りの行の先頭が「鳥」
  await user.click(screen.getAllByTestId("tag-bar-edit-tag-edit-btn")[0]);
  expect(screen.getAllByTestId("tag-bar-edit-tag-name-input")).toHaveLength(1);
  expect(screen.getByTestId("tag-bar-edit-tag-name-input")).toHaveValue("鳥");

  await user.click(screen.getByTestId("tag-bar-edit-group-edit-btn"));
  expect(screen.queryByTestId("tag-bar-edit-tag-name-input")).toBeNull();
  expect(screen.getByTestId("tag-bar-edit-group-name-input")).toHaveValue("動物");

  await user.click(screen.getAllByTestId("tag-bar-edit-tag-edit-btn")[0]);
  expect(screen.queryByTestId("tag-bar-edit-group-name-input")).toBeNull();
  expect(screen.getAllByTestId("tag-bar-edit-tag-name-input")).toHaveLength(1);

  await user.click(screen.getByTestId("tag-bar-edit-add-group-btn"));
  expect(screen.queryByTestId("tag-bar-edit-tag-name-input")).toBeNull();
  expect(screen.getByTestId("tag-bar-edit-create")).toBeInTheDocument();

  // 作成の入力行が開いている間に ✎ を押すと、作成の入力行が閉じる
  await user.click(screen.getAllByTestId("tag-bar-edit-tag-edit-btn")[0]);
  expect(screen.queryByTestId("tag-bar-edit-create")).toBeNull();
  expect(screen.getAllByTestId("tag-bar-edit-tag-name-input")).toHaveLength(1);
});

test("保存中は、タグの名前の入力・保存・キャンセルが押せず、保存ボタンは「保存中...」になる", async () => {
  vi.mocked(api.renameTag).mockReturnValue(never());
  const { user } = await renderDialog();

  await user.click(screen.getAllByTestId("tag-bar-edit-tag-edit-btn")[0]);
  await user.click(screen.getByTestId("tag-bar-edit-tag-save-btn"));

  await waitFor(() => expect(screen.getByTestId("tag-bar-edit-tag-save-btn")).toBeDisabled());
  expect(screen.getByTestId("tag-bar-edit-tag-save-btn")).toHaveTextContent("保存中...");
  expect(screen.getByTestId("tag-bar-edit-tag-cancel-btn")).toBeDisabled();
  expect(screen.getByTestId("tag-bar-edit-tag-name-input")).toBeDisabled();
});

test("グループの削除: 確認文が出て、確定で deleteTagGroup が呼ばれ、返った並びになり onChanged が呼ばれる", async () => {
  vi.mocked(api.deleteTagGroup).mockResolvedValue([
    tag(1, "猫", 2),
    tag(3, "鳥"),
    tag(4, "魚"),
    tag(2, "犬", 1),
  ]);
  const { user, onChanged } = await renderDialog();

  await user.click(screen.getByTestId("tag-bar-edit-group-delete-btn"));
  const confirm = screen.getByTestId("confirm-dialog");
  expect(within(confirm).getByText("タググループを削除")).toBeInTheDocument();
  expect(
    within(confirm).getByText("グループを削除します。中のタグはグループなしに戻ります。"),
  ).toBeInTheDocument();
  await user.click(screen.getByTestId("confirm-dialog-confirm-btn"));

  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(api.deleteTagGroup).toHaveBeenCalledWith(10);
  expect(rows()).toEqual(["猫", "鳥", "魚", "犬"]);
  expect(screen.queryByTestId("confirm-dialog")).toBeNull();
});

test("グループの削除の確認をキャンセルすると、何も呼ばれない", async () => {
  const { user } = await renderDialog();

  await user.click(screen.getByTestId("tag-bar-edit-group-delete-btn"));
  await user.click(screen.getByTestId("confirm-dialog-cancel-btn"));

  expect(api.deleteTagGroup).not.toHaveBeenCalled();
  expect(rows()).toHaveLength(5);
});

test("タグの削除: 確定で deleteTag・onTagDeleted・onChanged が呼ばれ、並びが取り直される", async () => {
  vi.mocked(api.deleteTag).mockResolvedValue(undefined);
  const { user, onChanged, onTagDeleted } = await renderDialog();
  vi.mocked(api.getTagLayout).mockResolvedValue([
    tag(1, "猫", 2),
    group(10, "動物", [[4, "魚"]]),
    tag(2, "犬", 1),
  ]);

  // 2番目のタグ行は、グループ内の「鳥」
  await user.click(screen.getAllByTestId("tag-bar-edit-delete-btn")[1]);
  expect(screen.getByTestId("tag-delete-target")).toHaveTextContent("鳥");
  await user.click(screen.getByTestId("confirm-dialog-confirm-btn"));

  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(api.deleteTag).toHaveBeenCalledWith(3);
  expect(onTagDeleted).toHaveBeenCalledWith(3);
  expect(api.getTagLayout).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(rows()).toEqual(["猫", "[動物]", "魚", "犬"]));
});

test("閉じて開き直すと、作成・改名の入力状態は残らない", async () => {
  const onClose = vi.fn();
  const props = { onClose, onChanged: vi.fn(), onTagDeleted: vi.fn() };
  const { user, rerender } = renderWithProviders(<TagBarEditDialog open={true} {...props} />);
  await screen.findByTestId("tag-bar-edit-list");

  await user.click(screen.getByTestId("tag-bar-edit-add-group-btn"));
  await user.type(screen.getByTestId("tag-bar-edit-create-input"), "途中");
  await user.click(screen.getByTestId("tag-bar-edit-group-edit-btn"));
  expect(screen.getByTestId("tag-bar-edit-group-name-input")).toBeInTheDocument();

  rerender(<TagBarEditDialog open={false} {...props} />);
  rerender(<TagBarEditDialog open={true} {...props} />);
  await screen.findByTestId("tag-bar-edit-list");

  expect(screen.queryByTestId("tag-bar-edit-create")).toBeNull();
  expect(screen.queryByTestId("tag-bar-edit-group-name-input")).toBeNull();
  await user.click(screen.getByTestId("tag-bar-edit-add-group-btn"));
  expect(screen.getByTestId("tag-bar-edit-create-input")).toHaveValue("");
});

test("開き直したときの取得に失敗すると、前回の一覧は残らずエラーが出る", async () => {
  const props = { onClose: vi.fn(), onChanged: vi.fn(), onTagDeleted: vi.fn() };
  const { rerender } = renderWithProviders(<TagBarEditDialog open={true} {...props} />);
  await screen.findByTestId("tag-bar-edit-list");

  vi.mocked(api.getTagLayout).mockRejectedValue("取得に失敗");
  rerender(<TagBarEditDialog open={false} {...props} />);
  rerender(<TagBarEditDialog open={true} {...props} />);

  expect(await screen.findByTestId("tag-bar-edit-error")).toHaveTextContent("取得に失敗");
  expect(screen.queryByTestId("tag-bar-edit-row")).toBeNull();
});

// ---- グループの開閉 ----

const groupRow = () => screen.getByTestId("tag-bar-edit-group-row");
const groupToggle = () => screen.getByTestId("tag-bar-edit-group-toggle");

test("見出しのクリックで開閉し、件数を出して、開閉を保存する", async () => {
  const { user } = await renderDialog();
  expect(screen.getByTestId("tag-bar-edit-group-count")).toHaveTextContent("2");

  await user.click(groupRow());

  expect(rows()).toEqual(["猫", "[動物]", "犬"]);
  expect(groupToggle()).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByTestId("tag-bar-edit-group-count")).toHaveTextContent("2");
  expect(api.setCollapsedTagDialogGroups).toHaveBeenLastCalledWith([10]);

  await user.click(groupToggle());

  expect(rows()).toHaveLength(5);
  expect(api.setCollapsedTagDialogGroups).toHaveBeenLastCalledWith([]);
});

test("閉じて開き直しても、閉じたまま", async () => {
  const props = { onClose: vi.fn(), onChanged: vi.fn(), onTagDeleted: vi.fn() };
  const { user, rerender } = renderWithProviders(<TagBarEditDialog open={true} {...props} />);
  await screen.findByTestId("tag-bar-edit-list");
  await user.click(groupToggle());

  rerender(<TagBarEditDialog open={false} {...props} />);
  rerender(<TagBarEditDialog open={true} {...props} />);
  await screen.findByTestId("tag-bar-edit-list");

  expect(rows()).toEqual(["猫", "[動物]", "犬"]);
});

test("見出しをドラッグしても、✎・削除・名前の入力欄を押しても、開閉しない", async () => {
  const { user } = await renderDialog();

  // ドラッグの終わりにブラウザが出す click も届かせる。
  press(groupRow(), upperHalf(1));
  moveTo(lowerHalf(4));
  release(lowerHalf(4));
  fireEvent.click(groupRow());
  await waitFor(() => expect(api.moveTagLayoutItemTo).toHaveBeenCalled());

  await user.click(screen.getByTestId("tag-bar-edit-group-delete-btn"));
  await user.click(screen.getByTestId("confirm-dialog-cancel-btn"));
  await user.click(screen.getByTestId("tag-bar-edit-group-edit-btn"));
  await user.click(screen.getByTestId("tag-bar-edit-group-name-input"));
  await user.click(groupRow());
  await user.click(screen.getByTestId("tag-bar-edit-group-cancel-btn"));

  expect(rows()).toHaveLength(5);
  expect(api.setCollapsedTagDialogGroups).not.toHaveBeenCalled();
});

test("別の行の名前の編集中は見出しで開閉でき、編集中の行があるグループは閉じられない", async () => {
  const { user } = await renderDialog();

  await user.click(screen.getAllByTestId("tag-bar-edit-tag-edit-btn")[0]);
  await user.click(groupRow());
  expect(screen.queryByText("鳥")).toBeNull();
  await user.click(groupRow());

  await user.click(screen.getAllByTestId("tag-bar-edit-tag-edit-btn")[0]);
  expect(screen.getByTestId("tag-bar-edit-tag-name-input")).toHaveValue("鳥");
  expect(groupToggle()).toBeDisabled();
  await user.click(groupRow());
  expect(screen.getByTestId("tag-bar-edit-tag-name-input")).toBeInTheDocument();
});

test("閉じて見えなくなった行だけ、選択から外れる", async () => {
  const { user } = await renderDialog();
  const rowOf = (name: string) => screen.getByText(name).closest("li")!;
  await tap(rowOf("猫"));
  await tap(rowOf("鳥"), { ctrlKey: true });

  await user.click(groupToggle());
  await user.click(groupToggle());

  expect(rowOf("猫")).toHaveClass("drag-row--selected");
  expect(rowOf("鳥")).not.toHaveClass("drag-row--selected");
});

test("閉じたグループは、下半分に落とすと末尾に入り、グループごと移せる", async () => {
  const { user } = await renderDialog();
  await user.click(groupToggle());
  // 行は 0:猫 1:[動物] 2:犬。
  press(screen.getByText("犬"), upperHalf(2));
  moveTo(lowerHalf(1));
  const indicator = screen.getByTestId("drag-indicator");
  expect(indicator).toHaveClass("drag-indicator--grouped");
  expect(indicator.style.top).toBe("40px");
  release(lowerHalf(1));
  await waitFor(() =>
    expect(api.moveTagLayoutItemTo).toHaveBeenLastCalledWith([{ kind: "tag", id: 2 }], 10, null),
  );

  await dragTo(groupRow(), upperHalf(1), upperHalf(0));

  expect(api.moveTagLayoutItemTo).toHaveBeenLastCalledWith([{ kind: "group", id: 10 }], null, {
    kind: "tag",
    id: 1,
  });
});
