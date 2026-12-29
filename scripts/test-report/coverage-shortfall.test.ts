import { describe, expect, it } from "vitest";

import {
  formatCoverageShortfall,
  formatLines,
  parseCoverageShortfalls,
} from "./coverage-shortfall";

const LCOV = `TN:
SF:src/a.ts
FN:1,reached
FN:4,missed
FNDA:2,reached
FNDA:0,missed
DA:1,2
DA:4,0
DA:5,0
BRDA:1,0,0,1
BRDA:1,0,1,0
BRDA:5,1,0,-
end_of_record
TN:
SF:src/b.ts
FN:1,reached
FNDA:1,reached
DA:1,10
BRDA:1,0,0,10
end_of_record
TN:
SF:src/c.ts
DA:7,0
end_of_record
`;

describe("parseCoverageShortfalls", () => {
  // ----- 正常系 -----
  it("届いていないファイルだけを、行・分岐・関数に分けて返す", () => {
    expect(parseCoverageShortfalls(LCOV)).toEqual([
      { file: "src/a.ts", lines: [4, 5], branches: [1, 5], functions: [4] },
      { file: "src/c.ts", lines: [7], branches: [], functions: [] },
    ]);
  });

  it("同じ行の分岐が 2 つ届いていなくても、行は 1 度だけ返す", () => {
    const lcov = "SF:src/a.ts\nBRDA:3,0,0,0\nBRDA:3,0,1,0\nend_of_record\n";

    expect(parseCoverageShortfalls(lcov)[0]?.branches).toEqual([3]);
  });

  it("0 で終わる回数を、届いていないと読まない", () => {
    const lcov = "SF:src/a.ts\nFN:1,a\nFNDA:10,a\nDA:1,10\nBRDA:1,0,0,10\nend_of_record\n";

    expect(parseCoverageShortfalls(lcov)).toEqual([]);
  });

  it("コンマを含む関数名でも、宣言の行へ結び付ける", () => {
    const lcov = "SF:src/a.ts\nFN:3,a,b\nFN:9,a,c\nFNDA:1,a,b\nFNDA:0,a,c\nend_of_record\n";

    expect(parseCoverageShortfalls(lcov)[0]?.functions).toEqual([9]);
  });

  // ----- 準正常系 -----
  it("中身が空なら空を返す", () => {
    expect(parseCoverageShortfalls("")).toEqual([]);
  });
});

describe("formatLines", () => {
  // ----- 正常系 -----
  it("続く行を範囲にまとめ、離れた行は分ける", () => {
    expect(formatLines([9, 3, 4, 5, 11])).toBe("3-5, 9, 11");
  });
});

describe("formatCoverageShortfall", () => {
  // ----- 正常系 -----
  it("足りない種類だけを、渡した関数で囲んだファイル名に続けて述べる", () => {
    const line = formatCoverageShortfall(
      { file: "src/a.ts", lines: [], branches: [12], functions: [4] },
      (text) => `<${text}>`,
    );

    expect(line).toBe("- <src/a.ts>: 通っていない分岐の在る行 12 / 呼ばれていない関数の行 4");
  });

  it("行が足りなければ、行を述べる", () => {
    const line = formatCoverageShortfall(
      { file: "src/a.ts", lines: [3, 4], branches: [], functions: [] },
      (text) => text,
    );

    expect(line).toBe("- src/a.ts: 通っていない行 3-4");
  });
});
