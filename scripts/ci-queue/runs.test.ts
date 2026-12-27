import { describe, expect, it } from "vitest";

import type { Run } from "../lib/actions-runs";
import { lingers, readRemainingCalls } from "./runs";

const HEAD = "a".repeat(40);

const run = (over: Partial<Run> = {}): Run => ({
  id: 1,
  head: HEAD,
  workflow: ".github/workflows/test.yaml",
  state: "passed",
  attempt: 1,
  createdAt: "2026-01-01T00:00:00Z",
  pullRequests: [7],
  ...over,
});

describe("readRemainingCalls", () => {
  const answer = (remaining: string) =>
    `HTTP/2.0 200 OK\r\nX-Ratelimit-Limit: 5000\r\nX-Ratelimit-Remaining: ${remaining}\r\n\r\n{}`;

  // ----- 正常系 -----
  it("応答ヘッダーから、残りの回数を読む", () => {
    expect(readRemainingCalls([answer("12")])).toBe(12);
    expect(readRemainingCalls(["HTTP/2.0 200 OK\nx-ratelimit-remaining: 0\n\n{}"])).toBe(0);
  });

  it.each([[["3728", "4536"]], [["4536", "3728"]]])(
    "答えごとに回数が違えば、少ない方を使う（%s）",
    (counts) => {
      expect(readRemainingCalls(counts.map(answer))).toBe(3728);
    },
  );

  // ----- 異常系 -----
  it.each([
    ["回数の無い", "HTTP/2.0 200 OK\n\n{}"],
    ["本文だけに同じ綴りのある", "HTTP/2.0 200 OK\r\n\r\nx-ratelimit-remaining: 5000\r\n\r\n"],
    ["1 行の中で区切れた綴りのある", '{"a":"\u2028x-ratelimit-remaining: 5000\u2028"}\n\n'],
    ["回数が数でない", answer("12a")],
  ])("%s答えを断る", (_label, broken) => {
    expect(() => readRemainingCalls([answer("12"), broken])).toThrow("残りの回数がありません");
  });

  it("数えられる大きさを超えた回数を断る", () => {
    expect(() => readRemainingCalls([answer("9".repeat(309)), answer("12")])).toThrow(
      "0 以上の整数ではありません",
    );
  });

  it("ヘッダーの終わりが無い答えを断る", () => {
    const cut = "HTTP/2.0 200 OK\nx-ratelimit-remaining: 5000\n{}";

    expect(() => readRemainingCalls([cut, answer("12")])).toThrow("終わりがありません");
  });

  it("答えが 1 つも無ければ断る", () => {
    expect(() => readRemainingCalls([])).toThrow("0 以上の整数ではありません");
  });
});

describe("lingers", () => {
  // ----- 正常系 -----
  const shard = { name: "test-shard", finished: true };

  it("取り消しの後も残る job だけが終わっていなければ、残っているだけとみなす", () => {
    expect(lingers(run({ state: "waiting" }), [shard, { name: "test", finished: false }])).toBe(
      true,
    );
  });

  it.each([
    [
      "ほかの job も終わっていない",
      [
        { ...shard, finished: false },
        { name: "test", finished: false },
      ],
    ],
    ["次の job がまだ一覧に無い", [shard]],
    ["job が 1 つも無い", []],
  ])("%s run は、取り消しが要るとみなす", (_, jobs) => {
    expect(lingers(run({ state: "running" }), jobs)).toBe(false);
  });

  it.each([
    ["test", "test"],
    ["vrt", "vrt-comment"],
    ["e2e", "e2e-comment"],
    ["a11y", "a11y-comment"],
    ["sonarcloud", "sonarcloud-report"],
  ])("%s では %s を、取り消しの後も残る job とみなす", (workflow, name) => {
    const subject = run({ workflow: `.github/workflows/${workflow}.yaml`, state: "waiting" });

    expect(lingers(subject, [{ name, finished: false }])).toBe(true);
  });

  it("ほかの workflow の、同じ名前の job は残る job とみなさない", () => {
    const lint = run({ workflow: ".github/workflows/lint.yaml", state: "running" });

    expect(lingers(lint, [{ name: "test", finished: false }])).toBe(false);
  });
});
