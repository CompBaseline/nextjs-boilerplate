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
  Scalar,
  visit,
  type YAMLMap,
} from "yaml";

import {
  HARMLESS,
  isLeaf,
  isNames,
  shapeUnder,
  type YamlShape,
  type YamlVerdict,
} from "./yaml-shapes.js";
import { refusedAt } from "./yaml-source.js";

/** あるキーに書かれた値 1 つ。 */
export type YamlValue = {
  /** キーのある行（1 始まり）。 */
  readonly line: number;
  /** キーが始まる文字位置（0 始まり）。 */
  readonly offset: number;
  /** 値。文字列として読めなければ `undefined` */
  readonly value: string | undefined;
  /** 参照の場所と決まっていない所に書かれているか。値が読めても、参照かどうかは分からない。 */
  readonly misplaced: boolean;
  /** 参照の書き方の名前。参照と決まっていなければ `undefined` */
  readonly notation?: string | undefined;
  /** 値を読めないか、書いてはいけない理由が決まっているときの、書いた人への直し方。 */
  readonly advice?: string | undefined;
};

/** 別の場所のマッピングを、その場へ取り込むキーの綴り。 */
const MERGE_SPELLING = "<<";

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

/** 何を、どこから集めるか。 */
export type YamlQuery = {
  /** 知らない場所に書かれていれば、参照かどうかを決められないと示すキー。 */
  readonly key: string;
  /** どの場所にも書ける、読まれない項目か。その中は見ない。 */
  readonly isExtension: (name: string) => boolean;
  /** 文書全体の形。 */
  readonly root: YamlShape;
};

/** 見る node と、それが置かれた場所の形。参照の無い場所なら `null`。 */
type Place = {
  readonly node: unknown;
  readonly shape: YamlShape | null;
};

/** 場所に書かれたものの読み方。`undecided` は、参照の場所か決められないこと。 */
type Use = YamlVerdict | { readonly kind: "undecided" };

const UNDECIDED: Use = { kind: "undecided" };

/** 場所に書かれたもの 1 つ。 */
type Entry = {
  /** 位置を示す node。マッピングの中ならキー、並びの中なら要素。 */
  readonly key: unknown;
  readonly name: string;
  readonly value: unknown;
  /** 値の置かれた場所の形。 */
  readonly shape: YamlShape | null;
};

/** 読んだもの 1 つと、その読み方。 */
type Found = Pick<Entry, "key" | "value"> & { readonly use: Use };

/**
 * 参照と、書いてはいけないものを、書き方を問わずに集める。
 *
 * @remarks
 * 参照の場所に書かれた値と、参照の場所か決められない値（`misplaced`）を返します。参照の無い場所に
 * 書かれた値は返しません。1 つの定義が違う場所の両方から使われ、参照かどうかが食い違うときは、
 * 決められない値とします。書いてはいけない場所のものは、値の読めない 1 件として、直し方を添えて返します。
 *
 * YAML として読めなければ、その位置を値の読めない 1 件として返します。0 件に寄せると、壊れた定義が
 * 「参照なし」として通ります。文字列でない値も、読めない値として返します。
 *
 * 読み手によって読み方が分かれる書き方（{@link refusedAt}）が 1 つでもあれば、その位置を同じように
 * 返します。使う側と読み違えると、参照を見落とすためです。
 *
 * alias と `<<` は、使われた場所でたどります。見ない場所に置かれた定義も、外から取り込まれれば
 * 参照になるためです。`<<` の優先順位は見ず、上書きされて使われない値も返します。優先順位を
 * 読み違えて、使われる値を落とすより安全です。
 *
 * @param source - YAML の本文
 * @param query - 集めるものと、文書の形
 * @returns 値。行の順
 */
export function yamlValues(source: string, query: YamlQuery): YamlValue[] {
  const { doc, lineCounter, broken } = readYaml(source);

  if (broken !== undefined) {
    const { line } = lineCounter.linePos(broken.offset);

    return [{ line, value: undefined, misplaced: false, ...broken }];
  }

  const uses = new Map<unknown, Found>();

  for (const found of foundIn(doc, query)) {
    const known = uses.get(found.key);
    uses.set(
      found.key,
      known === undefined ? found : { ...known, use: merged(known.use, found.use) },
    );
  }

  return [...uses.values()]
    .filter(({ use }) => use.kind !== "harmless")
    .map(({ key, value, use }) => ({
      line: lineOfNode(lineCounter, key),
      offset: offsetOfNode(key),
      value: use.kind === "refused" ? undefined : textOf(value),
      misplaced: use.kind === "undecided",
      notation: notationOf(use),
      advice: use.kind === "refused" ? use.advice : undefined,
    }))
    .sort((a, b) => a.offset - b.offset);
}

