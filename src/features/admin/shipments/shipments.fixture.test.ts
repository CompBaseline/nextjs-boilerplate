import { describe, expect, it } from "vitest";

import { idleActionState } from "@/model/action-state";
import { SHIPMENT_FORM_NAMES } from "./form-names";
import { shipEverything, shipmentCounts } from "./shipments.fixture";

describe("shipmentCounts", () => {
  it("渡した件数を載せ、渡さない件数を 0 にする", () => {
    expect(shipmentCounts({ refused: 2 })).toEqual({
      shipped: 0,
      refused: 2,
      unknown: 0,
      unsent: 0,
    });
  });
});

describe("shipEverything", () => {
  it("送られた注文の数だけ、発送した結果を返す", async () => {
    const formData = new FormData();
    formData.append(SHIPMENT_FORM_NAMES.purchaseCode, "a");
    formData.append(SHIPMENT_FORM_NAMES.purchaseCode, "b");

    expect(await shipEverything(idleActionState(), formData)).toEqual({
      status: "success",
      value: { shipped: 2, refused: 0, unknown: 0, unsent: 0 },
    });
  });
});
