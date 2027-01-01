// @vitest-environment jsdom

import { act, render, screen, within } from "@testing-library/react";
import { type ReactNode, use } from "react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { ShipmentQueueResults } = vi.hoisted(() => ({
  ShipmentQueueResults: vi.fn(() => <p>便の並び</p>),
}));

vi.mock("./results", () => ({ ShipmentQueueResults }));
vi.mock("./ui/skeleton/skeleton", () => ({
  ShipmentQueueSkeleton: () => <p>一覧の待機表示</p>,
}));
vi.mock("./ui/shipment-results/shipment-results", () => ({
  ShipmentResults: ({ children }: { children: ReactNode }) => (
    <section aria-label="結果の持ち主">{children}</section>
  ),
}));

import { ShipmentQueuePageContent } from "./page-content";

const shipAction = vi.fn();
const deliverAction = vi.fn();

describe("ShipmentQueuePageContent", () => {
  it("取得の待ちを一覧本体だけに掛ける", () => {
    render(<ShipmentQueuePageContent deliverAction={deliverAction} shipAction={shipAction} />);

    expect(screen.getByText("便の並び")).toBeVisible();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <ShipmentQueuePageContent deliverAction={deliverAction} shipAction={shipAction} />,
    );

    expect((await axe(container)).violations).toEqual([]);
  });

  it("2 つの送信先をそのまま一覧へ渡す", () => {
    render(<ShipmentQueuePageContent deliverAction={deliverAction} shipAction={shipAction} />);

    expect(ShipmentQueueResults).toHaveBeenCalledWith({ shipAction, deliverAction }, undefined);
  });

  it("一覧を待っている間も、発送の結果の持ち主は外側に在る", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    ShipmentQueueResults.mockImplementation(() => {
      use(promise);

      return <p>便の並び</p>;
    });

    await act(async () => {
      render(<ShipmentQueuePageContent deliverAction={deliverAction} shipAction={shipAction} />);
    });
    const holder = screen.getByRole("region", { name: "結果の持ち主" });
    const shownWhileWaiting = within(holder).queryByText("便の並び");
    const isSkeletonShown = within(holder).queryByText("一覧の待機表示") !== null;
    await act(async () => resolve());

    expect(shownWhileWaiting).not.toBeInTheDocument();
    expect(isSkeletonShown).toBe(true);
    expect(within(holder).getByText("便の並び")).toBeVisible();
  });
});