/**
 * 同じものが違う場所の両方で使われたときの、読み方を決める。
 *
 * @param one - 片方の場所での読み方
 * @param other - もう片方の場所での読み方
 * @returns どちらかで書いてはいけないなら、その読み方。食い違えば、決められないこと
 */
function merged(one: Use, other: Use): Use {
  if (one.kind === "refused") return one;
  if (other.kind === "refused") return other;

  return one.kind === other.kind && notationOf(one) === notationOf(other) ? one : UNDECIDED;
}

/**
 * 参照の書き方の名前を返す。
 *
 * @param use - 読み方
 * @returns 名前。参照でなければ `undefined`
 */
function notationOf(use: Use): string | undefined {
  return use.kind === "reference" ? use.notation : undefined;
}

/**
 * 定義を根からたどり、書かれたものの読み方を、使われた場所ごとに並べる。
 *
 * @param doc - 読んだ文書
 * @param query - 集めるものと、文書の形
 * @returns 読んだもの。同じものが、違う場所の分だけ並びうる
 */
function foundIn(doc: Document, query: YamlQuery): Found[] {
  const found: Found[] = [];
  const seen = new Map<unknown, Set<YamlShape | null>>();
  const places: Place[] = [{ node: doc.contents, shape: query.root }];

  for (const place of places) {
    const node = resolveAlias(doc, place.node);
    const { shape } = place;
    const shapes = seen.get(node) ?? new Set();

    if (shapes.has(shape)) continue;

    seen.set(node, shapes.add(shape));
    found.push(...usesIn(doc, { node, shape }, query.key));
    places.push(...placesUnder(doc, { node, shape }, query));
  }

  return found;
}

/** 定義の中の、読めなかった所。文字位置（0 始まり）と、決まっていれば直し方。 */
type Broken = Pick<YamlValue, "offset" | "advice">;

/**
 * YAML を、行番号を引ける形で読む。
 *
 * @param source - YAML の本文
 * @returns 文書と行数え器、最初に読めなかった所
 */
function readYaml(source: string): {
  doc: Document;
  lineCounter: LineCounter;
  broken: Broken | undefined;
} {
  const lineCounter = new LineCounter();
  const doc = parseDocument(source, { lineCounter });
  const [parseError] = doc.errors;

  return {
    doc,
    lineCounter,
    broken:
      refusedAt(source) ??
      (parseError === undefined ? unusableAt(doc) : { offset: parseError.pos[0] }),
  };
}

/**
 * 構文は正しくても値へ直せない書き方のうち、最初のものを返す。
 *
 * @remarks
 * 指す先の無い alias と、マッピングでないものを取り込む `<<` です。読み手は構文の誤りに数えませんが、
 * この定義を使う側は読めません。
 *
 * @param doc - 読んだ文書
 * @returns 読めない所。無ければ `undefined`
 */
function unusableAt(doc: Document): Broken | undefined {
  let broken: Broken | undefined;
  const stopAt = (node: unknown) => {
    broken = { offset: offsetOfNode(node) };

    return visit.BREAK;
  };

  visit(doc, {
    Alias: (_, alias) => (alias.resolve(doc) === undefined ? stopAt(alias) : undefined),
    Pair: (_, { key, value }) =>
      isMergeKey(key) && !isMergeable(doc, value) ? stopAt(key) : undefined,
  });

  return broken;
}

/**
 * `<<` で取り込める値か。
 *
 * @param doc - 値を持つ定義
 * @param value - `<<` の値
 * @returns マッピングか、マッピングの並びなら真
 */
function isMergeable(doc: Document, value: unknown): boolean {
  const target = resolveAlias(doc, value);
  const sources = isSeq(target) ? target.items : [target];

  return sources.every((source) => isMap(resolveAlias(doc, source)));
}

/**
 * マッピングか並びの直下に書かれたものを並べる。
 *
 * @param doc - node を持つ定義
 * @param place - 見る場所
 * @returns 書かれたもの。取り込む `<<` は含まない
 */
function entriesOf(doc: Document, { node, shape }: Place): Entry[] {
  if (isSeq(node)) {
    return node.items.map((item) => ({
      key: item,
      name: "",
      value: resolveAlias(doc, item),
      shape,
    }));
  }
  if (!isMap(node)) return [];

  return node.items
    .filter(({ key }) => !isMergeKey(key))
    .map(({ key, value }) => {
      const name = keyName(resolveAlias(doc, key));

      return { key, name, value: resolveAlias(doc, value), shape: shapeUnder(shape, name) };
    });
}

/**
 * 書かれたものを、場所の形に沿って読む。
 *
 * @param doc - node を持つ定義
 * @param place - 見る場所
 * @param key - 知らない場所に書かれていれば、決められないと示すキー
 * @returns 読んだもの
 */
