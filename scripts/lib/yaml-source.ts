// YAML の本文から、読み手によって読み方が分かれる書き方を、解釈する前に見つける。
//
// 解釈した後では遅い。こちらの読み手がコメントや本文として読んだものは、使う側にはキーや値に見えて
// いても、解釈の結果に現れない。
import { CST, Lexer } from "yaml";

/** 使えない書き方のある所と、書いた人への直し方。 */
export type Refused = {
  /** 文字位置（0 始まり）。 */
  readonly offset: number;
  readonly advice: string;
};

/** タブ、LF、CRLF のほかの制御文字と、改行とも読まれる文字、先頭以外の BOM。 */
const INVISIBLE = /\r(?!\n)|[^\P{Cc}\t\n\r]|[\u2028\u2029]|(?!^)\uFEFF/u;

const TAG_ADVICE =
  "YAML のタグを外してください。<< は、外すと取り込みになります。名前なら、引用符で囲んでください";

const KEY_MARK_ADVICE =
  "? で始まる名前や値は使えません。明示したキーなら ? の後に空白を入れ、そうでなければ引用符で囲んでください";

/**
 * 読み手によって読み方が分かれる書き方のうち、最初に見つけたものを返す。
 *
 * @remarks
 * 見えない文字と、タグと、`?` で始まる名前や値です。どこを改行とみなすか、タグの付いたものを何と
 * 読むか、`?` をキーの印とみなすかは、読み手ごとに違います。
 * どちらの読み方が正しいかは決めません。
 *
 * @param source - YAML の本文
 * @returns 使えない所と直し方。見えない文字を先に挙げる。無ければ `undefined`
 */
export function refusedAt(source: string): Refused | undefined {
  return invisibleAt(source) ?? markedAt(source);
}

/**
 * 見えない文字のある所を返す。
 *
 * @param source - YAML の本文
 * @returns 最初の 1 つ。無ければ `undefined`
 */
function invisibleAt(source: string): Refused | undefined {
  const found = INVISIBLE.exec(source);

  if (found === null) return undefined;

  const code = Number(found[0].codePointAt(0)).toString(16).toUpperCase().padStart(4, "0");

  return {
    offset: found.index,
    advice: `見えない文字 U+${code} があります。改行なら LF か CRLF にし、ほかは消してください`,
  };
}

/**
 * タグか、`?` で始まる名前や値のある所を返す。
 *
 * @remarks
 * 字句のまま探します。解釈した後の node には、残らないタグがあるためです。
 *
 * @param source - 見えない文字を含まない、YAML の本文
 * @returns 最初の 1 つ。無ければ `undefined`
 */
function markedAt(source: string): Refused | undefined {
  let offset = 0;
  let isScalar = false;

  for (const lexeme of new Lexer().lex(source)) {
    if (!isScalar && lexeme.startsWith("!")) return { offset, advice: TAG_ADVICE };
    if (isScalar && lexeme.startsWith("?")) return { offset, advice: KEY_MARK_ADVICE };

    isScalar = lexeme === CST.SCALAR;
    // 本文に無い区切りの印は、位置に数えない。
    if (![CST.DOCUMENT, CST.FLOW_END, CST.SCALAR].includes(lexeme)) offset += lexeme.length;
  }

  return undefined;
}
