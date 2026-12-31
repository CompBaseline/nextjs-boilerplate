// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { getShippablePurchases, getShippedPurchases } = vi.hoisted(() => ({
  getShippablePurchases: vi.fn(),
  getShippedPurchases: vi.fn(),
}));

vi.mock("@/adapters/server/api/purchases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/server/api/purchases")>()),
  getShippablePurchases,
  getShippedPurchases,
}));

import { ShipmentQueueResults } from "./results";
import { DISPATCH_GROUPS, SHIPPED_PURCHASES } from "./shipments.fixture";
import { ShipmentResults } from "./ui/shipment-results/shipment-results";

const shipAction = vi.fn();
const deliverAction = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  getShippablePurchases.mockResolvedValue(DISPATCH_GROUPS);
  getShippedPurchases.mockResolvedValue({ items: SHIPPED_PURCHASES, nextCursor: null });
});

describe("ShipmentQueueResults", () => {
  it("取得した便をそのまま描く", async () => {
    render(await ShipmentQueueResults({ shipAction, deliverAction }), {
      wrapper: ShipmentResults,
    });

    expect(screen.getByText(DISPATCH_GROUPS[0]?.userId ?? "")).toBeVisible();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(await ShipmentQueueResults({ shipAction, deliverAction }), {
      wrapper: ShipmentResults,
    });

    expect((await axe(container)).violations).toEqual([]);
  });

  it("取得した発送済みの注文もそのまま描く", async () => {
    render(await ShipmentQueueResults({ shipAction, deliverAction }), {
      wrapper: ShipmentResults,
    });

    expect(screen.getByText(SHIPPED_PURCHASES[0]?.code ?? "")).toBeVisible();
  });

  it("続きが無くなるまで読み、注文を古い順に並べる", async () => {
    const [older, newer] = SHIPPED_PURCHASES;
    const newest = { ...newer, code: "0195f0c2-0000-7000-9000-000000000019" };
    getShippedPurchases.mockResolvedValueOnce({ items: [newest, newer], nextCursor: "cursor-1" });
    getShippedPurchases.mockResolvedValueOnce({ items: [older], nextCursor: null });

    render(await ShipmentQueueResults({ shipAction, deliverAction }), {
      wrapper: ShipmentResults,
    });

    expect(getShippedPurchases.mock.calls).toEqual([[200], [200, "cursor-1"]]);
    expect(
      screen.getAllByText(/^0195f0c2-0000-7000-9000-00000000001/).map((code) => code.textContent),
    ).toEqual([older?.code, newer?.code, newest.code]);
    expect(screen.queryByText(/これより古い注文は/)).not.toBeInTheDocument();
  });

  it("10 回読んでも続きがあれば、そこで止め、欠けた注文があることを伝える", async () => {
    getShippedPurchases.mockImplementation(async (_first: number, after = "0") => ({
      items: [{ ...SHIPPED_PURCHASES[0], code: `order-${after}` }],
      nextCursor: String(Number(after) + 1),
    }));

    render(await ShipmentQueueResults({ shipAction, deliverAction }), {
      wrapper: ShipmentResults,
    });

    expect(getShippedPurchases).toHaveBeenCalledTimes(10);
    expect(screen.getByText(/新しい 10 件だけを古い順に並べています/)).toBeVisible();
    expect(screen.getAllByText(/^order-/).map((code) => code.textContent)).toEqual(
      [9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map((index) => `order-${index}`),
    );
  });

  it("10 回目で読み終えたら、欠けた注文があるとは言わない", async () => {
    getShippedPurchases.mockImplementation(async (_first: number, after = "0") => ({
      items: [{ ...SHIPPED_PURCHASES[0], code: `order-${after}` }],
      nextCursor: after === "9" ? null : String(Number(after) + 1),
    }));

    render(await ShipmentQueueResults({ shipAction, deliverAction }), {
      wrapper: ShipmentResults,
    });

    expect(screen.getAllByText(/^order-/)).toHaveLength(10);
    expect(screen.queryByText(/これより古い注文は/)).not.toBeInTheDocument();
  });

  it("2 つの取得をどちらも行う", async () => {
    await ShipmentQueueResults({ shipAction, deliverAction });

    expect(getShippablePurchases).toHaveBeenCalledOnce();
    expect(getShippedPurchases).toHaveBeenCalledOnce();
  });

  it("取得の失敗を握り潰さない", async () => {
    getShippablePurchases.mockRejectedValueOnce(new Error("接続できません"));

    await expect(ShipmentQueueResults({ shipAction, deliverAction })).rejects.toThrow(
      "接続できません",
    );
  });

  it("発送済みの取得が失敗しても握り潰さない", async () => {
    getShippedPurchases.mockRejectedValueOnce(new Error("接続できません"));

    await expect(ShipmentQueueResults({ shipAction, deliverAction })).rejects.toThrow(
      "接続できません",
    );
  });
});
