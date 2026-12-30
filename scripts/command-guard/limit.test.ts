import { describe, expect, it } from "vitest";

import { settle } from "./limit";

/** 決めた時間だけ手を離さない。打ち切りが効かなくても、いつかは終わる。 */
function occupy(ms: number) {
  const end = performance.now() + ms;
  while (performance.now() < end);

  return "遅い答え";
}

describe("settle", () => {
  // ----- 正常系 -----
  it("上限までに終わった答えを返す", () => {
    expect(settle(1_000, () => "答え", "決まらない")).toBe("答え");
  });

  it("答えが undefined でも、決まらなかったときの値へ替えない", () => {
    expect(settle<string | undefined>(1_000, () => undefined, "決まらない")).toBeUndefined();
  });

  // ----- 異常系 -----
  it("上限までに終わらなければ、打ち切って決まらなかったときの値を返す", () => {
    expect(settle(20, () => occupy(2_000), "決まらない")).toBe("決まらない");
  });

  it("例外で終わったら、決まらなかったときの値を返す", () => {
    const broken = () => {
      throw new Error("壊れた");
    };

    expect(settle<string>(1_000, broken, "決まらない")).toBe("決まらない");
  });

  it("打ち切った後の呼び出しも、答えを返す", () => {
    settle(20, () => occupy(2_000), "決まらない");

    expect(settle(1_000, () => "次の答え", "決まらない")).toBe("次の答え");
  });
});
