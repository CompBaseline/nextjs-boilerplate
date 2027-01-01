import { describe, expect, it } from "vitest";

import {
  parseViewedAs,
  parseViewer,
  readViewerField,
  type ScreenViewer,
  toViewerPair,
  toViewerValue,
  VIEWER_FIELD,
} from "./viewer";

const REFERENCE = "person-reference-00001";

const VIEWERS: readonly { viewer: ScreenViewer; value: string }[] = [
  { viewer: { kind: "person", reference: REFERENCE }, value: REFERENCE },
  { viewer: { kind: "guest", reference: null }, value: "guest" },
  { viewer: { kind: "guest", reference: REFERENCE }, value: `guest.${REFERENCE}` },
  { viewer: { kind: "unidentified" }, value: "unidentified" },
  { viewer: { kind: "unreadable" }, value: "" },
];

describe("toViewerValue", () => {
  // ----- 正常系 -----
  it.each(VIEWERS)("$viewer を $value にする", ({ viewer, value }) => {
    expect(toViewerValue(viewer)).toBe(value);
  });
});

describe("parseViewer", () => {
  // ----- 正常系 -----
  it.each(VIEWERS)("$value から、元の人を読む", ({ viewer, value }) => {
    expect(parseViewer(value)).toEqual(viewer);
  });

  // ----- 異常系 -----
  it.each([
    ["届いていない値", null],
    ["ファイル", new Blob()],
    ["短い照合値", REFERENCE.slice(1)],
    ["長い照合値", `${REFERENCE}0`],
    ["使わない文字を含む照合値", `${REFERENCE.slice(1)}!`],
    ["照合値が空のゲスト", "guest."],
    ["照合値の短いゲスト", `guest.${REFERENCE.slice(1)}`],
  ])("%s は、ゲストとして扱わず、読めない人とする", (_, value) => {
    expect(parseViewer(value)).toEqual({ kind: "unreadable" });
  });
});

describe("parseViewedAs", () => {
  // ----- 正常系 -----
  it.each([
    "person",
    "admin",
    "guest", // sample:line
    "registration",
  ])("%s を、その立場として読む", (value) => {
    expect(parseViewedAs(value)).toBe(value);
  });

  // ----- 異常系 -----
  it.each([
    ["届いていない値", null],
    ["空の値", ""],
    ["知らない立場", "owner"],
    ["大文字の立場", "Person"],
  ])("%s は、どの立場としても読まない", (_, value) => {
    expect(parseViewedAs(value)).toBeNull();
  });
});

describe("toViewerPair", () => {
  it("2 つの値を、決まった順でまとめる", () => {
    const values = new Map([
      ["auth_last_turn", "last"],
      ["auth_turn", "now"],
    ]);

    expect(toViewerPair((name) => values.get(name))).toBe("now.last");
  });

  it("片方だけのときも、どちらの値かが分かる", () => {
    expect(toViewerPair((name) => (name === "auth_turn" ? "k" : ""))).toBe("k.");
    expect(toViewerPair((name) => (name === "auth_last_turn" ? "k" : undefined))).toBe(".k");
  });
});

describe("readViewerField", () => {
  // ----- 正常系 -----
  it("フォームの項目から読む", () => {
    const formData = new FormData();
    formData.append(VIEWER_FIELD, REFERENCE);

    expect(readViewerField(formData)).toEqual({ kind: "person", reference: REFERENCE });
  });

  // ----- 異常系 -----
  it("項目が無ければ、読めない人とする", () => {
    expect(readViewerField(new FormData())).toEqual({ kind: "unreadable" });
  });
});
