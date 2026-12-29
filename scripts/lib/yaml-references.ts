// YAML に書かれた参照と、書き換えられる記法だけを読む行のパターンとの突き合わせ。
//
// 固定の検査・採取・書き換えは、同じ行を参照と見なければならない。行のパターンだけで採ると、環境変数の
// 値やスクリプトの本文まで参照として書き換わる。
import type { YamlValue } from "./yaml-values.js";

/** 突き合わせた結果。 */
export type ReferenceReading = {
  /** パターンの一致のうち、同じ行に同じ値の参照があるもの。書かれた順。 */
  readonly read: readonly RegExpExecArray[];
  /** 参照のうち、パターンが同じ行から同じ値を読めていないもの。 */
  readonly unread: readonly YamlValue[];
};

/**
 * 行のパターンの一致を、YAML として読んだ参照と突き合わせる。
 *
 * @param data - 対象ファイルの内容
 * @param pattern - 参照の行を捕まえる、`g` 付きのパターン
 * @param references - YAML として読んだ参照
 * @param textOf - 一致から、YAML の値に当たる文字列を組む。固定できない値なら `undefined` を返す
 * @returns 読めた一致と、読めていない参照
 */
export function readReferences(
  data: string,
  pattern: RegExp,
  references: readonly YamlValue[],
  textOf: (match: RegExpExecArray) => string | undefined,
): ReferenceReading {
  const written = new Set(references.map(({ line, value }) => placeOf(line, value)));
  const found = [...data.matchAll(pattern)].map((match) => ({
    match,
    place: placeOf(lineNumberAt(data, match.index), textOf(match)),
  }));
  const read = found.filter(({ place }) => place !== undefined && written.has(place));
  const readPlaces = new Set(read.map(({ place }) => place));

  return {
    read: read.map(({ match }) => match),
    unread: references.filter(({ line, value }) => !readPlaces.has(placeOf(line, value))),
  };
}

/**
 * 一致した範囲だけを置き換えた内容を返す。
 *
 * @param data - 対象ファイルの内容
 * @param matches - 置き換える一致。書かれた順
 * @param rewrite - 一致に代わる文字列を返す
 * @returns 置き換えた内容
 */
export function rewriteMatches(
  data: string,
  matches: readonly RegExpExecArray[],
  rewrite: (match: RegExpExecArray) => string,
): string {
  const parts: string[] = [];
  let end = 0;

  for (const match of matches) {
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

/**
 * 行と値の組を、比べられる 1 つの文字列にする。
 *
 * @param line - 行番号
 * @param value - 値
 * @returns 行と値の組。値が無ければ `undefined`
 */
function placeOf(line: number, value: string | undefined): string | undefined {
  return value === undefined ? undefined : `${line}:${value}`;
}
