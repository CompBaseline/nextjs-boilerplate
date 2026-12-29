// YAML の、どの場所に何が書かれるかの形。
//
// キーの意味は、名前だけでは決まらない。同じ `networks` でも、設定の項目のこともあれば、利用者が
// サービスに付けた名前のこともある。どの場所のキーかで読み分ける。

/** 場所に書かれたもの 1 つ。 */
export type YamlEntry = {
  /** 書かれた綴りのままのキー。並びの要素なら空文字。 */
  readonly name: string;
  /** 値。文字列として読めなければ `undefined` */
  readonly value: string | undefined;
  /** 引用符の無い値の、書かれた綴り。引用符があるか、マッピングや並びなら `undefined` */
  readonly plain: string | undefined;
};

/** 場所に書かれたものを、何と読むか。 */
export type YamlVerdict =
  | {
      /** 参照。 */
      readonly kind: "reference";
      /** 参照の書き方の名前。同じ書き方の行のパターンとだけ突き合わせる。 */
      readonly notation: string;
    }
  | {
      /** 参照ではない。 */
      readonly kind: "harmless";
    }
  | {
      /** 書いてはいけない。 */
      readonly kind: "refused";
      /** 書いた人への直し方。 */
      readonly advice: string;
    };

/** 1 つの場所に書かれたものの読み方。見るのは、その項目だけで、隣の項目は見ない。 */
export type YamlLeaf = (entry: YamlEntry) => YamlVerdict;

/**
 * マッピング全体の読み方。項目の組み合わせで決まる場所にだけ使う。
 *
 * 渡るのは、直下に書かれたキーと、その値。値は、文字列として読めなければ `undefined`。取り込む `<<` も
 * キーとして渡り、取り込まれる側の項目は渡らない。
 */
export type YamlMappingLeaf = (values: ReadonlyMap<string, string | undefined>) => YamlVerdict;

/**
 * YAML の、ある場所に置かれるものの形。並びの中身は、並びと同じ形として読む。
 *
 * マッピングの形の `scalar` は、マッピングの代わりに 1 つの値が書かれたときの読み方。無ければ、値は
 * 参照ではないとみなす。
 */
export type YamlShape =
  | YamlLeaf
  | {
      /** 直下のキーが、定義の決めた項目である。 */
      readonly kind: "keys";
      /** 項目ごとの中身の形。`null` の中に参照は無い。書かれていない項目は、参照があるかを決められない。 */
      readonly keys: ReadonlyMap<string, YamlShape | null>;
      readonly scalar: YamlLeaf | undefined;
      /** マッピング全体の読み方。無ければ、項目ごとにだけ読む。 */
      readonly mapping: YamlMappingLeaf | undefined;
    }
  | {
      /** 直下のキーが、利用者の付けた名前である。 */
      readonly kind: "names";
      /** 名前ごとの中身の形。 */
      readonly each: YamlShape;
      readonly scalar: YamlLeaf | undefined;
    };

/** 参照ではないこと。 */
export const HARMLESS: YamlVerdict = { kind: "harmless" };

/**
 * 直下のキーが、定義の決めた項目である場所の形を作る。
 *
 * @param keys - 項目ごとの中身の形。`null` の中に参照は無い
 * @param scalar - マッピングの代わりに 1 つの値が書かれたときの読み方
 * @param mapping - マッピング全体の読み方。項目ごとの読み方に足して使う
 * @returns 形
 */
export function keysOf(
  keys: Readonly<Record<string, YamlShape | null>>,
  scalar?: YamlLeaf,
  mapping?: YamlMappingLeaf,
): YamlShape {
  return { kind: "keys", keys: new Map(Object.entries(keys)), scalar, mapping };
}

/**
 * 直下のキーが、利用者の付けた名前である場所の形を作る。
 *
 * @param each - 名前ごとの中身の形
 * @param scalar - マッピングの代わりに 1 つの値が書かれたときの読み方
 * @returns 形
 */
export function namesOf(each: YamlShape, scalar?: YamlLeaf): YamlShape {
  return { kind: "names", each, scalar };
}

/**
 * 何が書かれていても、参照と読む場所を作る。
 *
 * @param notation - 参照の書き方の名前
 * @returns 読み方
 */
export function referenceIn(notation: string): YamlLeaf {
  return () => ({ kind: "reference", notation });
}

/**
 * 何が書かれていても、書いてはいけないと読む場所を作る。
 *
 * @param advice - 書いた人への直し方
 * @returns 読み方
 */
export function refusedWith(advice: string): YamlLeaf {
  return () => ({ kind: "refused", advice });
}

/** 項目を知らない場所の形。 */
const UNKNOWN: YamlShape = keysOf({});

/**
 * キーの中身の形を返す。
 *
 * @param shape - キーが置かれた場所の形
 * @param name - キーの名前
 * @returns 中身の形。参照の無い場所なら `null`
 */
export function shapeUnder(shape: YamlShape | null, name: string): YamlShape | null {
  if (shape === null) return null;
  if (isLeaf(shape)) return UNKNOWN;
  if (shape.kind === "names") return shape.each;

  const child = shape.keys.get(name);

  return child === undefined ? UNKNOWN : child;
}

/**
 * 値を 1 つだけ書く場所か。
 *
 * @param shape - 場所の形
 * @returns 値の場所なら真
 */
export function isLeaf(shape: YamlShape | null): shape is YamlLeaf {
  return typeof shape === "function";
}

/**
 * 直下のキーが、利用者の付けた名前である場所か。
 *
 * @param shape - 場所の形
 * @returns 名前の場所なら真
 */
export function isNames(shape: YamlShape | null): boolean {
  return shape !== null && !isLeaf(shape) && shape.kind === "names";
}
