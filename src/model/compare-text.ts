/**
 * 文字列を、実行する機械の言語に左右されない順で比べる。
 *
 * @remarks
 * 比べるのは UTF-16 の符号の順で、比較関数を渡さない `sort()` と同じ並びになる。
 *
 * @param a - 片方
 * @param b - もう片方
 * @returns `a` が先なら負、同じなら 0、後なら正
 */
export function compareText(a: string, b: string): number {
  if (a === b) return 0;

  return a < b ? -1 : 1;
}
