// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, startTransition, use, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PersonalContent, PersonalWatch } from "@/components/personal-content";
import { ViewerBoundary } from "@/components/viewer-boundary";
import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import type { CursorPage } from "@/model/pagination";
import type { PurchaseHistoryEntry } from "@/model/purchase/purchase";
import { PURCHASE_STATUS } from "@/model/purchase/purchase-status";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const { fetchPurchaseHistoryPage } = vi.hoisted(() => ({
  fetchPurchaseHistoryPage:
    vi.fn<(query: URLSearchParams, viewer: string, signal?: AbortSignal) => Promise<unknown>>(),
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
  disconnect() {
    observers.splice(observers.indexOf(this.record), 1);
  }
  takeRecords() {
    return [];
  }
}

/** 目印が見えたままの状態。見張り始めたときの 1 回しか知らせない。 */
class AlwaysVisibleObserverStub {
  private isWatching = false;
  private readonly callback: IntersectionCallback;

  constructor(callback: IntersectionCallback) {
    this.callback = callback;
  }

  observe() {
    this.isWatching = true;
    queueMicrotask(() => {
      if (this.isWatching) {
        act(() => this.callback([{ isIntersecting: true }]));
      }
    });
  }

  disconnect() {
    this.isWatching = false;
  }
}

/** 末尾が見えたことにする。 */
function reachEnd(): void {
  act(() => {
    observers.at(-1)?.callback([{ isIntersecting: true }]);
  });
}

/** 末尾が見えたことにし、読んだ続きの後ろを見張り直すまで待つ。文字は、見張りより先に替わる。 */
async function reachEndUntilWatchedAgain(): Promise<void> {
  const watching = observers.at(-1);
  reachEnd();
  await waitFor(() => {
    expect(observers).toHaveLength(1);
    expect(observers.at(-1)).not.toBe(watching);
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

type Page = CursorPage<PurchaseHistoryEntry>;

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
      {loadMore.status === "stopped" ? <p>{loadMore.message}</p> : null}
      {loadMore.status === "failed" ? (
        <button onClick={loadMore.onRetry} type="button">
          読み直す
        </button>
      ) : null}
      <div data-testid="sentinel" ref={sentinelRef} />
    </>
  );
}

/** ルーターと同じように、`refresh` が、届くまで待つ描き直しを自分で始める。 */
function Redrawing({ arrival, initial }: { arrival: Promise<void>; initial: Page }) {
  const [redraw, setRedraw] = useState<Promise<void> | null>(null);
  useEffect(() => {
    refresh.mockImplementation(() => startTransition(() => setRedraw(arrival)));
  }, [arrival]);
  if (redraw !== null) use(redraw);

  return <Subject initial={initial} />;
}

/** 見張られている区画の中に描く。訊いても、答えは得られない。 */
function renderWatched(initial: CursorPage<PurchaseHistoryEntry>) {
  const refuse = vi.fn();
  const watcher = {
    arrive: () => undefined,
    leave: () => undefined,
    reveal: () => true,
    isShown: () => true,
    isConfirmed: () => true,
    hear: () => ({ ask: () => undefined, refuse, look: () => undefined, stop: () => undefined }),
  };
  render(
    <PersonalWatch views={{ views: new Map(), reasons: new Set() }} watcher={watcher}>
      <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
        <Subject initial={initial} />
      </PersonalContent>
    </PersonalWatch>,
  );

  return refuse;
}

beforeEach(() => {
  observers.length = 0;
  refresh.mockReset();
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

  it("1 回読んだ後も終わりが見えたままなら続けて読み、続きが無くなれば止まる", async () => {
    vi.stubGlobal("IntersectionObserver", AlwaysVisibleObserverStub);
    fetchPurchaseHistoryPage
      .mockResolvedValueOnce(pageOf(["b"], "cursor-2"))
      .mockResolvedValueOnce(pageOf([], "cursor-3"))
      .mockResolvedValueOnce(pageOf(["c"], null));
    render(<Subject initial={pageOf(["a"], "cursor-1")} />);

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("exhausted"));
    await act(async () => {});

    expect(screen.getByTestId("codes")).toHaveTextContent("a,b,c");
    expect(fetchPurchaseHistoryPage).toHaveBeenCalledTimes(3);
  });

  it("終わりが見えたまま失敗したら、読み直されるまで繰り返さない", async () => {
    vi.stubGlobal("IntersectionObserver", AlwaysVisibleObserverStub);
    fetchPurchaseHistoryPage.mockRejectedValue(new Error("取得できません"));
    render(<Subject initial={pageOf(["a"], "cursor-1")} />);

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("failed"));
    await act(async () => {});

    expect(fetchPurchaseHistoryPage).toHaveBeenCalledTimes(1);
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

  it("続きの取得へ、画面を開いた人の値を渡す", async () => {
    fetchPurchaseHistoryPage.mockResolvedValue(pageOf(["c"]));

    render(
      <ViewerBoundary viewer="person-reference-00001">
        <Subject initial={pageOf(["a"], "cursor-1")} />
      </ViewerBoundary>,
    );
    reachEnd();

    await waitFor(() => expect(fetchPurchaseHistoryPage).toHaveBeenCalled());
    expect(fetchPurchaseHistoryPage.mock.calls[0]?.[1]).toBe("person-reference-00001");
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

  it("資格情報が切れたらサーバへ描き直しを頼み、描き直す間は読み直しを出さない", async () => {
    fetchPurchaseHistoryPage.mockRejectedValue(createAppError(ErrorKind.UNAUTHENTICATED));
    let redrawn!: () => void;
    const arrival = new Promise<void>((resolve) => {
      redrawn = resolve;
    });

    render(<Redrawing arrival={arrival} initial={pageOf(["a"], "cursor-1")} />);
    reachEnd();

    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(screen.getByTestId("status")).toHaveTextContent("loading");
    expect(screen.queryByRole("button", { name: "読み直す" })).not.toBeInTheDocument();

    await act(async () => redrawn());

    expect(await screen.findByRole("button", { name: "読み直す" })).toBeVisible();
  });

  it("資格情報が切れて描き直した後も同じ一覧が残ったら、自分では取り直さず、押せば続きを読める", async () => {
    vi.stubGlobal("IntersectionObserver", AlwaysVisibleObserverStub);
    fetchPurchaseHistoryPage
      .mockRejectedValueOnce(createAppError(ErrorKind.UNAUTHENTICATED))
      .mockResolvedValue(pageOf(["b"], null));

    render(<Subject initial={pageOf(["a"], "cursor-1")} />);

    const retry = await screen.findByRole("button", { name: "読み直す" });
    expect(refresh).toHaveBeenCalledOnce();
    expect(fetchPurchaseHistoryPage).toHaveBeenCalledOnce();

    await userEvent.click(retry);

    await waitFor(() => expect(screen.getByTestId("codes")).toHaveTextContent("a,b"));
    expect(fetchPurchaseHistoryPage).toHaveBeenCalledTimes(2);
  });

  it("画面を開いた人が変わったら、読み直しを出さずに案内し、続きを取りに行かない", async () => {
    fetchPurchaseHistoryPage
      .mockResolvedValueOnce(pageOf(["b"], "cursor-2"))
      .mockRejectedValue(createAppError(ErrorKind.VIEWER_CHANGED));

    render(<Subject initial={pageOf(["a"], "cursor-1")} />);
    await reachEndUntilWatchedAgain();
    expect(screen.getByTestId("codes")).toHaveTextContent("a,b");
    reachEnd();

    expect(
      await screen.findByText("ログインしている人が変わりました。画面を読み込み直してください。"),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "読み直す" })).not.toBeInTheDocument();
    expect(screen.getByTestId("codes")).toHaveTextContent(/^a,b$/);

    reachEnd();

    expect(fetchPurchaseHistoryPage).toHaveBeenCalledTimes(2);
  });

  it.each([ErrorKind.UNAUTHENTICATED, ErrorKind.PERMISSION_DENIED, ErrorKind.VIEWER_CHANGED])(
    "続きの取得が %s で断られたら、読み終えた分を残したまま、いまの人を 1 度だけ訊く",
    async (kind) => {
      fetchPurchaseHistoryPage.mockRejectedValue(createAppError(kind));

      const refuse = renderWatched(pageOf(["a"], "cursor-1"));
      reachEnd();

      await waitFor(() => expect(refuse).toHaveBeenCalledOnce());
      expect(screen.getByTestId("codes")).toHaveTextContent(/^a$/);
      expect(fetchPurchaseHistoryPage).toHaveBeenCalledOnce();
    },
  );

  it.each([
    { title: "通信の失敗", cause: createAppError(ErrorKind.UNAVAILABLE) },
    { title: "分類の無い失敗", cause: new Error("失敗") },
  ])("$title では、いまの人を訊かない", async ({ cause }) => {
    fetchPurchaseHistoryPage.mockRejectedValue(cause);

    const refuse = renderWatched(pageOf(["a"], "cursor-1"));
    reachEnd();

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("failed"));
    expect(refuse).not.toHaveBeenCalled();
  });

  it("読み直すと、同じ鍵で取り直す", async () => {
    fetchPurchaseHistoryPage.mockRejectedValueOnce(new Error("失敗"));

    render(<Subject initial={pageOf(["a"], "cursor-1")} />);
    reachEnd();
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("failed"));

    fetchPurchaseHistoryPage.mockResolvedValue(pageOf(["b"], null));
    await userEvent.click(screen.getByRole("button", { name: "読み直す" }));

    await waitFor(() => expect(screen.getByTestId("codes")).toHaveTextContent("a,b"));
    expect(fetchPurchaseHistoryPage.mock.calls.map(([query]) => query.get("after"))).toEqual([
      "cursor-1",
      "cursor-1",
    ]);
  });

  it("失敗の後、末尾の通知と読み直しが重なっても、後から始めた方だけを継ぎ足す", async () => {
    const earlier = Promise.withResolvers<CursorPage<PurchaseHistoryEntry>>();
    const later = Promise.withResolvers<CursorPage<PurchaseHistoryEntry>>();
    fetchPurchaseHistoryPage.mockRejectedValueOnce(new Error("失敗"));
    fetchPurchaseHistoryPage.mockReturnValueOnce(earlier.promise);
    fetchPurchaseHistoryPage.mockReturnValueOnce(later.promise);
    render(<Subject initial={pageOf(["a"], "cursor-1")} />);
    reachEnd();
    const retry = await screen.findByRole("button", { name: "読み直す" });

    await act(async () => {
      observers.at(-1)?.callback([{ isIntersecting: true }]);
      retry.click();
    });
    expect(fetchPurchaseHistoryPage).toHaveBeenCalledTimes(3);
    await act(async () => later.resolve(pageOf(["b"], null)));
    await act(async () => earlier.resolve(pageOf(["c"], "cursor-2")));

    expect(screen.getByTestId("codes")).toHaveTextContent(/^a,b$/);
    expect(screen.getByTestId("status")).toHaveTextContent("exhausted");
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

    const signal = fetchPurchaseHistoryPage.mock.calls[0]?.[2];

    unmount();

    expect(signal?.aborted).toBe(true);

    await act(async () => reject(createAppError(ErrorKind.UNAUTHENTICATED)));

    expect(refresh).not.toHaveBeenCalled();
  });

  it("取得の最中に画面を離れて戻ったら、離れる前の取得を捨てて、続きを取り直せる", async () => {
    let answerLeft!: (page: CursorPage<PurchaseHistoryEntry>) => void;
    fetchPurchaseHistoryPage
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answerLeft = resolve;
        }),
      )
      .mockResolvedValueOnce(pageOf(["b"], null));
    const screenOf = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Subject initial={pageOf(["a"], "cursor-1")} />
      </Activity>
    );

    const { rerender } = render(screenOf("visible"));
    reachEnd();
    await waitFor(() => expect(fetchPurchaseHistoryPage).toHaveBeenCalledOnce());
    rerender(screenOf("hidden"));
    rerender(screenOf("visible"));
    reachEnd();
    await waitFor(() => expect(screen.getByTestId("codes")).toHaveTextContent("a,b"));
    await act(async () => answerLeft(pageOf(["c"], null)));

    expect(screen.getByTestId("codes")).toHaveTextContent(/^a,b$/);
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

    await reachEndUntilWatchedAgain();
    expect(screen.getByTestId("codes")).toHaveTextContent("a,b");
    reachEnd();
    expect(screen.getByTestId("status")).toHaveTextContent("loading");

    rerender(<Activity mode="hidden">{subject}</Activity>);
    expect(fetchPurchaseHistoryPage.mock.calls.at(-1)?.[2]?.aborted).toBe(true);
    await act(async () => {
      reject(new Error("打ち切り"));
      await Promise.resolve();
    });
    rerender(<Activity mode="visible">{subject}</Activity>);

    expect(screen.getByTestId("status")).toHaveTextContent("idle");
    expect(screen.getByTestId("codes")).toHaveTextContent("a,b");
    expect(observers.map(({ targets }) => targets)).toEqual([[screen.getByTestId("sentinel")]]);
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
