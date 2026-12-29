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
} from "yaml";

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
  /** 値を読めない理由が決まっているときの、書いた人への直し方。 */
  readonly advice?: string;
};

/** 別の場所のマッピングを、その場へ取り込むキーの綴り。 */
const MERGE_SPELLING = "<<";

const TAGGED_MERGE_ADVICE =
  "<< にタグを付けず、そのまま書いてください。取り込みではなく名前なら、引用符で囲んでください";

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

/** その場所に書かれた値が、参照であること。 */
export const REFERENCE = "reference";

/**
 * YAML の、ある場所に置かれるものの形。並びの中身は、並びと同じ形として読む。
 *
 * キーの意味は、名前だけでは決まらない。同じ `networks` でも、設定の項目のこともあれば、利用者が
 * サービスに付けた名前のこともある。どの場所のキーかで読み分ける。
 */
export type YamlShape =
  | typeof REFERENCE
  | {
      /** 直下のキーが、定義の決めた項目である。 */
      readonly kind: "keys";
      /** 項目ごとの中身の形。`null` の中に参照は無い。書かれていない項目は、参照があるかを決められない。 */
      readonly keys: ReadonlyMap<string, YamlShape | null>;
    }
  | {
      /** 直下のキーが、利用者の付けた名前である。 */
      readonly kind: "names";
      /** 名前ごとの中身の形。 */
      readonly each: YamlShape;
    };

/** どのキーを、どこから集めるか。 */
export type YamlQuery = {
  /** 集めるキー。 */
  readonly key: string;
  /** どの場所にも書ける、読まれない項目か。その中は見ない。 */
  readonly isExtension: (name: string) => boolean;
  /** 文書全体の形。 */
  readonly root: YamlShape;
};

/**
 * 直下のキーが、定義の決めた項目である場所の形を作る。
 *
 * @param keys - 項目ごとの中身の形。`null` の中に参照は無い
 * @returns 形
 */
export function keysOf(keys: Readonly<Record<string, YamlShape | null>>): YamlShape {
  return { kind: "keys", keys: new Map(Object.entries(keys)) };
}

/**
 * 直下のキーが、利用者の付けた名前である場所の形を作る。
 *
 * @param each - 名前ごとの中身の形
 * @returns 形
 */
export function namesOf(each: YamlShape): YamlShape {
  return { kind: "names", each };
}

/** 項目を知らない場所の形。 */
const UNKNOWN: YamlShape = keysOf({});

/** 見る node と、それが置かれた場所の形。参照の無い場所なら `null`。 */
type Place = {
  readonly node: unknown;
  readonly shape: YamlShape | null;
};

/** 集めるキー 1 つと、そこが参照の場所か。 */
type Found = {
  readonly key: unknown;
  readonly value: unknown;
  /** 参照の場所なら `reference`、参照の無い場所なら `ignored`、決められなければ `unknown`。 */
  readonly use: "reference" | "ignored" | "unknown";
};

/**
 * 指定したキーに書かれた値を、書き方を問わずに集める。
 *
 * @remarks
 * 参照の場所に書かれた値と、参照の場所か決められない値（`misplaced`）を返します。参照の無い場所に
 * 書かれた値は返しません。1 つの定義が違う場所の両方から使われ、参照かどうかが食い違うときは、
 * 決められない値とします。
 *
 * YAML として読めなければ、その位置を値の読めない 1 件として返します。0 件に寄せると、壊れた定義が
 * 「参照なし」として通ります。文字列でない値も、読めない値として返します。
 *
 * alias と `<<` は、使われた場所でたどります。見ない場所に置かれた定義も、外から取り込まれれば
 * 参照になるためです。`<<` の優先順位は見ず、上書きされて使われない値も返します。優先順位を
 * 読み違えて、使われる値を落とすより安全です。
 *
 * @param source - YAML の本文
 * @param query - 集めるキーと、文書の形
 * @returns 値。行の順
 */
export function yamlValues(source: string, query: YamlQuery): YamlValue[] {
  const { doc, lineCounter, broken } = readYaml(source);

  if (broken !== undefined) {
    const { line } = lineCounter.linePos(broken.offset);

    return [{ line, value: undefined, misplaced: false, ...broken }];
  }

  const uses = new Map<unknown, Set<Found["use"]>>();
  const values = new Map<unknown, unknown>();

  for (const { key, value, use } of foundIn(doc, query)) {
    uses.set(key, (uses.get(key) ?? new Set()).add(use));
    values.set(key, value);
  }

  return [...uses]
    .filter(([, kinds]) => kinds.size > 1 || !kinds.has("ignored"))
    .map(([key, kinds]) => ({
      line: lineOfNode(lineCounter, key),
      offset: offsetOfNode(key),
      value: textOf(values.get(key)),
      misplaced: kinds.size > 1 || kinds.has("unknown"),
    }))
    .sort((a, b) => a.offset - b.offset);
}

