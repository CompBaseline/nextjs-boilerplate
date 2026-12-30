/** 0 以上の整数として読める綴り。符号、小数、指数、10 進以外の表記を持たない。 */
const WHOLE_NUMBER_SPELLING = /^\d+$/;

/**
 * 入力された値を、0 以上の整数として読む。
 *
 * @remarks
 * `Number()` は `1e3` や `0x10` も数にするので、綴りを先に確かめます。前後の空白は無いものとして
 * 読みます。
 *
 * @param value - 入力欄の値。打ちかけの空文字を含む
 * @returns 読んだ整数。読めないときと、整数として正確に扱えない大きさのときは null
 */
export function toWholeNumber(value: string): number | null {
  const spelling = value.trim();

  if (!WHOLE_NUMBER_SPELLING.test(spelling)) return null;

  const parsed = Number(spelling);

  return Number.isSafeInteger(parsed) ? parsed : null;
}
