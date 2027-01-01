// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { succeededActionState } from "@/model/action-state";
import { shipmentCounts } from "../../shipments.fixture";
import { ShipmentResults, useShipmentResults } from "./shipment-results";

describe("ShipmentResults", () => {
  it("内側から控えた結果を、内側へ配る", () => {
    const { result } = renderHook(() => useShipmentResults(), { wrapper: ShipmentResults });
    const state = succeededActionState(shipmentCounts({ refused: 1 }));

    act(() => result.current.record("a", result.current.generationOf("a"), state));

    expect(result.current.latest).toEqual([{ userId: "a", result: state }]);
  });
});

describe("useShipmentResults", () => {
  it("持ち主の外で呼ぶと、失敗する", () => {
    const silenced = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => renderHook(() => useShipmentResults())).toThrow(
      "ShipmentResults の内側で使ってください",
    );

    silenced.mockRestore();
  });
});
