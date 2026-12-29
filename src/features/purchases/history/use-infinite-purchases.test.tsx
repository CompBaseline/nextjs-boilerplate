// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import type { CursorPage } from "@/model/pagination";
import type { PurchaseHistoryEntry } from "@/model/purchase/purchase";
import { PURCHASE_STATUS } from "@/model/purchase/purchase-status";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const { fetchPurchaseHistoryPage } = vi.hoisted(() => ({
  fetchPurchaseHistoryPage:
    vi.fn<(query: URLSearchParams, signal?: AbortSignal) => Promise<unknown>>(),
}));

vi.mock("@/adapters/client/api/purchases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/client/api/purchases")>()),
  fetchPurchaseHistoryPage,
}));

import type { TimeWindow } from "@/model/time-window";

import { useInfinitePurchases } from "./use-infinite-purchases";

type IntersectionCallback = (entries: readonly { isIntersecting: boolean }[]) => void;

type ObserverRecord = {
  callback: IntersectionCallback;
  targets: Element[];
};

const observers: ObserverRecord[] = [];

class IntersectionObserverStub {
  private readonly record: ObserverRecord;

  constructor(callback: IntersectionCallback) {
    this.record = { callback, targets: [] };
    observers.push(this.record);
  }

  observe(target: Element) {
    this.record.targets.push(target);
  }
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

/** 末尾が見えたことにする。 */
function reachEnd(): void {
  act(() => {
    observers.at(-1)?.callback([{ isIntersecting: true }]);
  });
}

function entryOf(code: string): PurchaseHistoryEntry {
  return {
    code,
    totalAmount: 1_000,
    statusCode: PURCHASE_STATUS.UNPROCESSED,
    statusName: "未処理",
    orderedAt: new Date("2026-08-17"),
  };
}

function pageOf(
  codes: readonly string[],
  nextCursor: string | null = null,
): CursorPage<PurchaseHistoryEntry> {
  return { items: codes.map(entryOf), nextCursor };
}

const PAGE_SIZE = 20;
const WHOLE: TimeWindow = {};

function Subject({
  initial,
  window = WHOLE,
}: {
  initial: CursorPage<PurchaseHistoryEntry>;
  window?: TimeWindow;
}) {
  const { items, loadMore, sentinelRef } = useInfinitePurchases(initial, window, PAGE_SIZE);

  return (
    <>
      <span data-testid="codes">{items.map((item) => item.code).join(",")}</span>
      <span data-testid="status">{loadMore.status}</span>
      {loadMore.status === "failed" ? (
        <button onClick={loadMore.onRetry} type="button">
          読み直す
        </button>
      ) : null}
      <div data-testid="sentinel" ref={sentinelRef} />
    </>
  );
}

beforeEach(() => {
  observers.length = 0;
  refresh.mockClear();
  fetchPurchaseHistoryPage.mockReset();
  vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useInfinitePurchases", () => {
  // ----- 正常系 -----
  it("最初のページを取得せずにそのまま出す", () => {
    render(<Subject initial={pageOf(["a", "b"])} />);

    expect(screen.getByTestId("codes")).toHaveTextContent("a,b");
    expect(fetchPurchaseHistoryPage).not.toHaveBeenCalled();
  });

  it("続きが無ければ読み終えたことを伝える", () => {
    render(<Subject initial={pageOf(["a"])} />);

    expect(screen.getByTestId("status")).toHaveTextContent("exhausted");
  });

  it("末尾へ近づくと続きを継ぎ足す", async () => {
    fetchPurchaseHistoryPage.mockResolvedValue(pageOf(["c"], null));

    render(<Subject initial={pageOf(["a", "b"], "cursor-1")} />);
    reachEnd();

    await waitFor(() => expect(screen.getByTestId("codes")).toHaveTextContent("a,b,c"));
    expect(screen.getByTestId("status")).toHaveTextContent("exhausted");
  });

  it("続きの取得へ、効いている区間と件数と鍵を渡す", async () => {
    fetchPurchaseHistoryPage.mockResolvedValue(pageOf(["c"]));

    render(
      <Subject
        initial={pageOf(["a"], "cursor-1")}
        window={{ after: "2026-07-01T00:00:00+09:00", before: "2026-08-01T00:00:00+09:00" }}
      />,
    );
    reachEnd();

    await waitFor(() => expect(fetchPurchaseHistoryPage).toHaveBeenCalled());

    const params = fetchPurchaseHistoryPage.mock.calls[0]?.[0];

    expect(params?.get("orderedAfter")).toBe("2026-07-01T00:00:00+09:00");
    expect(params?.get("orderedBefore")).toBe("2026-08-01T00:00:00+09:00");
    expect(params?.get("first")).toBe(String(PAGE_SIZE));
    expect(params?.get("after")).toBe("cursor-1");
  });

  it("境界の無い区間では、期間の条件を載せない", async () => {
    fetchPurchaseHistoryPage.mockResolvedValue(pageOf(["c"]));

    render(<Subject initial={pageOf(["a"], "cursor-1")} />);
    reachEnd();

    await waitFor(() => expect(fetchPurchaseHistoryPage).toHaveBeenCalled());

    const params = fetchPurchaseHistoryPage.mock.calls[0]?.[0];

    expect(params?.has("orderedAfter")).toBe(false);
    expect(params?.has("orderedBefore")).toBe(false);
  });

  it("内容が同じまま作り直された最初のページで、積み上げを捨てない", async () => {
    fetchPurchaseHistoryPage.mockResolvedValue(pageOf(["b"], null));

    const { rerender } = render(<Subject initial={pageOf(["a"], "cursor-1")} />);

    reachEnd();
    await waitFor(() => expect(screen.getByTestId("codes")).toHaveTextContent("a,b"));

    // サーバが同じ結果を返し直すと、中身は同じでも別のオブジェクトで届く。
    rerender(<Subject initial={pageOf(["a"], "cursor-1")} />);

    expect(screen.getByTestId("codes")).toHaveTextContent("a,b");
  });

  // ----- 異常系 -----
  it("取得に失敗したら、読み終えた分を残したまま読み直させる", async () => {
    fetchPurchaseHistoryPage.mockRejectedValue(new Error("失敗"));

    render(<Subject initial={pageOf(["a"], "cursor-1")} />);
    reachEnd();

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("failed"));
    expect(screen.getByTestId("codes")).toHaveTextContent("a");
  });

  it("資格情報が切れたら、続きの失敗にせずサーバへ描き直しを頼む", async () => {
    fetchPurchaseHistoryPage.mockRejectedValue(createAppError(ErrorKind.UNAUTHENTICATED));

    render(<Subject initial={pageOf(["a"], "cursor-1")} />);
    reachEnd();

    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(screen.getByTestId("status")).not.toHaveTextContent("failed");
    expect(screen.queryByRole("button", { name: "読み直す" })).not.toBeInTheDocument();
  });

  it("読み直すと、同じ鍵で取り直す", async () => {
    fetchPurchaseHistoryPage.mockRejectedValueOnce(new Error("失敗"));

    render(<Subject initial={pageOf(["a"], "cursor-1")} />);
    reachEnd();
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("failed"));

    fetchPurchaseHistoryPage.mockResolvedValue(pageOf(["b"], null));
    await userEvent.click(screen.getByRole("button", { name: "読み直す" }));

    await waitFor(() => expect(screen.getByTestId("codes")).toHaveTextContent("a,b"));
  });

