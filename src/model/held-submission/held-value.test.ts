import { describe, expect, it, vi } from "vitest";

import { createHeldValue, isHeldKey, readHeld, toHeldKey } from "./held-value";

vi.mock("./operations", () => ({
  heldOperationRule: (operation: string) => {
    if (operation === "plain") return { sender: "member", hasTarget: false };
    if (operation === "targeted") return { sender: "admin", hasTarget: true };

    return null;
  },
}));

const PERSON = "p".repeat(22);
const TARGET = "t".repeat(22);
const PLAIN_KEY = toHeldKey({ person: PERSON, operation: "plain", target: null });
const TARGETED_KEY = toHeldKey({ person: PERSON, operation: "targeted", target: TARGET });
const VALUE = { v: 1, at: 1000, round: 2, seal: "sealed" };

describe("createHeldValue", () => {
  // ----- 正常系 -----
  it("1 回目の送信として、読み戻せる値を作る", () => {
    const value = createHeldValue(1000, "sealed");

    expect(value.round).toBe(1);
    expect(readHeld(PLAIN_KEY, JSON.stringify(value))).toEqual({ kind: "readable", value });
  });
});

describe("toHeldKey", () => {
  // ----- 正常系 -----
  it("人、操作、対象のどれかが違えば、別のキーにする", () => {
    const keys = [
      { person: PERSON, operation: "targeted", target: TARGET },
      { person: "q".repeat(22), operation: "targeted", target: TARGET },
      { person: PERSON, operation: "plain", target: TARGET },
      { person: PERSON, operation: "targeted", target: "u".repeat(22) },
      { person: PERSON, operation: "targeted", target: null },
    ].map(toHeldKey);

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("isHeldKey", () => {
  // ----- 正常系 -----
  it("この用途のキーを見分ける", () => {
    expect(isHeldKey(PLAIN_KEY)).toBe(true);
  });

  // ----- 異常系 -----
  it.each(["held-submission", "held-submissions:a", "other:held-submission:"])(
    "ほかの用途のキー %s は含めない",
    (key) => {
      expect(isHeldKey(key)).toBe(false);
    },
  );
});

describe("readHeld", () => {
  // ----- 正常系 -----
  it.each([
    ["対象の無い操作", PLAIN_KEY],
    ["対象のある操作", TARGETED_KEY],
  ])("%sの値を読む", (_, key) => {
    expect(readHeld(key, JSON.stringify(VALUE))).toEqual({ kind: "readable", value: VALUE });
  });

  it("封が空でも、外が読めれば壊れた物にしない", () => {
    expect(readHeld(PLAIN_KEY, JSON.stringify({ ...VALUE, seal: "" })).kind).toBe("readable");
  });

  it("新しい版の値は、知らない形でも、時刻だけを読む", () => {
    expect(readHeld(PLAIN_KEY, JSON.stringify({ v: 2, at: 1000, other: true }))).toEqual({
      kind: "newer",
      at: 1000,
    });
  });

  // ----- 異常系 -----
  it.each([
    ["JSON でない", "{"],
    ["空の値", "null"],
    ["版が無い", JSON.stringify({ ...VALUE, v: undefined })],
    ["知らない古い版", JSON.stringify({ ...VALUE, v: 0 })],
    ["新しい版だが時刻が無い", JSON.stringify({ v: 2 })],
    ["時刻が負", JSON.stringify({ ...VALUE, at: -1 })],
    ["時刻が整数でない", JSON.stringify({ ...VALUE, at: 1.5 })],
    ["時刻が文字列", JSON.stringify({ ...VALUE, at: "1000" })],
    ["回数が 0", JSON.stringify({ ...VALUE, round: 0 })],
    ["回数が整数でない", JSON.stringify({ ...VALUE, round: 1.5 })],
    ["封が文字列でない", JSON.stringify({ ...VALUE, seal: null })],
    ["知らない項目がある", JSON.stringify({ ...VALUE, more: 1 })],
  ])("%s値は壊れた物とする", (_, text) => {
    expect(readHeld(PLAIN_KEY, text)).toEqual({ kind: "broken" });
  });

  it.each([
    ["人が無い", "held-submission"],
    ["人の照合値の長さが違う", `held-submission:${"p".repeat(21)}:plain`],
    ["人の照合値に使わない文字がある", `held-submission:${"p".repeat(21)}!:plain`],
    ["知らない操作", `held-submission:${PERSON}:unknown`],
    ["対象の要る操作に対象が無い", `held-submission:${PERSON}:targeted`],
    ["対象の要らない操作に対象がある", `held-submission:${PERSON}:plain:${TARGET}`],
    ["対象の照合値の長さが違う", `held-submission:${PERSON}:targeted:short`],
    ["用途が違う", `other:${PERSON}:plain`],
  ])("%sキーの値は壊れた物とする", (_, key) => {
    expect(readHeld(key, JSON.stringify(VALUE))).toEqual({ kind: "broken" });
  });
});
