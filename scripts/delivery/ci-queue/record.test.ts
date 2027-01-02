import { describe, expect, it } from "vitest";
import type { PullRequest, Run } from "../../lib/actions-runs";
import {
  appliesTo,
  contradicts,
  type HoldRecord,
  parseRecord,
  sameRef,
  stillStopped,
  withStopped,
} from "./record";

const HEAD = "a".repeat(40);
const NEXT = "c".repeat(40);
const BASE = "b".repeat(40);
const LINT = ".github/workflows/lint.yaml";

const pull = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 7,
  open: true,
  fork: false,
  mine: true,
  autoMerge: false,
  head: { name: "feature/a", sha: HEAD },
  base: { name: "release/v1.0.0", sha: BASE },
  mergeability: "clean",
  ...over,
});

const run = (id: number, over: Partial<Run> = {}): Run => ({
  id,
  head: HEAD,
  workflow: `.github/workflows/w${id}.yaml`,
  state: "running",
  attempt: 1,
  createdAt: "2026-01-01T00:00:00Z",
  pullRequests: [7],
  ...over,
});

const stopped = (id: number, attempt = 1) => ({
  id,
  workflow: `.github/workflows/w${id}.yaml`,
  attempt,
});

const held = (over: Partial<HoldRecord> = {}): HoldRecord => ({
  pullRequest: 7,
  head: { name: "feature/a", sha: HEAD },
  base: { name: "release/v1.0.0", sha: BASE },
  runs: [stopped(1), stopped(2)],
  ...over,
});

describe("parseRecord", () => {
  // ----- 正常系 -----
  it("書いた記録を、同じ内容で読み戻す", () => {
    expect(parseRecord(JSON.stringify(held()), 7)).toEqual(held());
  });

  // ----- 異常系 -----
  it.each([
    ["ほかの PR の記録", held({ pullRequest: 8 })],
    ["null", null],
    ["PR の番号が無い記録", { ...held(), pullRequest: undefined }],
    ["head の名前が無い記録", { ...held(), head: { sha: HEAD } }],
    ["head の SHA が無い記録", { ...held(), head: { name: "feature/a" } }],
    ["base が無い記録", { ...held(), base: null }],
    ["run の一覧が無い記録", { ...held(), runs: {} }],
    ["run が項目を持たない記録", { ...held(), runs: [1] }],
    ["run の ID が無い記録", { ...held(), runs: [{ ...stopped(1), id: "1" }] }],
    ["run の workflow が無い記録", { ...held(), runs: [{ ...stopped(1), workflow: 1 }] }],
    ["run の試行の番号が無い記録", { ...held(), runs: [{ ...stopped(1), attempt: null }] }],
  ])("%s を断る", (_, value) => {
    expect(() => parseRecord(JSON.stringify(value), 7)).toThrow("#7 を止めた記録を読めません");
  });

  it("JSON でない記録を断る", () => {
    expect(() => parseRecord("{", 7)).toThrow(SyntaxError);
  });
});

describe("stillStopped", () => {
  // ----- 正常系 -----
  it("記録と同じ試行のまま、取り消されたか終わっていない run を返す", () => {
    const runs = [
      run(1, { state: "cancelled" }),
      run(2, { state: "waiting" }),
      run(3, { state: "passed" }),
      run(4, { state: "cancelled", attempt: 2 }),
      run(5, { state: "cancelled", workflow: LINT }),
    ];
    const record = held({ runs: [1, 2, 3, 4].map((id) => stopped(id)) });

    expect(stillStopped(runs, record).map(({ id }) => id)).toEqual([1, 2]);
  });
});

describe("contradicts", () => {
  // ----- 正常系 -----
  it.each([
    ["記録のとおりの run", run(1), false],
    ["記録より後の試行", run(1, { attempt: 2 }), false],
    ["記録に無い run", run(9, { workflow: LINT }), false],
    ["記録より前の試行", run(2), true],
    ["記録と違う workflow", run(1, { workflow: LINT }), true],
  ])("%s が、記録と食い違うかを答える", (_, subject, expected) => {
    expect(contradicts([subject], held({ runs: [stopped(1), stopped(2, 2)] }))).toBe(expected);
  });
});

describe("appliesTo", () => {
  // ----- 正常系 -----
  it.each([
    ["同じ PR のまま", {}, true],
    ["base が先へ進んだ", { base: { name: "release/v1.0.0", sha: NEXT } }, true],
    ["base のブランチが変わった", { base: { name: "release/v2.0.0", sha: BASE } }, false],
    ["head が動いた", { head: { name: "feature/a", sha: NEXT } }, false],
  ])("%s とき、記録を使えるかを答える", (_, over, expected) => {
    expect(appliesTo(held(), pull(over))).toBe(expected);
  });
});

describe("withStopped", () => {
  // ----- 正常系 -----
  it("新しい run を足し、同じ run は新しい試行の番号に置き換える", () => {
    expect(withStopped([stopped(1), stopped(2)], run(1, { attempt: 2 }))).toEqual([
      stopped(2),
      stopped(1, 2),
    ]);
  });
});

describe("sameRef", () => {
  // ----- 正常系 -----
  it.each([
    ["名前も先頭も同じ", { name: "a", sha: HEAD }, true],
    ["先頭が違う", { name: "a", sha: NEXT }, false],
    ["名前が違う", { name: "b", sha: HEAD }, false],
  ])("%s ブランチかを答える", (_, other, expected) => {
    expect(sameRef({ name: "a", sha: HEAD }, other)).toBe(expected);
  });
});
