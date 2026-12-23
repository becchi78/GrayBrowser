import { useState } from "react";
import { copyVideoFiles, dragVideoFiles, revealVideoInExplorer } from "./api";
import { errorText } from "./lib/errorText";
import type { FileTransferOutcome } from "./types";

// 右クリックメニューの「パスをコピー」「エクスプローラーで開く」と、動画ファイル
// そのもののコピー・切り取り・ドラッグの実行。失敗の理由や除外した件数は error に
// 残し、次の操作で消す(表示のしかたは呼び出し側)。
export function usePathActions() {
  const [error, setError] = useState<string | null>(null);

  async function copyPath(path: string) {
    setError(null);
    try {
      await navigator.clipboard.writeText(path);
    } catch (e) {
      console.error(e);
      setError(`パスをコピーできませんでした: ${errorText(e)}`);
    }
  }

  async function reveal(videoId: string) {
    setError(null);
    try {
      await revealVideoInExplorer(videoId);
    } catch (e) {
      console.error(e);
      setError(`エクスプローラーで開けませんでした: ${errorText(e)}`);
    }
  }

  async function transferFiles(
    action: () => Promise<FileTransferOutcome>,
    verb: string,
  ) {
    setError(null);
    try {
      const { transferred, skipped } = await action();
      if (skipped === 0) return;
      setError(
        transferred === 0
          ? `${verb}できるファイルがありません(オフラインなどの ${skipped} 件を除外しました)`
          : `${skipped} 件はオフラインなどのため除外しました`,
      );
    } catch (e) {
      console.error(e);
      setError(`ファイルを${verb}できませんでした: ${errorText(e)}`);
    }
  }

  const copyFiles = (videoIds: string[], cut: boolean) =>
    transferFiles(() => copyVideoFiles(videoIds, cut), cut ? "切り取り" : "コピー");
  const dragFiles = (videoIds: string[]) =>
    transferFiles(() => dragVideoFiles(videoIds), "ドラッグ");

  return { error, copyPath, reveal, copyFiles, dragFiles, clearError: () => setError(null) };
}
