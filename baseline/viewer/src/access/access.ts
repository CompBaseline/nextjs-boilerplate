import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";

const TOKEN_KEY = "vrt-compare-token";

/** いま URL に残している PR の番号。 */
let shownPullRequest: number | null = null;

/** URL から受け取ったもの。 */
export type Access = {
  /** サーバーに渡すトークン。受け取っていなければ空文字。 */
  readonly token: string;
  /** はじめに開く PR の番号。無ければ null。 */
  readonly pullRequest: number | null;
};

/**
 * 入力された文字を PR の番号として読む。全角の数字と、先頭の `#` も受ける。
 *
 * @param text - 入力された文字
 * @returns 番号。読めなければ null
 */
export function parsePullRequest(text: string): number | null {
  const number = Number(/^#?([1-9]\d*)$/.exec(text.normalize("NFKC").trim())?.[1]);

  return Number.isSafeInteger(number) ? number : null;
}

/**
 * URL の `#` の後ろから、トークンと PR の番号を受け取る。
 *
 * @remarks
 * トークンは URL から消し、タブの中にだけ残す。URL をコピーしてもトークンは渡らず、読み込み直しても
 * 使い続けられる。
 *
 * @param page - 今のウィンドウ
 * @returns 受け取ったもの
 */
export function takeAccess(page: Pick<Window, "history" | "location" | "sessionStorage">): Access {
  const fragment = new URLSearchParams(page.location.hash.slice(1));
  const given = fragment.get("token");

  if (given !== null) {
    page.sessionStorage.setItem(TOKEN_KEY, given);
    fragment.delete("token");
    page.history.replaceState(null, "", `#${fragment}`);
  }

  shownPullRequest = parsePullRequest(fragment.get("pr") ?? "");

  return {
    token: given ?? page.sessionStorage.getItem(TOKEN_KEY) ?? "",
    pullRequest: shownPullRequest,
  };
}

/**
 * `#` の後ろが変わったのは、新しい起動の URL が入ったからか。
 *
 * @remarks
 * 戻る操作でダイアログを閉じても `#` の後ろは変わりうるので、変わっただけでは決めません。
 *
 * @param page - 今のウィンドウ
 * @returns 読み込み直すなら true
 */
export function isNewLaunch(page: Pick<Window, "location">): boolean {
  const fragment = new URLSearchParams(page.location.hash.slice(1));
  const pullRequest = parsePullRequest(fragment.get("pr") ?? "");

  return fragment.has("token") || (pullRequest !== null && pullRequest !== shownPullRequest);
}

/**
 * 読み込み直しても同じ PR が開くように、番号を URL へ残す。
 *
 * @param page - 今のウィンドウ
 * @param pullRequest - 開いた PR の番号
 */
export function rememberPullRequest(page: Pick<Window, "location">, pullRequest: number): void {
  shownPullRequest = pullRequest;
  overlayHistoryStore.rewrite(new URL(`#pr=${pullRequest}`, page.location.href));
}

/**
 * URL から PR の番号を外す。戻る操作の履歴は増やさない。
 *
 * @param page - 今のウィンドウ
 */
export function forgetPullRequest(page: Pick<Window, "location">): void {
  shownPullRequest = null;
  overlayHistoryStore.rewrite(new URL("#", page.location.href));
}
