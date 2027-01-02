// カバレッジの記録（lcov）から、届いていない所をファイルごとに取り出し、報告の行へ組む。
//
// 合流側の JSON レポートは、しきい値で落ちたときも全件の成功を記録する。何が足りないかはログの表にも
// 出るが、語で拾わず、実行系が書いた記録から読む（[README](../../README.md)）。

/** 1 つのファイルの、届いていない行・分岐・関数。番号はどれも行番号。 */
export type CoverageShortfall = {
  readonly file: string;
  readonly lines: readonly number[];
  readonly branches: readonly number[];
  readonly functions: readonly number[];
};

/**
 * lcov の 1 ファイル分を読む。
 *
 * @param section - `SF:` の直後から、次の `SF:` の手前まで
 * @returns 届いていない所。すべて届いていれば、どの一覧も空
 */
function readSection(section: string): CoverageShortfall {
  const linesOf = (pattern: RegExp) => [
    ...new Set([...section.matchAll(pattern)].map(([, line]) => Number(line))),
  ];
  const uncalled = new Set([...section.matchAll(/^FNDA:0,(.+)$/gm)].map(([, name]) => name));

  return {
    file: section.slice(0, section.indexOf("\n")),
    lines: linesOf(/^DA:(\d+),0$/gm),
    branches: linesOf(/^BRDA:(\d+),\d+,\d+,[0-]$/gm),
    functions: [...section.matchAll(/^FN:(\d+),(.+)$/gm)]
      .filter(([, , name]) => uncalled.has(name))
      .map(([, line]) => Number(line)),
  };
}

/**
 * lcov の全体から、届いていないファイルだけを取り出す。
 *
 * @remarks
 * lcov は文（statement）の単位を持たないので、届いた行の中の届かない文は返しません。
 *
 * @param lcov - `lcov.info` の中身
 * @returns 届いていないファイルの一覧。無ければ空
 */
export function parseCoverageShortfalls(lcov: string): readonly CoverageShortfall[] {
  return lcov
    .split(/^SF:/m)
    .slice(1)
    .map(readSection)
    .filter(
      ({ lines, branches, functions }) => lines.length + branches.length + functions.length > 0,
    );
}

/**
 * 行番号を、続く所を範囲にまとめて並べる。
 *
 * @param numbers - 行番号。順は問わない
 * @returns `3-5, 9` の形
 */
export function formatLines(numbers: readonly number[]): string {
  const ranges: { start: number; end: number }[] = [];

  for (const line of numbers.toSorted((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last && line === last.end + 1) last.end = line;
    else ranges.push({ start: line, end: line });
  }

  return ranges
    .map(({ start, end }) => (start === end ? `${start}` : `${start}-${end}`))
    .join(", ");
}

/**
 * 1 つのファイルの足りない所を、箇条の 1 行にする。
 *
 * @param shortfall - 足りない所
 * @param span - ファイル名を、記法として読まれない形にする関数
 * @returns 箇条の 1 行
 */
export function formatCoverageShortfall(
  shortfall: CoverageShortfall,
  span: (text: string) => string,
): string {
  const parts = [
    ["通っていない行", shortfall.lines],
    ["通っていない分岐の在る行", shortfall.branches],
    ["呼ばれていない関数の行", shortfall.functions],
  ] as const;

  const described = parts
    .filter(([, numbers]) => numbers.length > 0)
    .map(([label, numbers]) => `${label} ${formatLines(numbers)}`);

  return `- ${span(shortfall.file)}: ${described.join(" / ")}`;
}
