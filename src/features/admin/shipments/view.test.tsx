// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { succeededActionState } from "@/model/action-state";
import {
  DISPATCH_GROUPS,
  SHIPPED_PURCHASES,
  SINGLE_PURCHASE_GROUP,
  shipmentCounts,
} from "./shipments.fixture";
import { ShipmentResults } from "./ui/shipment-results/shipment-results";
import { ShipmentQueueView } from "./view";

const shipAction = vi.fn();
const deliverAction = vi.fn();

describe("ShipmentQueueView", () => {
  it("発送を待っている便を、契約が返した順で積む", () => {
    render(
      <ShipmentQueueView
        deliverAction={deliverAction}
        groups={DISPATCH_GROUPS}
        shipAction={shipAction}
        shipped={SHIPPED_PURCHASES}
      />,
      { wrapper: ShipmentResults },
    );

    const addresses = screen.getAllByText(/^0195f0c2-0000-7000-9000-0000000000a/);

    expect(addresses.map((element) => element.textContent)).toEqual(
      DISPATCH_GROUPS.map(({ userId }) => userId),
    );
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <ShipmentQueueView
        deliverAction={deliverAction}
        groups={DISPATCH_GROUPS}
        shipAction={shipAction}
        shipped={SHIPPED_PURCHASES}
      />,
      { wrapper: ShipmentResults },
    );

    expect((await axe(container)).violations).toEqual([]);
  });

  it("発送済みの注文を、便の下に続けて並べる", () => {
    render(
      <ShipmentQueueView
        deliverAction={deliverAction}
        groups={DISPATCH_GROUPS}
        shipAction={shipAction}
        shipped={SHIPPED_PURCHASES}
      />,
      { wrapper: ShipmentResults },
    );

    expect(screen.getAllByRole("button", { name: "配達済みにする" })).toHaveLength(
      SHIPPED_PURCHASES.length,
    );
    expect(screen.getByText(SHIPPED_PURCHASES[0]?.code ?? "")).toBeVisible();
  });

  it("発送を待つ便が無くても、配達を待つ注文があれば出す", () => {
    render(
      <ShipmentQueueView
        deliverAction={deliverAction}
        groups={[]}
        shipAction={shipAction}
        shipped={SHIPPED_PURCHASES}
      />,
      { wrapper: ShipmentResults },
    );

    expect(screen.getByText("発送済み")).toBeVisible();
    expect(screen.queryByText("発送を待っている注文はありません。")).not.toBeInTheDocument();
  });

  it("配達を待つ注文が無くても、発送を待つ便があれば出す", () => {
    render(
      <ShipmentQueueView
        deliverAction={deliverAction}
        groups={DISPATCH_GROUPS}
        shipAction={shipAction}
        shipped={[]}
      />,
      { wrapper: ShipmentResults },
    );

    expect(screen.getAllByRole("button", { name: "発送する" })).toHaveLength(
      DISPATCH_GROUPS.flatMap(({ purchases }) => purchases).length,
    );
    expect(screen.getByText("配達の確認を待っている注文はありません。")).toBeVisible();
    expect(screen.queryByText("発送を待っている注文はありません。")).not.toBeInTheDocument();
  });

  it("どちらも無ければ、その旨だけを出す", () => {
    render(
      <ShipmentQueueView
        deliverAction={deliverAction}
        groups={[]}
        shipAction={shipAction}
        shipped={[]}
      />,
      { wrapper: ShipmentResults },
    );

    expect(screen.getByText("発送を待っている注文はありません。")).toBeVisible();
    expect(screen.queryByRole("button", { name: "発送する" })).not.toBeInTheDocument();
  });

  it("最後の便が結果を残して消えたら、その結果の下に、何も待っていないことを出す", async () => {
    shipAction.mockResolvedValue(succeededActionState(shipmentCounts({ refused: 1 })));
    const viewOf = (groups: typeof DISPATCH_GROUPS) => (
      <ShipmentQueueView
        deliverAction={deliverAction}
        groups={groups}
        shipAction={shipAction}
        shipped={[]}
      />
    );
    const { rerender } = render(viewOf([SINGLE_PURCHASE_GROUP]), { wrapper: ShipmentResults });

    await userEvent.click(screen.getByRole("button", { name: "発送する" }));
    rerender(viewOf([]));

    expect(
      screen
        .getByRole("region", { name: new RegExp(SINGLE_PURCHASE_GROUP.userId) })
        .compareDocumentPosition(screen.getByText("発送を待っている注文はありません。")),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});
