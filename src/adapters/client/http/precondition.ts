import { failureOf } from "./failure";

/** 前提が成り立つときの status。 */
const NO_CONTENT = 204;
/** 前提が成り立たないときの status（RFC 9110）。 */
const PRECONDITION_FAILED = 412;

/**
 * 画面が置いた前提がいまも成り立つかを、同一オリジンの BFF に確かめる。
 *
 * @remarks
 * 答えは status だけで受け取ります。応答の本文を読まないので、検証のスキーマが要りません。停止中の案内は
 * 200 で返るので、204 のほかの成功は答えとして数えません。
 *
 * @param path - 同一オリジンの絶対パス。クエリを含まない
 * @param headers - 確かめる前提を載せたヘッダー
 * @returns 204 なら true、412 なら false
 * @throws 確かめられなかったとき `AppError`。通信そのものの失敗は、そのまま伝わる
 */
export async function holds(
  path: string,
  headers: Readonly<Record<string, string>>,
): Promise<boolean> {
  const response = await fetch(path, { headers });

  if (response.status === NO_CONTENT) return true;
  if (response.status === PRECONDITION_FAILED) return false;

  throw failureOf(response);
}
