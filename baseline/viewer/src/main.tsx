import { createRoot } from "react-dom/client";

import { isNewLaunch, takeAccess } from "./access/access";
import { createCompareClient } from "./client/compare-client";
import { CompareApp } from "./compare-app/compare-app";
import { adoptStyleNonce } from "./style-nonce/style-nonce";
import "./styles.css";

/** 起動したフォルダーの名前。vite.config.mts がビルドのときに入れる。 */
declare const __VRT_COMPARE_FOLDER__: string;

const container = document.getElementById("root");

if (!container) {
  throw new Error("描画先の #root がありません");
}

adoptStyleNonce(window);

const { token, pullRequest } = takeAccess(window);
document.title = `${__VRT_COMPARE_FOLDER__} - ${document.title}`;

// 開いているタブに新しい起動の URL を入れても、`#` の後ろが変わるだけでは読み込み直されない。
window.addEventListener("hashchange", () => {
  if (isNewLaunch(window)) window.location.reload();
});

createRoot(container).render(
  <CompareApp
    client={createCompareClient(token)}
    folder={__VRT_COMPARE_FOLDER__}
    initialPullRequest={pullRequest}
  />,
);
