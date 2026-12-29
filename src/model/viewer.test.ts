import { describe, expect, it } from "vitest";

import {
  parseViewer,
  readViewerField,
  type ScreenViewer,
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