/**
 * 定義を根からたどり、集めるキーを、使われた場所ごとに並べる。
 *
 * @param doc - 読んだ文書
 * @param query - 集めるキーと、文書の形
 * @returns 見つけたキー。同じキーが、違う場所の分だけ並びうる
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
    found.push(...keysNamed(doc, { node, shape }, query.key));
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
    broken: parseError === undefined ? unusableAt(doc) : { offset: parseError.pos[0] },
  };
}

/**
 * 構文は正しくても値へ直せない書き方のうち、最初のものを返す。
 *
 * @remarks
 * 指す先の無い alias と、マッピングでないものを取り込む `<<` です。読み手は構文の誤りに数えませんが、
 * この定義を使う側は読めません。タグの付いた `<<` も含めます。取り込みか、ただの名前かが、読み手に
 * よって分かれるためです。
 *
 * @param doc - 読んだ文書
 * @returns 読めない所。無ければ `undefined`
 */
function unusableAt(doc: Document): Broken | undefined {
  let broken: Broken | undefined;
  const stopAt = (node: unknown, advice?: string) => {
    broken = { offset: offsetOfNode(node), ...(advice !== undefined && { advice }) };

    return visit.BREAK;
  };

  visit(doc, {
    Alias: (_, alias) => (alias.resolve(doc) === undefined ? stopAt(alias) : undefined),
    Pair: (_, { key, value }) => {
      if (isTaggedMerge(key)) return stopAt(key, TAGGED_MERGE_ADVICE);

      return isMergeKey(key) && !isMergeable(doc, value) ? stopAt(key) : undefined;
    },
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
 * マッピングの直下から、集めるキーを取り出す。
 *
 * @param doc - node を持つ定義
 * @param place - 見る場所
 * @param name - 集めるキー
 * @returns 見つけたキー。利用者がマッピングや並びに付けた名前は含まない
 */
function keysNamed(doc: Document, { node, shape }: Place, name: string): Found[] {
  if (!isMap(node)) return [];

  return node.items
    .filter(({ key }) => keyName(resolveAlias(doc, key)) === name)
    .map(({ key, value }) => ({
      key,
      value: resolveAlias(doc, value),
      use: useOf(shapeUnder(shape, name)),
    }))
    .filter(({ value }) => !isNames(shape) || !isCollection(value));
}

/**
 * 集めるキーの中身の形から、そこが参照の場所かを決める。
 *
 * @param shape - 中身の形
 * @returns 参照の場所か
 */
function useOf(shape: YamlShape | null): Found["use"] {
  if (shape === null) return "ignored";

  return shape === REFERENCE ? "reference" : "unknown";
}

/**
 * 直下のキーが、利用者の付けた名前である場所か。
 *
 * @param shape - 場所の形
 * @returns 名前の場所なら真
 */
function isNames(shape: YamlShape | null): boolean {
  return shape !== null && shape !== REFERENCE && shape.kind === "names";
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
 * キーの中身の形を返す。
 *
 * @param shape - キーが置かれた場所の形
 * @param name - キーの名前
 * @returns 中身の形。参照の無い場所なら `null`
 */
function shapeUnder(shape: YamlShape | null, name: string): YamlShape | null {
  if (shape === null) return null;
  if (shape === REFERENCE) return UNKNOWN;
  if (shape.kind === "names") return shape.each;

  const child = shape.keys.get(name);

  return child === undefined ? UNKNOWN : child;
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
 * 文字列になるためです。タグの付いた `<<` は {@link unusableAt} が先に落とすので、ここには来ません。
 *
 * @param key - キーの node
 * @returns 取り込むなら真
 */
function isMergeKey(key: unknown): boolean {
  return isScalar(key) && key.source === MERGE_SPELLING && key.type === Scalar.PLAIN;
}

/**
 * タグの付いた `<<` か。
 *
 * @param key - キーの node
 * @returns 綴りが `<<` で、タグが付いていれば真
 */
function isTaggedMerge(key: unknown): boolean {
  return isScalar(key) && key.source === MERGE_SPELLING && key.tag !== undefined;
}

/** 文字列であることを明示するタグ。 */
const STRING_TAG = "tag:yaml.org,2002:str";

/**
 * 値を文字列として読む。
 *
 * @remarks
 * 文字列でない型のタグが付いた値も、読み手は文字列のまま返すことがあります。使う側がどう読むかを
 * 決められないので、文字列とは読みません。
 *
 * @param node - 値の node
 * @returns 文字列。文字列と決められなければ undefined
 */
function textOf(node: unknown): string | undefined {
  if (!isScalar(node) || typeof node.value !== "string") return undefined;

  return node.tag === undefined || node.tag === STRING_TAG ? node.value : undefined;
}
