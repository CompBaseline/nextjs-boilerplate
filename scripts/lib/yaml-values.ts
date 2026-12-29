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

/**
 * YAML の、ある場所に置かれるものの形。並びの中身は、並びと同じ形として読む。
 *
 * キーの意味は、名前だけでは決まらない。同じ `networks` でも、設定の項目のこともあれば、利用者が
 * サービスに付けた名前のこともある。どの場所のキーかで読み分ける。
 */
export type YamlShape =
  | {
      /** 直下のキーが、定義の決めた項目である。 */
      readonly kind: "keys";
      /** 項目ごとの中身の形。`null` は中を見ない。書かれていない項目は、形を知らないまま中を見る。 */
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
 * @param keys - 項目ごとの中身の形。`null` は中を見ない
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

/** 別の場所のマッピングを、その場へ取り込むキー。 */
const MERGE_KEY = "<<";

/** 見る node と、それが置かれた場所の形。 */
type Place = {
  readonly node: unknown;
  readonly shape: YamlShape;
};

/**
 * 指定したキーに書かれた値を、書き方を問わずに集める。
 *
 * @remarks
 * YAML として読めなければ、その位置を値の読めない 1 件として返します。0 件に寄せると、壊れた定義が
 * 「参照なし」として通ります。文字列でない値も、読めない値として返します。ただし、利用者の付けた名前が
 * 集めるキーと同じで、値がマッピングや並びなら、値には数えず中だけを見ます。
 *
 * alias と `<<` は、使われた場所でたどります。見ない場所に置かれた定義も、外から取り込まれれば
 * 参照になるためです。`<<` の優先順位は見ず、上書きされて使われない値も返します。
 *
 * @param source - YAML の本文
 * @param query - 集めるキーと、文書の形
 * @returns 値。行の順
 */
export function yamlValues(source: string, query: YamlQuery): YamlValue[] {
  const { doc, lineCounter, errorAt } = readYaml(source);

  if (errorAt !== undefined) {
    return [{ line: lineCounter.linePos(errorAt).line, offset: errorAt, value: undefined }];
  }

  const values = new Map<unknown, YamlValue>();
  const seen = new Map<unknown, Set<YamlShape>>();
  const places: Place[] = [{ node: doc.contents, shape: query.root }];

  for (const place of places) {
    const node = resolveAlias(doc, place.node);
    const { shape } = place;
    const shapes = seen.get(node) ?? new Set();

    if (shapes.has(shape)) continue;

    seen.set(node, shapes.add(shape));

    for (const [key, target] of pairsNamed(doc, { node, shape }, query.key)) {
      values.set(key, {
        line: lineOfNode(lineCounter, key),
        offset: offsetOfNode(key),
        value: textOf(target),
      });
    }
    places.push(...placesUnder(doc, { node, shape }, query));
  }

  return [...values.values()].sort((a, b) => a.line - b.line);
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
  { node, shape }: Place,
  name: string,
): (readonly [unknown, unknown])[] {
  if (!isMap(node)) return [];

  return node.items
    .filter(({ key }) => keyName(resolveAlias(doc, key)) === name)
    .map(({ key, value }) => [key, resolveAlias(doc, value)] as const)
    .filter(([, value]) => shape.kind === "keys" || !isCollection(value));
}

/**
 * 次に見る場所を並べる。
 *
 * @param doc - node を持つ定義
 * @param place - いま見ている場所
 * @param query - 読まれない項目の見分け方
 * @returns 直下の場所。中を見ない項目は含まない
 */
function placesUnder(doc: Document, { node, shape }: Place, query: YamlQuery): Place[] {
  if (isSeq(node)) return node.items.map((item) => ({ node: item, shape }));
  if (!isMap(node)) return [];

  return node.items.flatMap(({ key, value }) => {
    const child = shapeUnder(shape, keyName(resolveAlias(doc, key)), query);

    return child === null ? [] : [{ node: value, shape: child }];
  });
}

/**
 * キーの中身の形を返す。
 *
 * @param shape - キーが置かれた場所の形
 * @param name - キーの名前
 * @param query - 読まれない項目の見分け方
 * @returns 中身の形。中を見なければ `null`
 */
function shapeUnder(shape: YamlShape, name: string, query: YamlQuery): YamlShape | null {
  if (name === MERGE_KEY) return shape;
  if (shape.kind === "names") return shape.each;
  if (query.isExtension(name)) return null;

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
