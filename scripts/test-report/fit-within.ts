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
  /** 本文を書く。どの量を増やしても、本文は短くならない。ただし、残りの件数や一覧が要らなくなる所では、短くなりうる。 */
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
 * 全部の名前が収まるなら、名前を残して詳しく載せる分を減らす。収まらなければ、最初の 1 件を詳しく載せ、
 * 残りの場所に名前を並べる。全部が同じ原因で落ちたときに、理由を読めるようにするため。その 1 件も
 * 収まらなければ、名前だけを載せる。
 *
 * @param draft - 報告
 * @returns 形の並び。前に在るほど多く載せる
 */
function rangesOf({ count, hasNames }: Draft): readonly Range[] {
  const whole: Range = { most: 0, at: () => ({ details: count, names: 0 }) };
  if (!hasNames) return [whole, { most: count - 1, at: (details) => ({ details, names: 0 }) }];

  return [
    whole,
    { most: count - 2, at: (more) => ({ details: more + 1, names: count - more - 1 }) },
    { most: 0, at: () => ({ details: 0, names: count }) },
    { most: count - 2, at: (names) => ({ details: 1, names }) },
    { most: count - 1, at: (names) => ({ details: 0, names }) },
  ];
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
    const middle = low + Math.ceil((high - low) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
  }

  return low;
}

/**
 * 書き出すファイルの全文を、上限に収まるいちばん多い形で組む。
 *
 * @remarks
 * 記録から減らし、次に {@link rangesOf} の順で減らす。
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
