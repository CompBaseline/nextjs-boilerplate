import { describe, expect, it } from "vitest";

import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind, errorKinds } from "@/errors/error-kind";
import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";
import { shipmentBreakdown, shipmentSummary, suggestsRetry, unshippedCounts } from "./form-state";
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

describe("shipmentBreakdown", () => {
  it("件数だけを並べ、一覧で確かめるようには促さない", () => {
    expect(shipmentBreakdown({ shipped: 1, refused: 2, unknown: 3, unsent: 4 })).toBe(
      "1 件を発送しました。2 件はいまの状況では発送できませんでした。3 件は結果を確認できませんでした。4 件は送っていません。",
    );
  });

  it("0 件の結果は文に出さない", () => {
    expect(shipmentBreakdown(shipmentCounts({ unknown: 1 }))).toBe(
      "1 件は結果を確認できませんでした。",
    );
  });
});

describe("unshippedCounts", () => {
  it.each([{ refused: 1 }, { unknown: 1 }, { unsent: 1 }])(
    "ほかが通っていても、1 件でも残れば、成功でも失敗でも件数を取り出す: %o",
    (rest) => {
      const counts = shipmentCounts({ shipped: 2, ...rest });

      expect(unshippedCounts(succeededActionState(counts))).toBe(counts);
      expect(unshippedCounts({ ...failedActionState({ formError: null }), counts })).toBe(counts);
    },
  );

  it("すべて通った結果と、注文を扱う前の結果からは取り出さない", () => {
    expect(unshippedCounts(succeededActionState(shipmentCounts({ shipped: 3 })))).toBeNull();
    expect(unshippedCounts(failedActionState({ formError: "停止" }))).toBeNull();
    expect(unshippedCounts(idleActionState())).toBeNull();
  });
});

describe("suggestsRetry", () => {
  const RETRYABLE: readonly ErrorKind[] = [
    ErrorKind.URI_TOO_LONG,
    ErrorKind.TOO_MANY_REQUESTS,
    ErrorKind.UNAVAILABLE,
    ErrorKind.INTERNAL,
  ];

  it.each(errorKinds.map((kind) => ({ kind, message: getDefaultErrorMeta(kind).message })))(
    "$kind の判定が、その文「$message」と合う",
    ({ kind, message }) => {
      expect(suggestsRetry(kind)).toBe(RETRYABLE.includes(kind));
      expect(message.includes("再試行")).toBe(RETRYABLE.includes(kind));
    },
  );
});
