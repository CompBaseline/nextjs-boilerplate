// YAML に書かれた参照と、書き換えられる記法だけを読む行のパターンとの突き合わせ。
//
// 固定の検査・採取・書き換えは、同じ行を参照と見なければならない。行のパターンだけで採ると、環境変数の
// 値やスクリプトの本文まで参照として書き換わる。
import type { YamlValue } from "./yaml-values.js";

/** 突き合わせた結果。 */
export type ReferenceReading = {
  /** パターンの一致のうち、その範囲に同じ値の参照が書かれているもの。書かれた順。 */
  readonly read: readonly RegExpExecArray[];
  /** 参照のうち、パターンが同じ場所から同じ値を読めていないもの。 */
  readonly unread: readonly YamlValue[];
};

/** 参照の書き方 1 つと、その行の読み方。 */
export type ReferenceNotation = {
  /** 書き方の名前。{@link YamlValue} の `notation` と比べる。 */
  readonly name: string;
  /** 参照の行を捕まえる、`g` 付きのパターンを作る。`lastIndex` を持ち越さないよう、読むたびに作る。 */
  readonly pattern: () => RegExp;
  /** 一致から、YAML の値に当たる文字列を組む。固定できない値なら `undefined` を返す。 */
  readonly textOf: (match: RegExpExecArray) => string | undefined;
};

/**
 * 行のパターンの一致を、YAML として読んだ参照と突き合わせる。
 *
 * @remarks
 * 参照の場所か決められない値は、パターンに合っても読みません。書き換える側へ渡さず、読めていない側に
 * 挙げます。
 *
 * @param data - 対象ファイルの内容
 * @param notations - 書き換えられる書き方
 * @param references - YAML として読んだ参照
 * @returns 読めた一致と、読めていない参照
 */
export function readReferences(
  data: string,
  notations: readonly ReferenceNotation[],
  references: readonly YamlValue[],
): ReferenceReading {
  const used = new Set<YamlValue>();
  const read = notations.flatMap(({ name, pattern, textOf }) =>
    [...data.matchAll(pattern())].filter((match) => {
      const text = textOf(match);
      const reference = references.find(
        ({ notation, offset, value }) =>
          notation === name && value !== undefined && value === text && isWithin(match, offset),
      );
      if (reference !== undefined) used.add(reference);

      return reference !== undefined;
    }),
  );

  return {
    read: read.toSorted((a, b) => a.index - b.index),
    unread: references.filter((reference) => !used.has(reference)),
  };
}

/**
 * 参照の場所か決められない値を落とすときの、書いた人への説明と直し方。
 *
 * @param key - 値が書かれたキー
 * @param list - 場所の一覧を持つファイル
 * @returns 説明と直し方
 */
export function misplacedAdvice(key: string, list: string): string {
  return `この場所の ${key} は、参照かどうかを決められないので落としました。参照なら、固定できる場所に書いてください。仕様でこの場所に書けると確かめたら、${list} の一覧に足してください。1 つの定義を、参照の場所とほかの場所で使い回しているなら、分けて書いてください`;
}

/**
 * 文字位置が、一致した範囲の中にあるか。
 *
 * @param match - 一致
 * @param offset - 文字位置
 * @returns 中にあれば真
 */
function isWithin(match: RegExpExecArray, offset: number): boolean {
  return match.index <= offset && offset < match.index + match[0].length;
}

/**
 * 一致した範囲だけを置き換えた内容を返す。
 *
 * @param data - 対象ファイルの内容
 * @param matches - 置き換える一致。書かれた順
 * @param rewrite - 一致に代わる文字列を返す
 * @returns 置き換えた内容
 * @throws 一致が、書かれた順に並んでいないか、重なっているとき
 */
export function rewriteMatches(
  data: string,
  matches: readonly RegExpExecArray[],
  rewrite: (match: RegExpExecArray) => string,
): string {
  const parts: string[] = [];
  let end = 0;

  for (const match of matches) {
    if (match.index < end) throw new Error("置き換える範囲が、重なっているか、順に並んでいません");

    parts.push(data.slice(end, match.index), rewrite(match));
    end = match.index + match[0].length;
  }

  return parts.join("") + data.slice(end);
}

/**
 * 文字位置が何行目にあたるかを返す。
 *
 * @param data - 内容
 * @param index - 文字位置
 * @returns 1 始まりの行番号
 */
export function lineNumberAt(data: string, index: number): number {
  return data.slice(0, index).split("\n").length;
}
