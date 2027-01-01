// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { getMyPurchases } = vi.hoisted(() => ({ getMyPurchases: vi.fn() }));

vi.mock("@/adapters/server/api/purchases", () => ({ getMyPurchases }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

// 続きを読む側へ何が渡ったかを見るため、本物を包んで呼び出しだけ記録する。差し替えてしまうと
// 同じファイルの並びと a11y の検査が中身を失う。
vi.mock("./ui/infinite-list/infinite-list", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ui/infinite-list/infinite-list")>();

  return { ...actual, PurchaseInfiniteList: vi.fn(actual.PurchaseInfiniteList) };
});

import { PURCHASE_STATUS } from "@/model/purchase/purchase-status";

import { HISTORY_ENTRIES } from "../purchases.fixture";
import { PURCHASE_PAGE_SIZE } from "./query";
import { PurchaseHistoryResults } from "./results";
import { PurchaseInfiniteList } from "./ui/infinite-list/infinite-list";

beforeEach(() => {
  getMyPurchases.mockReset().mockResolvedValue({ items: HISTORY_ENTRIES, nextCursor: null });
  vi.mocked(PurchaseInfiniteList).mockClear();
});

describe("PurchaseHistoryResults", () => {
  it("全期間では境界を持たない条件で先頭ページを引く", async () => {
    render(await PurchaseHistoryResults({ period: { kind: "all" } }));

    expect(getMyPurchases).toHaveBeenCalledWith({
      first: PURCHASE_PAGE_SIZE,
      includeOtherUsers: false,
    });
  });

  it("効いている期間を区間へ解いて渡す", async () => {
    render(await PurchaseHistoryResults({ period: { kind: "month", month: "2026-07" } }));

    expect(getMyPurchases).toHaveBeenCalledWith({
      first: PURCHASE_PAGE_SIZE,
      includeOtherUsers: false,
      orderedAfter: "2026-07-01T00:00:00+09:00",
      orderedBefore: "2026-08-01T00:00:00+09:00",
    });
  });

  it("相対の期間でも、先頭ページと続きの取得が同じ区間を見る", async () => {
    render(await PurchaseHistoryResults({ period: { kind: "recent", days: 30 } }));

    const [condition] = getMyPurchases.mock.calls[0] ?? [];
    const [listProps] = vi.mocked(PurchaseInfiniteList).mock.calls[0] ?? [];

    expect(listProps?.window).toEqual({
      after: condition.orderedAfter,
      before: condition.orderedBefore,
    });
    expect(Date.parse(condition.orderedBefore) - Date.parse(condition.orderedAfter)).toBe(
      30 * 24 * 60 * 60 * 1000,
    );
  });

  it("取れた購入を、詳細への行き先つきで並べる", async () => {
    render(await PurchaseHistoryResults({ period: { kind: "all" } }));

    expect(screen.getAllByRole("listitem")).toHaveLength(HISTORY_ENTRIES.length);
    expect(screen.getAllByRole("link")[0]).toHaveAttribute(
      "href",
      `/purchases/${HISTORY_ENTRIES[0]?.code}`,
    );
  });

  it("取り直した先頭ページは、件数が同じでも中身が変わっていれば置き換える", async () => {
    const [first, ...rest] = HISTORY_ENTRIES;
    const added = { ...HISTORY_ENTRIES[0], code: "0195f0c2-0000-7000-9000-000000000099" };
    const { rerender } = render(await PurchaseHistoryResults({ period: { kind: "all" } }));

    getMyPurchases.mockResolvedValue({ items: [added, ...rest], nextCursor: null });
    rerender(await PurchaseHistoryResults({ period: { kind: "all" } }));

    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));

    expect(hrefs).toHaveLength(HISTORY_ENTRIES.length);
    expect(hrefs).toContain(`/purchases/${added.code}`);
    expect(hrefs).not.toContain(`/purchases/${first?.code}`);
  });

  it("取り直した先頭ページは、同じ購入の状態だけが変わっていても置き換える", async () => {
    const [first, ...rest] = HISTORY_ENTRIES;
    const paid = {
      ...HISTORY_ENTRIES[0],
      statusCode: PURCHASE_STATUS.PAID,
      statusName: "支払い済み",
    };
    const { rerender } = render(await PurchaseHistoryResults({ period: { kind: "all" } }));

    expect(screen.getByText(first?.statusName ?? "")).toBeVisible();

    getMyPurchases.mockResolvedValue({ items: [paid, ...rest], nextCursor: null });
    rerender(await PurchaseHistoryResults({ period: { kind: "all" } }));

    expect(screen.getByText("支払い済み")).toBeVisible();
    expect(screen.queryByText(first?.statusName ?? "")).not.toBeInTheDocument();
  });

  it("取り直した先頭ページが同じでも、区間が変わっていれば一覧を作り直し、同じなら残す", async () => {
    const { rerender } = render(await PurchaseHistoryResults({ period: { kind: "all" } }));
    const [row] = screen.getAllByRole("listitem");

    rerender(await PurchaseHistoryResults({ period: { kind: "all" } }));
    expect(row).toBeInTheDocument();

    rerender(await PurchaseHistoryResults({ period: { kind: "month", month: "2026-07" } }));
    expect(row).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(HISTORY_ENTRIES.length);
  });

  it("全期間に購入が 1 件も無ければ、空であることを表示する", async () => {
    getMyPurchases.mockResolvedValue({ items: [], nextCursor: null });

    render(await PurchaseHistoryResults({ period: { kind: "all" } }));

    expect(screen.getByText("購入がまだありません。")).toBeVisible();
  });

  it("絞り込んだ結果が 0 件なら、全期間で見直す導線を出す", async () => {
    getMyPurchases.mockResolvedValue({ items: [], nextCursor: null });

    render(await PurchaseHistoryResults({ period: { kind: "recent", days: 7 } }));

    expect(screen.getByText("この期間の購入はありません。")).toBeVisible();
    expect(screen.getByRole("link", { name: "全期間で見る" })).toHaveAttribute(
      "href",
      "/purchases",
    );
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(await PurchaseHistoryResults({ period: { kind: "all" } }));

    expect((await axe(container)).violations).toEqual([]);
  });

  it("並べるものが無いときも a11y 自動検査に違反しない", async () => {
    getMyPurchases.mockResolvedValue({ items: [], nextCursor: null });

    const { container } = render(await PurchaseHistoryResults({ period: { kind: "all" } }));

    expect((await axe(container)).violations).toEqual([]);
  });
});