function usesIn(doc: Document, place: Place, key: string): Found[] {
  // 値の場所に並びが書かれていれば、並びのまま 1 件と数えてある。
  if (isSeq(place.node) && isLeaf(place.shape)) return [];

  return entriesOf(doc, place).map((entry) => ({
    key: entry.key,
    value: entry.value,
    use: verdictOn(doc, entry) ?? verdictByName(entry, isNames(place.shape), key),
  }));
}

/**
 * 場所の形が決めた読み方で読む。
 *
 * @param doc - node を持つ定義
 * @param entry - 書かれたもの
 * @returns 読み方。その場所に決まった読み方が無ければ `undefined`
 */
function verdictOn(doc: Document, { name, value, shape }: Entry): YamlVerdict | undefined {
  if (shape === null) return undefined;
  if (isLeaf(shape)) return shape({ name, value: textOf(value), plain: plainOf(value) });
  if (isMap(value)) return shape.kind === "keys" ? shape.mapping?.(textsIn(doc, value)) : undefined;
  if (!isScalar(value) || value.value === null) return undefined;

  return shape.scalar?.({ name, value: textOf(value), plain: plainOf(value) });
}

/**
 * マッピングの直下のキーと値を、文字列で並べる。
 *
 * @param doc - node を持つ定義
 * @param node - マッピング
 * @returns キーと、文字列として読んだ値。`<<` は取り込まずに、そのままキーとする
 */
function textsIn(doc: Document, node: YAMLMap): ReadonlyMap<string, string | undefined> {
  return new Map(
    node.items.map(({ key, value }) => [
      keyName(resolveAlias(doc, key)),
      textOf(resolveAlias(doc, value)),
    ]),
  );
}

/**
 * 決まった読み方の無い場所に書かれたものを、キーの名前から読む。
 *
 * @remarks
 * 読むところの無いものも、参照ではないと答えます。同じものが参照の場所でも使われていれば、
 * 食い違いとして分かるようにするためです。
 *
 * @param entry - 書かれたもの
 * @param isNamed - キーが、利用者の付けた名前か
 * @param key - 知らない場所に書かれていれば、決められないと示すキー
 * @returns 読み方
 */
function verdictByName({ name, value, shape }: Entry, isNamed: boolean, key: string): Use {
  if (shape === null || name !== key) return HARMLESS;

  return isNamed && isCollection(value) ? HARMLESS : UNDECIDED;
}

/**
 * 読まれない項目を置ける場所か。
 *
 * @remarks
 * 参照の無い場所では、利用者の付けた名前が並ぶことがあり、読まれない項目と見分けられません。中を見て、
 * 同じ定義が参照の場所でも使われていないかを確かめます。
 *
 * @param shape - 場所の形
 * @returns 項目の並ぶ場所なら真
 */
function hasExtensions(shape: YamlShape | null): boolean {
  return shape !== null && !isNames(shape);
}

/**
 * 次に見る場所を並べる。
 *
 * @param doc - node を持つ定義
 * @param place - いま見ている場所
 * @param query - 読まれない項目の見分け方
 * @returns 直下の場所。項目の並ぶ場所の、読まれない項目は含まない
 */
function placesUnder(doc: Document, { node, shape }: Place, query: YamlQuery): Place[] {
  if (isSeq(node)) return node.items.map((item) => ({ node: item, shape }));
  if (!isMap(node)) return [];

  return node.items
    .map(({ key, value }) => ({ key, name: keyName(resolveAlias(doc, key)), value }))
    .filter(({ name }) => !hasExtensions(shape) || !query.isExtension(name))
    .map(({ key, name, value }) => ({
      node: value,
      shape: isMergeKey(key) ? shape : shapeUnder(shape, name),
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
 * 書かれた綴りで読みます。値で読むと、YAML の版によって `on` が真偽値に、`<<` が Symbol になり、
 * 同じ名前と分かりません。
 *
 * @param key - キーの node
 * @returns 名前。マッピングや並びがキーなら空文字
 */
function keyName(key: unknown): string {
  return isScalar(key) ? String(key.source) : "";
}

/**
 * 別の場所のマッピングを、その場へ取り込む `<<` か。
 *
 * @remarks
 * 引用符の付いた `<<` は、ただの名前です。値の型では見分けません。YAML の版によって、取り込む `<<` も
 * 文字列になるためです。
 *
 * @param key - キーの node
 * @returns 取り込むなら真
 */
function isMergeKey(key: unknown): boolean {
  return isScalar(key) && key.source === MERGE_SPELLING && key.type === Scalar.PLAIN;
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

/**
 * 引用符の無い値の、書かれた綴りを返す。
 *
 * @param node - 値の node
 * @returns 綴り。引用符があるか、マッピングや並びなら `undefined`
 */
function plainOf(node: unknown): string | undefined {
  return isScalar(node) && node.type === Scalar.PLAIN ? node.source : undefined;
}
