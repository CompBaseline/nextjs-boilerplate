// 秘密の値を持つ項目とオプションを、名前だけで見分ける判定。
//
// 文を前から 1 度だけ、語と、語の間とに分けて読む。語の間にどの記号がいくつあっても読み方は
// 変わらない。

/** 語と語の間。 */
const GAP = /([^\p{L}\p{N}\p{M}]+)/u;

/** 前に何が続いていても秘密を指す名前の終わり。 */
const LONG_NAME =
  /(?:token|secret|(?:secret|access|private|api)[_-]?key|credentials?|authorization|cookie|passwords?|passwd|passphrase)$/i;

/** 名前の終わりを見るのに足りる文字数。最も長い名前より長い。 */
const NAME_TAIL_CHARS = 32;

/** ほかの語の終わりにも当たる、短い名前。 */
const SHORT_NAME = /(?:pass|pwd)$/i;

/** 前に英数字が続かない、短い名前。 */
const SEPARATE_SHORT_NAME = /(?<![a-z0-9])(?:pass|pwd)$/i;

/** 名前と値との区切り。 */
const SEPARATOR = /[:=：＝]/;

/** オプションの始まりとみなす、ハイフンの置き方。 */
const OPTION_MARK = /[^_-]-|--/;

/** 符号化した区切り。 */
const ENCODED_SEPARATOR = /%3[AD]/gi;

/** 符号化した文字と、改行やタブのエスケープ。 */
const ENCODED_CHARACTER = /%[0-9A-F]{2}|\\[nrt]/gi;

/**
 * 前に語の続かない key で終わるか。
 *
 * @param before - 名前の終わりまでの文
 * @returns key の前が、文の先頭か、語でない文字なら true
 */
function endsWithBareKey(before: string): boolean {
  if (!/^key$/i.test(before.slice(-"key".length))) return false;

  let end = before.length - "key".length;
  while (before[end - 1] === "-" || before[end - 1] === "_") end -= 1;

  return !/[\p{L}\p{N}\p{M}]$/u.test(before.slice(Math.max(0, end - 2), end));
}

/**
 * 秘密の値を持つ名前で終わるか。
 *
 * @param before - 名前の終わりまでの文
 * @param option - オプションの名前として読むか
 * @returns 秘密を指す名前で終われば true
 */
function endsWithSecretName(before: string, option: boolean): boolean {
  const tail = before.slice(-NAME_TAIL_CHARS);
  const short = option ? SHORT_NAME : SEPARATE_SHORT_NAME;

  return LONG_NAME.test(tail) || short.test(tail) || endsWithBareKey(before);
}

/**
 * 1 通りの書き方の文に、秘密の値を持つ項目かオプションがあるか。
 *
 * @param text - 判定する文
 * @returns 秘密の名前の後の間に区切りがあるか、オプションの名前の後の間に空白か区切りがあれば true
 */
function namesSecretAsWritten(text: string): boolean {
  const parts = text.split(GAP);
  let option = false;
  let end = 0;

  for (const [at, word] of parts.entries()) {
    if (at % 2 === 1) continue;

    const gap = parts[at + 1] ?? "";
    end += word.length;
    const assigned = SEPARATOR.test(gap);
    const spaced = /\s/.test(gap);

    const valued = word !== "" && (assigned || (option && spaced));
    if (valued && endsWithSecretName(text.slice(0, end), option)) return true;

    const start = spaced || end === 0;
    const mark = start ? ` ${gap.split(/\s/).at(-1)}` : gap;
    option = OPTION_MARK.test(mark) || (option && !start);
    end += gap.length;
  }

  return false;
}

/**
 * 秘密の値を持つ項目かオプションが書かれているか。
 *
 * @remarks
 * 後に続く値は見ません。値の書き方に限りが無く、秘密でない値だけを見分ける決まりを置けないためです。
 *
 * 符号化とエスケープは、直す前と後の両方を読みます。直すと、名前の先頭の文字が一緒に消えることが
 * あるためです。
 *
 * @param text - 判定する本文
 * @returns 項目の名前に区切りが続くか、オプションの名前に区切りか空白が続けば true
 */
export function namesSecret(text: string): boolean {
  const separated = text.replace(ENCODED_SEPARATOR, "=");

  return [separated, separated.replace(ENCODED_CHARACTER, " ")].some(namesSecretAsWritten);
}
