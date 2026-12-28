import { describe, expect, it } from "vitest";

import { eventPeriod } from "./period-event";

describe("eventPeriod", () => {
  // ----- 正常系 -----
  it.each([
    [
      "両端の指定",
      { inputs: { from: "2026-09-01", to: "2026-09-07" } },
      "2026-09-01",
      "2026-09-07",
    ],
    ["空欄の端", { inputs: { from: "2026-09-01", to: "" } }, "2026-09-01", undefined],
    ["値の無い入力", { inputs: null }, undefined, undefined],
    ["入力を持たない定期実行", { schedule: "0 22 * * 0" }, undefined, undefined],
  ])("%sを読む", (_, event, from, to) => {
    expect(eventPeriod(JSON.stringify(event))).toEqual({ from, to });
  });

  // ----- 異常系 -----
  it.each([
    ["JSON でない", "打ち間違い"],
    ["入力が文字列でない", JSON.stringify({ inputs: { from: ["打ち間違い"] } })],
  ])("%sイベントは、中身を示さずに落とす", (_, event) => {
    expect(() => eventPeriod(event)).toThrow(/^イベントから期間の指定を読めない$/);
  });
});
