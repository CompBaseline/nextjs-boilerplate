// 報告の長さを、上限に収める。
//
// **長さを見積もらない。** 何をどれだけ載せるかの組を変えながら、書き出すファイルの全文を組み、その長さを
// 上限と比べる。部分ごとに後ろの分を見積もって引くと、桁や注記の有無が変わる境目で、見積もりが外れる。

/** 何をどれだけ載せるか。 */
export type Shape = {
  /** 詳しく載せる件数。 */
  readonly details: number;
  /** 詳しく載せない分のうち、名前だけを載せる件数。 */
  readonly names: number;
  /** 記録 1 つに載せる文字数。 */
  readonly log: number;
};

/** 載せる量を決める前の報告。 */
export type Draft = {
  /** 詳しく載せうる件数。 */
  readonly count: number;
  /** 詳しく載せない分の名前を、一覧にできるか。 */
  readonly hasNames: boolean;
  /** 本文を書く。どの量を増やしても、本文は短くならない。ただし、全件を詳しく載せる形は、一覧が付かない分だけ短くなりうる。 */
  readonly write: (shape: Shape) => string;
};

/** 1 つの量だけを増やしていける、形の並び。 */
type Range = {
  readonly most: number;
  readonly at: (amount: number) => Omit<Shape, "log">;
};

/**
 * 載せる形を、多いほうから並べる。
 *
 * @remarks
 * 詳しく載せる分から減らし、名前は最後まで残す。
 *
 * @param draft - 報告
 * @returns 形の並び。前に在るほど多く載せる
 */
function rangesOf({ count, hasNames }: Draft): readonly Range[] {
  const whole: Range = { most: 0, at: () => ({ details: count, names: 0 }) };
  const fewer: Range = {
    most: count - 1,
    at: (details) => ({ details, names: hasNames ? count - details : 0 }),
  };
  const namesOnly: Range = { most: count - 1, at: (names) => ({ details: 0, names }) };

  return hasNames ? [whole, fewer, namesOnly] : [whole, fewer];
}

/**
 * 収まる量のうち、いちばん多いものを探す。
 *
 * @param most - 量の上限
 * @param fits - その量が収まるか。収まる量より少ない量は、すべて収まる
 * @returns いちばん多い量。0 も収まらなければ -1
 */
function largest(most: number, fits: (amount: number) => boolean): number {
  let low = -1;
  let high = most;

  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
  }

  return low;
}

/**
 * 書き出すファイルの全文を、上限に収まるいちばん多い形で組む。
 *
 * @remarks
 * 減らす順は、記録、詳しく載せる分、名前。
 *
 * @param draft - 報告
 * @param limit - 全文の文字数の上限。終わりの改行も数える
 * @returns 全文。いちばん少ない形も収まらなければ undefined
 */
export function fitWithin(draft: Draft, limit: number): string | undefined {
  const textOf = (shape: Shape) => `${draft.write(shape)}\n`;
  const fits = (shape: Shape) => textOf(shape).length <= limit;

  for (const { most, at } of rangesOf(draft)) {
    const amount = largest(most, (candidate) => fits({ ...at(candidate), log: 0 }));

    if (amount >= 0) {
      const chosen = at(amount);

      return textOf({ ...chosen, log: largest(limit, (log) => fits({ ...chosen, log })) });
    }
  }

  return undefined;
}
