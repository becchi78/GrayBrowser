import { invoke } from "@tauri-apps/api/core";

// 開ける URL は src-tauri/capabilities/default.json の opener:allow-open-url の
// 許可リストと完全一致でなければならない(許可外の URL は開けない)。
// URL を変えるときは両方を揃えること。
export const X_ACCOUNT_URL = "https://x.com/becchi_studio";

// <a href> だとWebView内で遷移してアプリの画面が置き換わるため、
// opener プラグインでOS既定のブラウザを開く。npm 側のプラグインは入れていない。
export function openExternal(url: string) {
  invoke("plugin:opener|open_url", { url }).catch((e) => {
    console.error(e);
  });
}
