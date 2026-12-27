const TOKEN_KEY = "vrt-compare-token";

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

  return {
    token: given ?? page.sessionStorage.getItem(TOKEN_KEY) ?? "",
    pullRequest: parsePullRequest(fragment.get("pr") ?? ""),
  };
}

/**
 * 読み込み直しても同じ PR が開くように、番号を URL へ残す。
 *
 * @remarks
 * もう同じ番号なら書き換えない。書き換えると、開いているダイアログが積んだ履歴の印が消え、戻る操作が 1 回空振りする。
 *
 * @param page - 今のウィンドウ
 * @param pullRequest - 開いた PR の番号
 */
export function rememberPullRequest(
  page: Pick<Window, "history" | "location">,
  pullRequest: number,
): void {
  const fragment = `#pr=${pullRequest}`;
  if (page.location.hash !== fragment) page.history.replaceState(null, "", fragment);
}

/**
 * URL から PR の番号を外す。戻る操作の履歴は増やさない。
 *
 * @param page - 画面
 */
export function forgetPullRequest(page: Pick<Window, "history">): void {
  page.history.replaceState(null, "", "#");
}

/**
 * 履歴の先頭が、ダイアログを「戻る」で閉じるために積んだものか。
 *
 * @param page - 画面
 * @returns そうなら true
 */
export function isOverlayOnTop(page: Pick<Window, "history">): boolean {
  return Boolean(page.history.state?.overlayHistory);
}
