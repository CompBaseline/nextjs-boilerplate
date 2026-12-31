"use client";

import { isStaleActionError } from "@/app/boundary-feedback";
import { OverlayHistoryListener } from "@/components/shell/overlay-history-bridge/overlay-history-bridge";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";

/** ページを読み込み直す。 */
function reloadPage() {
  window.location.reload();
}

/**
 * root layout が壊れたときの最後の境界。
 *
 * @remarks
 * 他の境界と違い `html` と `body` を自分で描画し、装飾は inline style だけで持ちます。理由は同層の
 * README の "Conventions for Failure and Absence Surfaces" が持ちます。
 *
 * **どの失敗でも、描き直しではなくページを読み込み直します。** root layout の代わりに出ているので、
 * 残す状態がありません。版が揃っていない失敗（`boundary-feedback.ts` の `isStaleActionError`）では、
 * そのことを文言でも伝えます。
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  const stale = isStaleActionError(error);

  return (
    <html lang="ja">
      <body style={{ fontFamily: "sans-serif", margin: 0, padding: "2rem" }}>
        <OverlayHistoryListener />
        <h1 style={{ fontSize: "1.25rem" }}>
          {stale
            ? "表示していた内容が新しくなりました。"
            : getDefaultErrorMeta(ErrorKind.INTERNAL).message}
        </h1>
        {error.digest === undefined ? null : (
          <p style={{ color: "#666", fontSize: "0.875rem" }}>識別子: {error.digest}</p>
        )}
        <button
          onClick={reloadPage}
          style={{ marginTop: "1rem", padding: "0.5rem 1rem" }}
          type="button"
        >
          {stale ? "読み込み直す" : "再試行する"}
        </button>
      </body>
    </html>
  );
}
