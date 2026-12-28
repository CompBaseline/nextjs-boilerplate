import { describe, expect, it } from "vitest";

import { pollInterval, requestedPause } from "./pace";

const MINUTE = 60_000;

function headers(values: Record<string, string>): (name: string) => string | null {
  return (name) => values[name] ?? null;
}

describe("pollInterval", () => {
  it.each([
    [0, 20_000],
    [5 * MINUTE - 1, 20_000],
    [5 * MINUTE, 60_000],
  ])("起動から %i ミリ秒なら、%i ミリ秒おきに読む", (elapsed, interval) => {
    expect(pollInterval(elapsed)).toBe(interval);
  });
});

describe("requestedPause", () => {
  const NOW = 1_000_000;

  it("retry-after があれば、その秒数だけ待つ", () => {
    expect(requestedPause(headers({ "retry-after": "7" }), NOW)).toBe(7000);
  });

  it("retry-after を、枠の残りより先に見る", () => {
    const both = { "retry-after": "7", "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1030" };

    expect(requestedPause(headers(both), NOW)).toBe(7000);
  });

  it("枠の残りが少なければ、戻る時刻まで待つ", () => {
    const low = headers({ "x-ratelimit-remaining": "99", "x-ratelimit-reset": "1030" });

    expect(requestedPause(low, NOW)).toBe(30_000);
  });

  it.each([
    ["枠に余裕がある", { "x-ratelimit-remaining": "100", "x-ratelimit-reset": "1030" }],
    ["戻る時刻を過ぎている", { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "999" }],
    ["retry-after が日付", { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" }],
    ["残りが読めない", { "x-ratelimit-remaining": "?", "x-ratelimit-reset": "1030" }],
    ["戻る時刻が無い", { "x-ratelimit-remaining": "0" }],
    ["header が無い", {}],
  ])("%sなら、待たない", (_name, values) => {
    expect(requestedPause(headers(values), NOW)).toBe(0);
  });
});