  it("画面を離れたあとの失敗は、失敗として扱わない", async () => {
    let reject!: (reason: unknown) => void;

    fetchPurchaseHistoryPage.mockReturnValue(
      new Promise((_, rejectPage) => {
        reject = rejectPage;
      }),
    );

    const { unmount } = render(<Subject initial={pageOf(["a"], "cursor-1")} />);

    reachEnd();
    await waitFor(() => expect(fetchPurchaseHistoryPage).toHaveBeenCalled());

    const signal = fetchPurchaseHistoryPage.mock.calls[0]?.[1];

    unmount();

    expect(signal?.aborted).toBe(true);

    reject(new Error("打ち切り"));

    await expect(Promise.resolve().then(() => undefined)).resolves.toBeUndefined();
  });

  it("取得中に隠れた画面が戻ってきたら、読み終えた分を保ったまま続きを読み直せる", async () => {
    let reject!: (reason: unknown) => void;

    fetchPurchaseHistoryPage.mockResolvedValueOnce(pageOf(["b"], "cursor-2"));
    fetchPurchaseHistoryPage.mockReturnValueOnce(
      new Promise((_, rejectPage) => {
        reject = rejectPage;
      }),
    );
    fetchPurchaseHistoryPage.mockResolvedValueOnce(pageOf(["c"], null));

    const subject = <Subject initial={pageOf(["a"], "cursor-1")} />;
    const { rerender } = render(<Activity mode="visible">{subject}</Activity>);

    reachEnd();
    await waitFor(() => expect(screen.getByTestId("codes")).toHaveTextContent("a,b"));
    reachEnd();
    expect(screen.getByTestId("status")).toHaveTextContent("loading");

    const observed = observers.length;

    rerender(<Activity mode="hidden">{subject}</Activity>);
    expect(fetchPurchaseHistoryPage.mock.calls.at(-1)?.[1]?.aborted).toBe(true);
    await act(async () => {
      reject(new Error("打ち切り"));
      await Promise.resolve();
    });
    rerender(<Activity mode="visible">{subject}</Activity>);

    expect(screen.getByTestId("status")).toHaveTextContent("idle");
    expect(screen.getByTestId("codes")).toHaveTextContent("a,b");
    expect(observers).toHaveLength(observed + 1);
    expect(observers.at(-1)?.targets).toEqual([screen.getByTestId("sentinel")]);
    reachEnd();

    await waitFor(() => expect(screen.getByTestId("codes")).toHaveTextContent("a,b,c"));
    expect(fetchPurchaseHistoryPage.mock.calls.at(-1)?.[0].get("after")).toBe("cursor-2");
  });

  it("取得の最中に重ねて取りに行かない", async () => {
    fetchPurchaseHistoryPage.mockReturnValue(new Promise(() => undefined));

    render(<Subject initial={pageOf(["a"], "cursor-1")} />);
    reachEnd();
    reachEnd();

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("loading"));
    expect(fetchPurchaseHistoryPage).toHaveBeenCalledOnce();
  });
});
