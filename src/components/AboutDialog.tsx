import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { getReleaseStatus, type ReleaseStatus } from "../api";
import { useDeveloperMode } from "../useDeveloperMode";
import { ModalShell } from "./ModalShell";

interface Props {
  open: boolean;
  onClose: () => void;
}

// ここの URL は src-tauri/capabilities/default.json の opener:allow-open-url の
// 許可リストと完全一致でなければならない(許可外の URL は開けない)。
// 変更するときは両方を揃えること。
const LINKS: readonly { label: string; url: string; note?: string }[] = [
  { label: "GitHub リポジトリ", url: "https://github.com/becchi78/GrayBrowser" },
  { label: "X (@becchi_studio)", url: "https://x.com/becchi_studio" },
  { label: "GitHub Sponsors", url: "https://github.com/sponsors/becchi78" },
  {
    label: "Ko-fi",
    url: "https://ko-fi.com/becchi78",
    note: "このアプリが気に入ったら、コーヒーを1杯おごってもらえるとうれしいです。",
  },
];

// <a href> だとWebView内で遷移してアプリの画面が置き換わるため、ボタンから
// opener プラグインでOS既定のブラウザを開く。npm 側のプラグインは入れていない。
function openExternal(url: string) {
  invoke("plugin:opener|open_url", { url }).catch((e) => {
    console.error(e);
  });
}

// window.alert は使わない(ConfirmDialog と同様、ESLint で禁止している)。
// バージョンは tauri.conf.json の値を実行時に取得し、リリースごとに
// フロントエンドのコードを書き換えなくて済むようにする。
export function AboutDialog({ open, onClose }: Props) {
  // 開くたびに内側を作り直し、前回の取得結果を state に残さない。
  return open ? <AboutDialogContent onClose={onClose} /> : null;
}

function releaseStatusText(status: ReleaseStatus | null): string {
  switch (status) {
    case null:
      return "確認中...";
    case "preview":
      return "Draft版";
    case "published":
      return "公開済みの安定版";
    case "unknown":
      return "確認できません";
  }
}

function AboutDialogContent({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [versionFailed, setVersionFailed] = useState(false);
  const developerMode = useDeveloperMode();
  const [releaseStatus, setReleaseStatus] = useState<ReleaseStatus | null>(null);

  useEffect(() => {
    // 閉じた後に取得結果が遅れて反映されないようにする。
    let cancelled = false;
    getVersion()
      .then((v) => {
        if (!cancelled) {
          setVersion(v);
        }
      })
      .catch((e) => {
        console.error(e);
        if (!cancelled) {
          setVersionFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 開くたびに取得する(再確認のボタンは設けない)。開発者モードがオフの間は取得しない。
  useEffect(() => {
    if (!developerMode) {
      return;
    }
    let cancelled = false;
    getReleaseStatus()
      .then((status) => {
        if (!cancelled) {
          setReleaseStatus(status);
        }
      })
      .catch((e) => {
        console.error(e);
        if (!cancelled) {
          setReleaseStatus("unknown");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [developerMode]);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  let versionText = "取得中...";
  if (versionFailed) {
    versionText = "取得できませんでした";
  } else if (version !== null) {
    versionText = `バージョン ${version}`;
  }

  return (
    <ModalShell label="バージョン情報" className="about-dialog" testId="about-dialog" onDismiss={onClose}>
      <h2>GrayBrowser</h2>
      <p className="about-dialog-version" data-testid="about-dialog-version">
        {versionText}
      </p>
      {developerMode && (
        <p className="about-dialog-text" data-testid="about-dialog-release-status">
          この版の状態: {releaseStatusText(releaseStatus)}
        </p>
      )}
      <p className="about-dialog-text">ローカル動画管理アプリ</p>
      <p className="about-dialog-text">Copyright (c) 2026 becchi78</p>
      <p className="about-dialog-text">MIT License</p>
      <ul className="about-dialog-links">
        {LINKS.map((l) => (
          <li key={l.url}>
            {l.note && <p className="about-dialog-text">{l.note}</p>}
            <button type="button" className="link-button" onClick={() => openExternal(l.url)}>
              {l.label}
            </button>
          </li>
        ))}
      </ul>
      <div className="dialog-footer about-dialog-footer">
        <button type="button" ref={closeRef} data-testid="about-dialog-close-btn" onClick={onClose}>
          閉じる
        </button>
      </div>
    </ModalShell>
  );
}
