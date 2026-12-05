// 左ペインのフォルダ一覧のグループ表示・開閉と保存・閉じたグループのバッジを確かめる。
import { screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import * as api from "../api";
import { settle } from "../testing/async";
import { renderWithProviders } from "../testing/render";
import type { FolderLayoutItemDto } from "../types";
import { FolderSidebar } from "./FolderSidebar";

vi.mock("../api", () => ({
  getFolderLayout: vi.fn(),
  getCollapsedFolderGroups: vi.fn(),
  setCollapsedFolderGroups: vi.fn(),
  checkFolderReachability: vi.fn(),
}));

const LAYOUT: FolderLayoutItemDto[] = [
  { kind: "folder", path: "A" },
  { kind: "group", id: 10, name: "録画", folders: ["B", "C"] },
  { kind: "group", id: 11, name: "空", folders: [] },
];

beforeEach(() => {
  vi.mocked(api.getFolderLayout).mockResolvedValue(LAYOUT);
  vi.mocked(api.getCollapsedFolderGroups).mockResolvedValue([]);
  vi.mocked(api.setCollapsedFolderGroups).mockResolvedValue(undefined);
  vi.mocked(api.checkFolderReachability).mockResolvedValue(undefined);
});

async function renderSidebar(selected: string | null = null) {
  const onSelect = vi.fn();
  const view = renderWithProviders(<FolderSidebar selected={selected} onSelect={onSelect} />);
  await settle();
  return { ...view, onSelect };
}

const items = () => screen.queryAllByTestId("folder-sidebar-item");
const names = () => items().map((i) => i.textContent);
const groups = () => screen.queryAllByTestId("folder-sidebar-group");

test("既定ではグループを開き、中のフォルダを字下げして並べる", async () => {
  await renderSidebar();

  expect(groups().map((g) => g.textContent)).toEqual(["録画", "空"]);
  expect(groups()[0]).toHaveAttribute("aria-expanded", "true");
  expect(names()).toEqual(["A", "B", "C"]);
  expect(items()[0]).not.toHaveClass("folder-sidebar-item--grouped");
  expect(items()[1]).toHaveClass("folder-sidebar-item--grouped");
});

test("見出しは開閉だけを行い、状態を保存する。絞り込みは変えない", async () => {
  const { user, onSelect } = await renderSidebar();

  await user.click(groups()[0]);

  expect(names()).toEqual(["A"]);
  expect(groups()[0]).toHaveAttribute("aria-expanded", "false");
  expect(api.setCollapsedFolderGroups).toHaveBeenLastCalledWith([10]);
  expect(onSelect).not.toHaveBeenCalled();

  await user.click(groups()[0]);
  expect(names()).toEqual(["A", "B", "C"]);
  expect(api.setCollapsedFolderGroups).toHaveBeenLastCalledWith([]);
});

test("保存済みの開閉状態で表示し、消えたグループの id は保存時に落とす", async () => {
  vi.mocked(api.getCollapsedFolderGroups).mockResolvedValue([10, 99]);
  const { user } = await renderSidebar();

  expect(names()).toEqual(["A"]);
  await user.click(groups()[1]);
  expect(api.setCollapsedFolderGroups).toHaveBeenLastCalledWith([10, 11]);
});

test("閉じたグループに選択中のフォルダがあるときだけ、バッジを出す", async () => {
  const { user } = await renderSidebar("C");
  expect(screen.queryByTestId("folder-sidebar-group-badge")).toBeNull();

  await user.click(groups()[0]);

  expect(screen.getByTestId("folder-sidebar-group-badge")).toHaveTextContent("1");
});

test("グループの中のフォルダを選ぶと、そのパスを通知する", async () => {
  const { user, onSelect } = await renderSidebar();

  await user.click(items()[2]);

  expect(onSelect).toHaveBeenCalledWith("C");
});
