// YAML のどこかに書かれた、あるキーの値を行番号付きで集める。
//
// 参照の検査は、書き換えられる記法だけを読む行のパターンと、ここが返す値とを突き合わせる。パターンの
// 側だけを見ると、引用符・flow mapping・alias のような別の書き方が「参照なし」に見える。
import {
  type Document,
  isAlias,
  isCollection,
  isMap,
  isNode,
  isScalar,
  isSeq,
  LineCounter,
  parseDocument,
  visit,
} from "yaml";

/** あるキーに書かれた値 1 つ。 */
export type YamlValue = {
  /** キーのある行（1 始まり）。 */
  readonly line: number;
  /** キーが始まる文字位置（0 始まり）。 */
  readonly offset: number;
  /** 値。文字列として読めなければ `undefined` */
  readonly value: string | undefined;
};

/**
 * ノードが始まる行を返す。
 *
 * @param lineCounter - その文書を読むときに渡した行数え器
 * @param node - 行を知りたいノード
 * @returns 行番号（1 始まり）
 * @throws ノードが、読んだ文書の中に位置を持たないとき
 */
export function lineOfNode(lineCounter: LineCounter, node: unknown): number {
  return lineCounter.linePos(offsetOfNode(node)).line;
}

/**
 * ノードが始まる文字位置を返す。
 *
 * @param node - 位置を知りたいノード
 * @returns 文字位置（0 始まり）
 * @throws ノードが、読んだ文書の中に位置を持たないとき
 */
function offsetOfNode(node: unknown): number {
  if (!isNode(node) || node.range == null) throw new Error("YAML のノードが位置を持ちません");

  return node.range[0];
}

/** どのキーを、どこを除いて集めるか。 */
export type YamlQuery = {
  /** 集めるキー。 */
  readonly key: string;
  /** 中のキーを利用者が決めるマッピングのキーか。その中は見ない。 */
  readonly freeForm: (name: string) => boolean;
  /** 直下のキーが利用者の付けた名前になるマッピングのキーか。`freeForm` と同じ名前でも中を見る。 */
  readonly named: (name: string) => boolean;
};

/** 別の場所のマッピングを、その場へ取り込むキー。 */
const MERGE_KEY = "<<";

/** 見る node と、それが置かれた場所の性質。 */
type Place = {
  readonly node: unknown;
  /** 直下のキーが、利用者の付けた名前か。 */
  readonly named: boolean;
};

/**
 * 指定したキーに書かれた値を、書き方を問わずに集める。
 *
 * @remarks
 * YAML として読めなければ、その位置を値の読めない 1 件として返します。0 件に寄せると、壊れた定義が
 * 「参照なし」として通ります。文字列でない値も、読めない値として返します。ただし `named` の直下で
 * 値がマッピングや並びなら、キーは利用者が付けた名前なので値には数えず、中だけを見ます。
 *
 * alias と `<<` は、使われた場所でたどります。`freeForm` の中に置かれた定義も、外から取り込まれれば
 * 参照になるためです。
 *
 * @param source - YAML の本文
 * @param query - 集めるキーと、除く場所
 * @returns 値。行の順
 */
export function yamlValues(source: string, query: YamlQuery): YamlValue[] {
  const { doc, lineCounter, errorAt } = readYaml(source);

  if (errorAt !== undefined) {
    return [{ line: lineCounter.linePos(errorAt).line, offset: errorAt, value: undefined }];
  }

  const values = new Map<unknown, YamlValue>();
  const seen = { named: new Set<unknown>(), plain: new Set<unknown>() };
  const places: Place[] = [{ node: doc.contents, named: false }];

  for (const place of places) {
    const node = resolveAlias(doc, place.node);
    const visited = place.named ? seen.named : seen.plain;

    if (visited.has(node)) continue;

    visited.add(node);

    for (const [key, target] of pairsNamed(doc, { node, named: place.named }, query.key)) {
      values.set(key, {
        line: lineOfNode(lineCounter, key),
        offset: offsetOfNode(key),
        value: textOf(target),
      });
    }
    places.push(...placesUnder(doc, { node, named: place.named }, query));
  }

  return [...values.values()].sort((a, b) => a.line - b.line);
}

