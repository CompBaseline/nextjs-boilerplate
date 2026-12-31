// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { restartScreen } from "@/components/design-system/navigation/screen-link/use-screen-restarts";
import type { CursorPage } from "@/model/pagination";
import type { PurchaseHistoryEntry } from "@/model/purchase/purchase";
import { PURCHASE_STATUS } from "@/model/purchase/purchase-status";
import type { InfinitePurchases } from "../../use-infinite-purchases";

const { useInfinitePurchases } = vi.hoisted(() => ({ useInfinitePurchases: vi.fn() }));

vi.mock("../../use-infinite-purchases", () => ({ useInfinitePurchases }));

import { PurchaseInfiniteList } from "./infinite-list";

const ENTRY: PurchaseHistoryEntry = {
  code: "0195f0c2-0000-7000-9000-000000000001",
  totalAmount: 21_287,
  statusCode: PURCHASE_STATUS.UNPROCESSED,
  statusName: "未処理",
  orderedAt: new Date("2026-08-17T10:30:00+09:00"),
};

const NEXT: PurchaseHistoryEntry = { ...ENTRY, code: "0195f0c2-0000-7000-9000-000000000002" };

const INITIAL: CursorPage<PurchaseHistoryEntry> = { items: [ENTRY], nextCursor: null };

describe("PurchaseInfiniteList", () => {
  it("読み進めた購入を、詳細への行き先つきで並べる", () => {
    useInfinitePurchases.mockReturnValue({
      items: [ENTRY],
      loadMore: { status: "exhausted" },
      sentinelRef: { current: null },
    });

    render(<PurchaseInfiniteList initial={INITIAL} pageSize={20} window={{}} />);

    expect(screen.getByRole("link")).toHaveAttribute("href", `/purchases/${ENTRY.code}`);
  });

  it("最初のページと効いている期間と件数を、そのまま取得へ渡す", () => {
    useInfinitePurchases.mockReturnValue({
      items: [],
      loadMore: { status: "exhausted" },
      sentinelRef: { current: null },
    });
    const window = { after: "2026-07-01T00:00:00+09:00" } as const;

    render(<PurchaseInfiniteList initial={INITIAL} pageSize={20} window={window} />);

    expect(useInfinitePurchases).toHaveBeenCalledWith(INITIAL, window, 20);
  });

  it("続きの読み込みの状態をそのまま見せる", () => {
    useInfinitePurchases.mockReturnValue({
      items: [ENTRY],
      loadMore: { status: "loading" },
      sentinelRef: { current: null },
    });

    render(<PurchaseInfiniteList initial={INITIAL} pageSize={20} window={{}} />);

    expect(screen.getByRole("status", { name: "続きを読み込んでいます" })).toBeInTheDocument();
  });

  it("いまの画面を開き直すと、読み進めた分を捨てて最初のページから始める", async () => {
    useInfinitePurchases.mockImplementation((initial: CursorPage<PurchaseHistoryEntry>) => {
      const [items, setItems] = useState(initial.items);
      const onRetry = () => setItems((loaded) => [...loaded, NEXT]);

      return { items, loadMore: { status: "failed", onRetry }, sentinelRef: { current: null } };
    });
    render(<PurchaseInfiniteList initial={INITIAL} pageSize={20} window={{}} />);
    await userEvent.click(screen.getByRole("button", { name: "もう一度読み込む" }));
    expect(screen.getAllByRole("link")).toHaveLength(2);

    act(() => restartScreen("/purchases"));

    expect(screen.getByRole("link")).toHaveAttribute("href", `/purchases/${ENTRY.code}`);
  });

  it.each([
    { name: "続きが足されたら、最初に足された購入", added: [NEXT] },
    { name: "何も足されずに読み終えたら、件数", added: [] },
  ])("読み直すと、読み込む間は枠に focus を置き、$nameへ移す", async ({ added }) => {
    const answered = Promise.withResolvers<void>();
    const sentinelRef = createRef<HTMLDivElement>();
    useInfinitePurchases.mockImplementation(
      (initial: CursorPage<PurchaseHistoryEntry>): InfinitePurchases => {
        const [items, setItems] = useState(initial.items);
        const [phase, setPhase] = useState<"failed" | "loading" | "exhausted">("failed");
        const onRetry = () => {
          setPhase("loading");
          answered.promise.then(() => {
            setItems((loaded) => [...loaded, ...added]);
            setPhase("exhausted");
          });
        };

        return {
          items,
          loadMore: phase === "failed" ? { status: phase, onRetry } : { status: phase },
          sentinelRef,
        };
      },
    );
    render(<PurchaseInfiniteList initial={INITIAL} pageSize={20} window={{}} />);

    screen.getByRole("button", { name: "もう一度読み込む" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(
      screen.getByRole("status", { name: "続きを読み込んでいます" }).parentElement,
    ).toHaveFocus();
    await act(async () => answered.resolve());

    const target =
      added.length > 0 ? screen.getAllByRole("link")[1] : screen.getByText("1 件を表示中");
    expect(target).toHaveFocus();
  });

  it("a11y 自動検査に違反しない", async () => {
    useInfinitePurchases.mockReturnValue({
      items: [ENTRY],
      loadMore: { status: "exhausted" },
      sentinelRef: { current: null },
    });

    const { container } = render(
      <PurchaseInfiniteList initial={INITIAL} pageSize={20} window={{}} />,
    );

    expect((await axe(container)).violations).toEqual([]);
  });
});
