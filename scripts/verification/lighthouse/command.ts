import type { Target } from "./plan";

/**
 * Lighthouse を起動する指定を組み立てる。
 *
 * @remarks
 * Lighthouse が、エラー応答を表示する画面も計測し、起動時に指定したセッションを保てるようにします。
 */

/** 応答が 2xx でない画面も測るための指定。 */
const IGNORE_STATUS_CODE = "--ignore-status-code";

/**
 * 開く前に置いた cookie を消させないための指定。
 *
 * @remarks
 * Lighthouse は既定で保存物を消してから開きます。開く前に置いた cookie を残すために付けます
 * （置く理由は `browser.ts` の `startBrowser`）。profile は実行ごとの使い捨てなので、消さないことで
 * 前の実行が残るわけではありません。
 */
const KEEP_STORAGE = "--disable-storage-reset";

/**
 * 回線と CPU を実際に遅くして測るための指定。
 *
 * @remarks
 * 既定の方式は、速いまま測った結果から遅い条件の値を見積もります。描画の時刻がわずかにずれる
 * だけで、見積もりの LCP は大きく変わります。
 */
const APPLY_THROTTLING = "--throttling-method=devtools";

/**
 * ブラウザへ渡す起動時の指定を決める。
 *
 * @param env - 実行時の環境変数。**読むものだけを型に書きます** —— 環境変数の全体を受け取る形に
 * すると、何を見て分岐しているのかが呼び出し側から読めません。
 *
 * @remarks
 * `--no-sandbox` を足すのは CI だけです。sandbox は多層防御の 1 枚で、外す理由があるのはそれが
 * 成立しない環境 —— runner が sandbox に要る user namespace を持たない —— に限られます。
 *
 * @returns 起動時の指定の並び
 */
export function buildChromeFlags(env: { readonly CI?: string }): string[] {
  return ["--headless=new", ...(env.CI === undefined ? [] : ["--no-sandbox"])];
}

/**
 * 要求を止める配信元を、渡された値から読む。
 *
 * @remarks
 * 読めない値を見過ごすと、何も止まらないまま、終わらない要求を待つ計測になります。
 *
 * @param value - 渡された値
 * @returns 配信元。渡されていないか空なら `undefined`
 * @throws `http` か `https` の URL として読めないとき
 */
export function readBlockedOrigin(value: string | undefined): string | undefined {
  if (value === undefined || value === "") {
    return undefined;
  }

  const url = URL.canParse(value) ? new URL(value) : undefined;

  if (url?.protocol !== "http:" && url?.protocol !== "https:") {
    throw new Error(`要求を止める配信元を読めません: ${value}`);
  }

  return url.origin;
}

/**
 * Lighthouse の CLI へ渡す引数を組み立てる。
 *
 * @param cli - CLI の入口。
 * @param target - 開く画面。
 * @param output - 結果（LHR）の書き出し先。
 * @param port - 立ち上げ済みのブラウザが CDP を受け付けているポート。
 * @param blockedOrigin - 要求を止める配信元。`undefined` なら何も止めない。
 *
 * @remarks
 * 応答の成否を見ない指定は**常に**付けます。宣言には 404 を返す画面が含まれ
 * （[`../../../e2e/lib/screens.ts`](../../../e2e/lib/screens.ts) の not-found）、既定では Lighthouse が
 * それを「読み込めなかった」として結果を落とすためです。ここが見ているのは応答の成否ではなく
 * 描画の速さで、404 の画面も利用者が実際に見る画面です。
 *
 * 配信元を止めるのは、立っていない相手への要求が終わらず、読み込みの終わりを上限まで待つことが
 * あるためです。
 *
 * @returns CLI へ渡す引数の並び
 */
export function buildLighthouseArgs(
  cli: string,
  target: Target,
  output: string,
  port: number,
  blockedOrigin?: string,
): string[] {
  return [
    cli,
    target.url,
    "--quiet",
    "--output=json",
    `--output-path=${output}`,
    "--only-categories=performance",
    APPLY_THROTTLING,
    IGNORE_STATUS_CODE,
    `--port=${String(port)}`,
    KEEP_STORAGE,
    ...(blockedOrigin === undefined ? [] : [`--blocked-url-patterns=${blockedOrigin}/*`]),
  ];
}
