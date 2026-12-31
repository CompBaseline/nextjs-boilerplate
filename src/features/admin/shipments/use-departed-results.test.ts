// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { succeededActionState } from "@/model/action-state";
import type { ShipmentState } from "./form-state";
import { shipmentCounts } from "./shipments.fixture";
import { useDepartedResults } from "./use-departed-results";

const REFUSED: ShipmentState = succeededActionState(shipmentCounts({ shipped: 1, refused: 1 }));
const SHIPPED: ShipmentState = succeededActionState(shipmentCounts({ shipped: 1 }));

/** 便を並べた状態で始める。 */
function listing(...userIds: readonly string[]) {
  const { result } = renderHook(() => useDepartedResults());
  const list = (...listed: readonly string[]) => act(() => result.current.reportListed(listed));
  const record = (
    userId: string,
    state: ShipmentState,
    generation = result.current.generationOf(userId),
  ) => act(() => result.current.record(userId, generation, state));

  list(...userIds);

  return { result, list, record };
}

describe("useDepartedResults", () => {
  it("届いた結果を、新しい順に、便ごとに最後の 1 つだけ持つ", () => {
    const { result, record } = listing("a", "b");

    record("a", REFUSED);
    record("b", REFUSED);
    record("a", SHIPPED);

    expect(result.current.latest).toEqual([
      { userId: "a", result: SHIPPED },
      { userId: "b", result: REFUSED },
    ]);
  });

  it("便が一覧から消えても、結果を持ち続ける", () => {
    const { result, list, record } = listing("a", "b");

    record("a", REFUSED);
    list("b");

    expect(result.current.latest).toEqual([{ userId: "a", result: REFUSED }]);
  });

  it("便が消えた後に届いた結果も控える", () => {
    const { result, list, record } = listing("a");
    const sentAt = result.current.generationOf("a");

    list();
    record("a", REFUSED, sentAt);

    expect(result.current.latest).toEqual([{ userId: "a", result: REFUSED }]);
  });

  it("便が一覧に戻ったら、その便の結果だけを捨てる", () => {
    const { result, list, record } = listing("a", "b");
    record("a", REFUSED);
    record("b", REFUSED);

    list();
    list("a");

    expect(result.current.latest).toEqual([{ userId: "b", result: REFUSED }]);
  });

  it("入れ替わりで便の数が同じでも、戻った便の結果を捨てる", () => {
    const { result, list, record } = listing("a");
    record("a", REFUSED);

    list("b");
    list("a");

    expect(result.current.latest).toEqual([]);
  });

  it("便が戻った後に、消える前の便から送った結果が届いても、控えない", () => {
    const { result, list, record } = listing("a");
    const sentAt = result.current.generationOf("a");

    list();
    list("a");
    record("a", REFUSED, sentAt);

    expect(result.current.latest).toEqual([]);
  });

  it("同じ便が並び続ける間は、世代を進めず、結果も捨てない", () => {
    const { result, list, record } = listing("a", "b");
    const before = result.current.generationOf("a");
    record("a", REFUSED);

    list("b", "a");

    expect(result.current.generationOf("a")).toBe(before);
    expect(result.current.latest).toEqual([{ userId: "a", result: REFUSED }]);
  });
});
