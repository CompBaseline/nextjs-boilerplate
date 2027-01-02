import { describe, expect, it } from "vitest";

import { baseMark } from "../../lib/judged-base";
import { INHERITED } from "./checks";
import { decide } from "./decide";
import type { Source } from "./github";

const PARENT = "b".repeat(40);
const MERGE = "f".repeat(40);
const SUBJECT = { head: "a".repeat(40), base: "develop", baseSha: PARENT, pull: 7 };

const SOURCE: Source = {
  commit: async (sha) => ({
    parents: sha === MERGE ? [SUBJECT.baseSha, PARENT] : [PARENT],
    files: [{ path: "baseline/images", status: "modified" }],
  }),
  kind: async () => "submodule",
  tip: async () => PARENT,
  verifyExternal: async () => {},
  behind: async () => 0,
  runs: async () => [
    {
      id: 1,
      head: PARENT,
      workflow: ".github/workflows/ci.yaml",
      state: "passed",
      attempt: 1,
      createdAt: "2026-01-01T00:00:00Z",
      pullRequests: [7],
    },
  ],
  jobs: async () => ({
    finished: [
      {
        name: "static",
        succeeded: true,
        steps: [
          { name: baseMark(SUBJECT.baseSha), succeeded: true },
          { name: `Judged merge ${MERGE}`, succeeded: true },
        ],
      },
      ...INHERITED.flatMap(({ verdict, machines, steps }) =>
        [...new Set([verdict, ...machines])].map((name) => ({
          name,
          succeeded: true,
          steps: steps.map((step) => ({ name: step, succeeded: true })),
        })),
      ),
    ],
    states: [{ name: "static", state: "passed" }],
  }),
};
const everyRun = Object.fromEntries(INHERITED.map(({ id }) => [id, "run"]));

describe("decide", () => {
  // ----- 正常系 -----
  it("引き継ぐ検査だけに inherit と答える", async () => {
    expect((await decide(SOURCE, SUBJECT)).answers).toEqual(
      Object.fromEntries(INHERITED.map(({ id }) => [id, "inherit"])),
    );
  });

  // ----- 異常系 -----
  it("GitHub の答えを読めなければ、理由を添えて、どれも run と答える", async () => {
    const commit = async () => {
      throw new Error("読めません");
    };

    expect(await decide({ ...SOURCE, commit }, SUBJECT)).toEqual({
      answers: everyRun,
      reason: "読めません",
    });
  });
});
