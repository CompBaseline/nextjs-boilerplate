import { describe, expect, it } from "vitest";

import { shipmentSummary } from "./form-state";
import { shipmentCounts } from "./shipments.fixture";

describe("shipmentSummary", () => {
  it.each([
    { counts: { shipped: 3 }, expected: "3 件を発送しました。" },
    { counts: { refused: 2 }, expected: "2 件はいまの状況では発送できませんでした。" },
    {
      counts: { unknown: 1 },
      expected: "1 件は結果を確認できませんでした。一覧で確かめてください。",
    },
    { counts: { unsent: 4 }, expected: "4 件は送っていません。" },
  ])("0 件の結果を文に出さない: $expected", ({ counts, expected }) => {
    expect(shipmentSummary(shipmentCounts(counts))).toBe(expected);
  });

  it("発送した・通らなかった・分からない・送っていないの順に並べ、最後に一覧で確かめるよう促す", () => {
    expect(shipmentSummary({ shipped: 1, refused: 2, unknown: 3, unsent: 4 })).toBe(
      "1 件を発送しました。2 件はいまの状況では発送できませんでした。3 件は結果を確認できませんでした。4 件は送っていません。一覧で確かめてください。",
    );
  });
});
