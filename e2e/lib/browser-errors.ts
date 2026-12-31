// ブラウザが報告する異常の判定。何を異常と数えるかだけを持ち、購読そのものは
// [test.ts](test.ts) が張る。
//
// console の監視は、React がページ例外を投げずに報告する hydration の不一致も拾うために使う。

/** ブラウザが報告した異常 1 件。 */
export type BrowserProblem = {
  /** どの経路から来たか。 */
  readonly kind: "console" | "exception" | "request" | "csp";
  /** 失敗メッセージへそのまま載せる説明。 */
  readonly detail: string;
};

/**
 * ブラウザが報告した CSP 違反 1 件。
 *
 * @remarks
 * `SecurityPolicyViolationEvent` のうち、直す場所を指すのに要る項目だけを持ちます。イベント
 * そのものはブラウザの外へ持ち出せないので、購読側が読み出して渡します。
 */
export type CspViolation = {
  /** 拒んだディレクティブ。 */
  readonly violatedDirective: string;
  /** 拒まれた読み込み先。inline なら `inline`、eval なら `eval`。 */
  readonly blockedURI: string;
  /** 違反を起こした文書か script。ブラウザが特定できなければ空。 */
  readonly sourceFile: string;
  /** その中の行。特定できなければ 0。 */
  readonly lineNumber: number;
};

/**
 * 通信失敗として数えない打ち切り。**描画エンジンごとに綴りが違う。**
 *
 * @remarks
 * 画面を離れた、条件が変わって取得をやめた、router が先読みを捨てた —— どれも正しく動いて
 * いるときほど出ます。数えると「正しい実装ほど落ちる」向きになります。
 *
 * 文言で見分けます。Playwright は打ち切りとそれ以外を区別して渡さず、残る手掛かりが
 * `errorText` しかないためです。**綴りを取りこぼしたときに出るのは偽陽性（赤くなる）であって、
 * 見逃し（緑のまま）ではありません。**沈黙に倒れない向きなので、ここは文言に頼れます。
 *
 * 今の一覧はテストが使う描画エンジン（[browsers](browsers.ts)）の打ち切り通知に対応します。
 */
const CANCELLED: ReadonlySet<string> = new Set([
  // Chromium
  "net::ERR_ABORTED",
  // Firefox
  "NS_BINDING_ABORTED",
  // Firefox。応答が始まった後に、ページが本文を捨てた
  "NS_BASE_STREAM_CLOSED",
  // WebKit
  "Load request cancelled",
]);

/** 応答を異常として数える下限のステータス。4xx を含めない理由は [README](../README.md#what-counts-as-an-anomaly)。 */
const SERVER_ERROR_STATUS = 500;

/**
 * 打ち切りではない通信失敗か。
 *
 * @param errorText - Playwright の `request.failure()?.errorText`。失敗していなければ undefined
 * @returns 打ち切りを除く通信失敗なら true
 */
export function isTransportFailure(errorText: string | undefined): boolean {
  return errorText !== undefined && !CANCELLED.has(errorText);
}

/** WebKit が、画面を離れて打ち切った読み込みを報せる例外の文。 */
const WEBKIT_CANCELLED_FETCH = /^Fetch API cannot load (?<url>\S+) due to access control checks\./;

/**
 * 画面を離れたために打ち切られた、router の読み込みの例外か。
 *
 * @remarks
 * WebKit は、この打ち切りを通信の失敗ではなく例外として報せます。同じ文は別の origin に拒まれた
 * ときにも出るので、アプリと同じ origin の、router が付ける `_rsc` を持つものだけに絞ります。
 *
 * @param detail - 例外の説明
 * @param origin - アプリの origin
 * @returns router の読み込みの打ち切りなら true
 */