/**
 * YAML として読めない行を返す。指す先の無い alias も、読めないものに数える。
 *
 * @param source - YAML の本文
 * @returns 行番号（1 始まり）。読めれば `undefined`
 */
export function yamlErrorLine(source: string): number | undefined {
  const { lineCounter, errorAt } = readYaml(source);

  return errorAt === undefined ? undefined : lineCounter.linePos(errorAt).line;
}

/**
 * YAML を、行番号を引ける形で読む。
 *
 * @param source - YAML の本文
 * @returns 文書と行数え器、最初に読めなかった文字位置
 */
function readYaml(source: string): {
  doc: Document;
  lineCounter: LineCounter;
  errorAt: number | undefined;
} {
  const lineCounter = new LineCounter();
  const doc = parseDocument(source, { lineCounter });
  const [parseError] = doc.errors;

  return { doc, lineCounter, errorAt: parseError?.pos[0] ?? unresolvedAliasAt(doc) };
}

/**
 * 指す先の無い alias のうち、最初のものの位置を返す。
 *
 * @remarks
 * 指す先の無い alias は構文の誤りに数えられませんが、値へ直せないので、読む側はその定義を使えません。
 *
 * @param doc - 読んだ文書
 * @returns 文字位置（0 始まり）。無ければ `undefined`
 */
function unresolvedAliasAt(doc: Document): number | undefined {
  let at: number | undefined;

  visit(doc, {
    Alias: (_, alias) => {
      if (alias.resolve(doc) !== undefined) return undefined;

      at = offsetOfNode(alias);

      return visit.BREAK;
    },
  });

  return at;
}

/**
 * マッピングの直下から、名前が合う組を取り出す。利用者が付けた名前は除く。
 *
 * @param doc - node を持つ定義
 * @param place - 見る場所
 * @param name - 合わせる名前
 * @returns キーと、alias をたどった値
 */
function pairsNamed(
  doc: Document,
  { node, named }: Place,
  name: string,
): (readonly [unknown, unknown])[] {
  if (!isMap(node)) return [];

  return node.items
    .filter(({ key }) => keyName(resolveAlias(doc, key)) === name)
    .map(({ key, value }) => [key, resolveAlias(doc, value)] as const)
    .filter(([, value]) => !named || !isCollection(value));
}

/**
 * 次に見る場所を並べる。
 *
 * @param doc - node を持つ定義
 * @param place - いま見ている場所
 * @param query - 除く場所
 * @returns 直下の場所。除くマッピングは含まない
 */
function placesUnder(doc: Document, { node, named }: Place, query: YamlQuery): Place[] {
  if (isSeq(node)) return node.items.map((item) => ({ node: item, named }));
  if (!isMap(node)) return [];

  return node.items
    .map(({ key, value }) => ({ name: keyName(resolveAlias(doc, key)), node: value }))
    .filter(({ name }) => named || !query.freeForm(name))
    .map(({ name, node: child }) => ({
      node: child,
      named: name === MERGE_KEY ? named : query.named(name),
    }));
}

/**
 * alias なら指す先を、そうでなければそのまま返す。
 *
 * @param doc - node を持つ定義
 * @param node - YAML の node
 * @returns 指す先。見つからなければ undefined
 */
function resolveAlias(doc: Document, node: unknown): unknown {
  return isAlias(node) ? node.resolve(doc) : node;
}

/**
 * マッピングのキーを名前として読む。
 *
 * @remarks
 * `<<` は、YAML の版やタグの付け方によって文字列でなく Symbol として読まれます。同じ名前に揃えます。
 *
 * @param key - キーの node
 * @returns 名前。マッピングや並びがキーなら空文字
 */
function keyName(key: unknown): string {
  if (!isScalar(key)) return "";

  return typeof key.value === "symbol" ? String(key.value.description) : String(key.value);
}

/**
 * 値を文字列として読む。
 *
 * @param node - 値の node
 * @returns 文字列。文字列でなければ undefined
 */
function textOf(node: unknown): string | undefined {
  return isScalar(node) && typeof node.value === "string" ? node.value : undefined;
}
