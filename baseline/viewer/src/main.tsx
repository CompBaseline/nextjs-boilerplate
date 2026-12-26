import { createRoot } from "react-dom/client";

import { takeAccess } from "./access/access";
import { createCompareClient } from "./client/compare-client";
import { CompareApp } from "./compare-app/compare-app";
import { adoptStyleNonce } from "./style-nonce/style-nonce";
import "./styles.css";

const container = document.getElementById("root");

if (!container) {
  throw new Error("描画先の #root がありません");
}

adoptStyleNonce(window);

const { token, pullRequest } = takeAccess(window);

// 開いているタブに新しい起動の URL を入れても、`#` の後ろが変わるだけでは読み込み直されない。
window.addEventListener("hashchange", () => window.location.reload());

createRoot(container).render(
  <CompareApp client={createCompareClient(token)} initialPullRequest={pullRequest} />,
);