export function isCancelledNavigation(detail: string, origin: string): boolean {
  const url = WEBKIT_CANCELLED_FETCH.exec(detail)?.groups?.["url"];
  if (url === undefined || !URL.canParse(url)) return false;

  const target = new URL(url);

  return target.origin === origin && target.searchParams.has("_rsc");
}

/** 見ている人を確かめる照会の送り先。 */
const VIEWER_CHECK_PATH = "/api/submissions/who";

/** 例外の説明に付く、呼び出し位置の行。 */
const CALL_SITE = /\n[ \t]+at /;

/**
 * 次のページへ移り始めた後に始めたために、送られずに拒まれた、見ている人を確かめる照会の例外か。
 *
 * @remarks
 * WebKit は、次のページへ移り始めてから切り替わるまで、新しい通信を送らずに拒み、例外として報せます。
 * 画面は、移り始めたことをこの間は知れません。始めた所で拒まれた物には呼び出し位置が付くので、それの
 * 無い物は数えます。
 *
 * @param detail - 例外の説明
 * @param origin - アプリの origin
 * @returns 移り始めた後に拒まれた照会なら true
 */
export function isViewerCheckRefusedOnLeaving(detail: string, origin: string): boolean {
  const url = WEBKIT_CANCELLED_FETCH.exec(detail)?.groups?.["url"];

  return url === `${origin}${VIEWER_CHECK_PATH}` && CALL_SITE.test(detail);
}

/**
 * console へ書かれた 1 行を異常として数えるか。
 *
 * @remarks
 * 数えるのは `error` だけです。`warning` も `log` も、開発中に読むための出力であって、動かない
 * ことを表しません。数えると、どの画面でも鳴り続ける見張りになります。
 *
 * ブラウザは取得に失敗した副資源も自分で console の `error` へ書きます（"Failed to load
 * resource…"）。その判断は {@link isServerError} と {@link isTransportFailure} が既に持っているので、
 * ここでも数えると同じ出来事を 2 度数えるうえ、そこで外したはずの 4xx が裏口から戻ります。
 *
 * 文言ではなく**引数を持つか**で分けます（`console.error(...)` は引数を持ち、ブラウザ自身が書いた
 * 行は持ちません）。
 *
 * @param type - console のメソッド名（Playwright の `ConsoleMessage.type()`）
 * @param argumentCount - console へ渡された引数の数
 * @returns 異常として数えるなら true
 */
export function isReportableConsoleError(type: string, argumentCount: number): boolean {
  return type === "error" && argumentCount > 0;
}

/**
 * 応答を異常として数えるか。
 *
 * @param status - 応答の HTTP ステータス
 * @returns 500 以上なら true
 */
export function isServerError(status: number): boolean {
  return status >= SERVER_ERROR_STATUS;
}

/**
 * CSP 違反 1 件を、失敗メッセージへ載せる 1 行にする。
 *
 * @remarks
 * 出所が採れないときは場所を省きます。空の括弧を出すと、採れなかったのか空だったのかが読めません。
 *
 * @param violation - ブラウザが報告した CSP 違反
 * @returns 失敗メッセージへ載せる 1 行
 */
export function formatCspViolation(violation: CspViolation): string {
  const location =
    violation.sourceFile === "" ? "" : ` (${violation.sourceFile}:${violation.lineNumber})`;

  return `${violation.violatedDirective} が ${violation.blockedURI} を拒否${location}`;
}

/**
 * 集めた異常を、失敗メッセージ 1 本へ畳む。
 *
 * @remarks
 * 経路（console / 例外 / 通信）を頭に出すのは、同じ症状でも直す場所が違うためです。hydration の
 * 不一致は console に出て、描画中に投げた例外は例外として出ます。
 *
 * @param problems - 集めた異常
 * @returns 経路付きの行を改行で連ねた文字列。0 件なら空文字
 */
export function formatProblems(problems: readonly BrowserProblem[]): string {
  return problems.map((problem) => `[${problem.kind}] ${problem.detail}`).join("\n");
}
