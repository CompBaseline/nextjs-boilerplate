import { describe, expect, it } from "vitest";

import { readStepJobs } from "./step-jobs";

const GUARD = "uses: bullfrogsec/bullfrog@7dee337d";

/** step の並びを flow mapping で書いた、job 1 つの workflow。 */
function workflow(...steps: readonly string[]): string {
  return `jobs:\n  lint:\n    steps: [${steps.map((step) => `{ ${step} }`).join(", ")}]\n`;
}

describe("readStepJobs", () => {
  // ----- 正常系 -----
  it("字下げの幅によらず、steps を持つ job を行と一緒に返す", () => {
    const source = `jobs:\n    a:\n        steps:\n            - ${GUARD}\n    b:\n        steps:\n            - run: x\n`;

    expect(readStepJobs("w.yaml", source)).toEqual([
      { name: "a", line: 2, guardLine: 4 },
      { name: "b", line: 5, guardLine: undefined },
    ]);
  });

  it("alias で書かれた job も、steps を持つ job として返す", () => {
    const source = `jobs:\n  a: &a\n    steps:\n      - ${GUARD}\n  b: *a\n`;

    expect(readStepJobs("w.yaml", source).map(({ name }) => name)).toEqual(["a", "b"]);
  });

  it("JavaScript のオブジェクトで特別な名前の job も返す", () => {
    expect(readStepJobs("w.yaml", "jobs: { __proto__: { steps: [] } }\n")).toHaveLength(1);
  });

  it("steps を持たない job を返さない", () => {
    expect(
      readStepJobs("w.yaml", "jobs:\n  call:\n    uses: ./x.yaml\n  empty:\n  text: x\n"),
    ).toEqual([]);
  });

  // ----- 異常系 -----
  it.each([
    ["最初の step でない", workflow("run: x", GUARD)],
    ["if が付いている", workflow(`${GUARD}, if: always()`)],
    ["中身の無い if が付いている", workflow(`${GUARD}, if: `)],
    ["continue-on-error が付いている", workflow(`${GUARD}, continue-on-error: true`)],
    ["step が 1 つも無い", workflow()],
    ["alias で書かれている", `jobs:\n  lint:\n    steps: [*g]\nx: &g { ${GUARD} }\n`],
    ["steps が並びでない", "jobs:\n  lint:\n    steps:\n"],
  ])("bullfrog が%s job を、守られていないものとして返す", (_, source) => {
    expect(readStepJobs("w.yaml", source)).toEqual([
      { name: "lint", line: 2, guardLine: undefined },
    ]);
  });

  it("jobs を持たない定義を落とす", () => {
    expect(() => readStepJobs("w.yaml", "name: x\n")).toThrow("jobs: がマッピングとして読めません");
  });
});
