/**
 * 実行する機械の言語に左右されない順で比べる。
 *
 * @param a - 片方
 * @param b - もう片方
 * @returns `a` が先なら負、後なら正、同じなら 0
 */
export function compareText(a: string, b: string): number {
  if (a === b) return 0;

  return a < b ? -1 : 1;
}
