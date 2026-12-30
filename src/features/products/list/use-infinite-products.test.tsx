// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PRODUCT_LIST_MAX_ITEMS } from "@/adapters/client/api/products";
import { restartOnNextRender } from "@/components/design-system/navigation/screen-link/use-screen-restarts";
import type { CursorPage } from "@/model/pagination";
import type { ProductListItem } from "@/model/product/product";
import { toProductId } from "@/model/product/product";

const { fetchProductListPage } = vi.hoisted(() => ({ fetchProductListPage: vi.fn() }));

vi.mock("@/adapters/client/api/products", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/client/api/products")>()),
  fetchProductListPage,
}));

import type { ProductListSelection } from "../facade/list-url/list-url";
import { COUNT_KEY, CURSOR_KEY } from "../facade/list-url/list-url";
import { PRODUCT_PAGE_SIZE } from "./page-size";
import { useInfiniteProducts } from "./use-infinite-products";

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

const NO_QUERY: Readonly<Record<string, string>> = {};

function itemOf(name: string): ProductListItem {
  return {
    id: toProductId(name),
    name,
    price: "1980.00",
    quantity: 4,
    categoryName: "デスク周り",
    statusName: "公開中",
    imageUrl: null,
  };
}

function pageOf(
  names: readonly string[],
  nextCursor: string | null = null,
): CursorPage<ProductListItem> {
  return { items: names.map(itemOf), nextCursor };
}

function deferredPage() {
  let settle!: {
    resolve: (page: CursorPage<ProductListItem>) => void;
    reject: (reason: unknown) => void;
  };
  const promise = new Promise<CursorPage<ProductListItem>>((resolve, reject) => {
    settle = { resolve, reject };
  });

  return { promise, ...settle };
}

type ProbeProps = {
  initial: CursorPage<ProductListItem>;
  query?: ProductListSelection;
  sentinel?: boolean;
};

function Probe({ initial, query = NO_QUERY, sentinel = true }: ProbeProps) {
  const { items, loadMore, sentinelRef } = useInfiniteProducts(initial, query);

  return (
    <div>
      <ul>
        {items.map((item) => (
          <li key={item.id}>{item.name}</li>
        ))}
      </ul>
      <p>{loadMore.status}</p>
      {loadMore.status === "failed" ? (
        <button onClick={loadMore.onRetry} type="button">
          読み直す
        </button>
      ) : null}
      {sentinel ? <div data-testid="sentinel" ref={sentinelRef} /> : null}
    </div>
  );
}

function seeSentinel(isIntersecting: boolean): void {
  const observer = observers.at(-1);

  if (observer === undefined) {
    throw new Error("目印の観測が始まっていません");
  }

  act(() => observer.callback([{ isIntersecting }]));
}

/** 目印が見えたことにし、読んだ続きの後ろを見張り直すまで待つ。文字は、見張りより先に替わる。 */
async function seeSentinelUntilWatchedAgain(): Promise<void> {
  const watching = observers.at(-1);
  seeSentinel(true);
  await waitFor(() => expect(observers.at(-1)).not.toBe(watching));
}

function loadedCountInUrl(): string | null {
  return new URL(window.location.href).searchParams.get(COUNT_KEY);
}

async function clickRetry(): Promise<void> {
  await userEvent.click(screen.getByRole("button", { name: "読み直す" }));
}

function signalOfLastFetch(): AbortSignal {
  const found: unknown = fetchProductListPage.mock.calls.at(-1)?.[1];

  if (!(found instanceof AbortSignal)) {
    throw new Error("取得へ打ち切りの手段が渡されていません");
  }

  return found;
}

describe("useInfiniteProducts", () => {
  beforeEach(() => {
    fetchProductListPage.mockReset();
    observers.length = 0;
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    window.history.replaceState(null, "", "/products");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("続きを読むと読み込み済みへ積み上げる", async () => {
    fetchProductListPage.mockResolvedValue(pageOf(["スタンドライト"]));
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);

    seeSentinel(true);

    expect(await screen.findByText("スタンドライト")).toBeVisible();
    expect(screen.getByText("折りたたみ椅子")).toBeVisible();
  });

  it("続きを読み終えたら読み終えた姿になる", async () => {
    fetchProductListPage.mockResolvedValue(pageOf(["スタンドライト"], null));
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);

    seeSentinel(true);

    expect(await screen.findByText("exhausted")).toBeVisible();
  });

  it("いまの検索条件を続きの取得へ引き継ぐ", async () => {
    fetchProductListPage.mockResolvedValue(pageOf(["スタンドライト"]));
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} query={{ keyword: "椅子" }} />);

    seeSentinel(true);
    await screen.findByText("スタンドライト");

    expect(fetchProductListPage.mock.calls[0]?.[0].toString()).toBe(
      new URLSearchParams({
        keyword: "椅子",
        [COUNT_KEY]: String(PRODUCT_PAGE_SIZE),
        [CURSOR_KEY]: "cursor-1",
      }).toString(),
    );
    expect(fetchProductListPage).toHaveBeenCalledWith(
      expect.any(URLSearchParams),
      expect.any(AbortSignal),
    );
  });

  it("末尾の目印が見えたら続きを読む", async () => {
    fetchProductListPage.mockResolvedValue(pageOf(["スタンドライト"]));
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);

    seeSentinel(true);

    expect(await screen.findByText("スタンドライト")).toBeVisible();
  });

  it("末尾の目印がまだ見えていなければ読まない", () => {
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);

    seeSentinel(false);

    expect(fetchProductListPage).not.toHaveBeenCalled();
  });

  it("終端では末尾の目印を見張らない", () => {
    render(<Probe initial={pageOf(["折りたたみ椅子"], null)} />);

    expect(observers).toHaveLength(0);
  });

  it("目印が置かれていなければ見張らない", () => {
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} sentinel={false} />);

    expect(observers).toHaveLength(0);
  });

  it("読み進めた件数を URL へ書き戻す", async () => {
    const routerState = { router: "印" };

    window.history.replaceState(routerState, "", "/products");
    fetchProductListPage.mockResolvedValue(pageOf(["スタンドライト"], "cursor-2"));
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);
    const entries = window.history.length;

    seeSentinel(true);
    await screen.findByText("スタンドライト");

    await waitFor(() => expect(loadedCountInUrl()).toBe("2"));
    expect(window.location.pathname).toBe("/products");
    expect(window.history).toHaveLength(entries);
    expect(window.history.state).toEqual(routerState);
  });

  it("隠れている間に開き直すよう求められたら、戻ってきても、捨てられる件数を URL へ書かない", async () => {
    fetchProductListPage.mockResolvedValue(pageOf(["スタンドライト"], "cursor-2"));
    const probe = <Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />;
    const view = render(<Activity mode="visible">{probe}</Activity>);
    seeSentinel(true);
    await waitFor(() => expect(loadedCountInUrl()).toBe("2"));

    view.rerender(<Activity mode="hidden">{probe}</Activity>);
    window.history.replaceState(null, "", "/products");
    restartOnNextRender("/products");
    view.rerender(<Activity mode="visible">{probe}</Activity>);

    expect(screen.getByText("スタンドライト")).toBeVisible();
    expect(loadedCountInUrl()).toBeNull();
  });

  it("開いただけでは URL も履歴の件数も変えない", () => {
    const entries = window.history.length;

    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);

    expect(window.location.href).toBe(new URL("/products", window.location.origin).href);
    expect(window.history).toHaveLength(entries);
  });

  it("0 件の一覧を開いても URL へ件数を書かない", () => {
    render(<Probe initial={pageOf([])} />);

    expect(screen.getByText("exhausted")).toBeVisible();
    expect(loadedCountInUrl()).toBeNull();
  });

  it("件数を持つ URL で開いて読み進めなければ、その件数を残す", () => {
    window.history.replaceState(null, "", `/products?${COUNT_KEY}=48`);

    render(<Probe initial={pageOf(["折りたたみ椅子"], null)} />);

    expect(loadedCountInUrl()).toBe("48");
  });

  it("読めない件数を持つ URL で読み進めたら、ほかの条件を残して件数だけを書き直す", async () => {
    window.history.replaceState(null, "", `/products?keyword=lamp&${COUNT_KEY}=999`);
    fetchProductListPage.mockResolvedValue(pageOf(["スタンドライト"], "cursor-2"));
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} query={{ keyword: "lamp" }} />);

    seeSentinel(true);
    await screen.findByText("スタンドライト");

    await waitFor(() => expect(loadedCountInUrl()).toBe("2"));
    expect(new URL(window.location.href).searchParams.get("keyword")).toBe("lamp");
  });

  it("上限を超えて読み進めても URL へは上限までしか書かない", async () => {
    const names = Array.from({ length: PRODUCT_LIST_MAX_ITEMS }, (_, index) => `商品 ${index}`);

    fetchProductListPage.mockResolvedValue(pageOf(["スタンドライト"]));
    render(<Probe initial={pageOf(names, "cursor-1")} />);

    seeSentinel(true);
    await screen.findByText("スタンドライト");

    await waitFor(() => expect(loadedCountInUrl()).toBe(String(PRODUCT_LIST_MAX_ITEMS)));
  });

  it("読み終えた後に目印が見えても読まない", async () => {
    fetchProductListPage.mockResolvedValue(pageOf(["スタンドライト"], null));
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);
    seeSentinel(true);
    await screen.findByText("exhausted");

    seeSentinel(true);

    expect(fetchProductListPage).toHaveBeenCalledTimes(1);
  });

  it("1 回読んだ後も終わりが見えたままなら続けて読み、続きが無くなれば止まる", async () => {
    vi.stubGlobal("IntersectionObserver", AlwaysVisibleObserverStub);
    fetchProductListPage
      .mockResolvedValueOnce(pageOf(["スタンドライト"], "cursor-2"))
      .mockResolvedValueOnce(pageOf([], "cursor-3"))
      .mockResolvedValueOnce(pageOf(["フロアライト"], null));
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);

    expect(await screen.findByText("exhausted")).toBeVisible();
    await act(async () => {});

    expect(screen.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
      "折りたたみ椅子",
      "スタンドライト",
      "フロアライト",
    ]);
    expect(fetchProductListPage).toHaveBeenCalledTimes(3);
  });

  it("終わりが見えたまま失敗したら、読み直されるまで繰り返さない", async () => {
    vi.stubGlobal("IntersectionObserver", AlwaysVisibleObserverStub);
    fetchProductListPage.mockRejectedValue(new Error("取得できません"));
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);

    expect(await screen.findByText("failed")).toBeVisible();
    await act(async () => {});

    expect(fetchProductListPage).toHaveBeenCalledTimes(1);
  });

  it("取得中は二重に読まない", () => {
    const pending = deferredPage();

    fetchProductListPage.mockReturnValue(pending.promise);
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);

    seeSentinel(true);
    seeSentinel(true);

    expect(fetchProductListPage).toHaveBeenCalledTimes(1);
    expect(screen.getByText("loading")).toBeVisible();
  });

  it("取得に失敗したら失敗を伝え、読み込み済みは消さない", async () => {
    fetchProductListPage.mockRejectedValue(new Error("取得できません"));
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);

    seeSentinel(true);

    expect(await screen.findByText("failed")).toBeVisible();
    expect(screen.getByText("折りたたみ椅子")).toBeVisible();
  });

  it("失敗したときだけ読み直す手段を渡す", async () => {
    fetchProductListPage.mockRejectedValue(new Error("取得できません"));
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);
    expect(screen.queryByRole("button", { name: "読み直す" })).not.toBeInTheDocument();

    seeSentinel(true);

    expect(await screen.findByRole("button", { name: "読み直す" })).toBeVisible();
  });

  it("読み直せば失敗の表示が消える", async () => {
    fetchProductListPage.mockRejectedValueOnce(new Error("取得できません"));
    fetchProductListPage.mockResolvedValueOnce(pageOf(["スタンドライト"], "cursor-2"));
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);
    seeSentinel(true);
    await screen.findByText("failed");

    await clickRetry();

    expect(await screen.findByText("スタンドライト")).toBeVisible();
    expect(screen.getByText("idle")).toBeVisible();
  });

  it("画面を離れたら取得中の要求を打ち切る", async () => {
    const pending = deferredPage();

    fetchProductListPage.mockReturnValue(pending.promise);
    const view = render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);
    seeSentinel(true);
    const signal = signalOfLastFetch();
    expect(signal.aborted).toBe(false);

    view.unmount();
    await act(async () => {
      pending.reject(new Error("打ち切りました"));
      await Promise.resolve();
    });

    expect(signal.aborted).toBe(true);
  });

  it("取得中に隠れた画面が戻ってきたら、読み込み済みを保ったまま続きを読み直せる", async () => {
    const pending = deferredPage();

    fetchProductListPage.mockResolvedValueOnce(pageOf(["スタンドライト"], "cursor-2"));
    fetchProductListPage.mockReturnValueOnce(pending.promise);
    fetchProductListPage.mockResolvedValueOnce(pageOf(["本棚"]));
    const probe = <Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />;
    const view = render(<Activity mode="visible">{probe}</Activity>);
    await seeSentinelUntilWatchedAgain();
    expect(screen.getByText("スタンドライト")).toBeVisible();
    seeSentinel(true);
    const observed = observers.length;

    view.rerender(<Activity mode="hidden">{probe}</Activity>);
    await act(async () => {
      pending.reject(new Error("打ち切りました"));
      await Promise.resolve();
    });
    view.rerender(<Activity mode="visible">{probe}</Activity>);
    expect(screen.getByText("idle")).toBeVisible();
    expect(screen.getByText("スタンドライト")).toBeVisible();
    expect(observers).toHaveLength(observed + 1);
    expect(observers.at(-1)?.targets).toEqual([screen.getByTestId("sentinel")]);
    seeSentinel(true);

    expect(await screen.findByText("本棚")).toBeVisible();
    expect(fetchProductListPage.mock.calls.at(-1)?.[0].get(CURSOR_KEY)).toBe("cursor-2");
  });

  it("取得中に隠れた画面へすぐ戻ると、打ち切った結果を待たずに続きを読み直し、打ち切った分を失敗にしない", async () => {
    const aborted = deferredPage();
    const resumed = deferredPage();

    fetchProductListPage.mockReturnValueOnce(aborted.promise);
    fetchProductListPage.mockReturnValueOnce(resumed.promise);
    const probe = <Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />;
    const view = render(<Activity mode="visible">{probe}</Activity>);
    seeSentinel(true);

    view.rerender(<Activity mode="hidden">{probe}</Activity>);
    expect(signalOfLastFetch().aborted).toBe(true);
    view.rerender(<Activity mode="visible">{probe}</Activity>);
    seeSentinel(true);
    await act(async () => aborted.reject(new Error("打ち切りました")));
    expect(screen.getByText("loading")).toBeVisible();

    await act(async () => resumed.resolve(pageOf(["本棚"])));
    expect(screen.getByText("本棚")).toBeVisible();
    expect(screen.getByText("exhausted")).toBeVisible();
  });

  it("失敗の後、末尾の通知と読み直しが重なっても、後から始めた方だけを継ぎ足す", async () => {
    const earlier = deferredPage();
    const later = deferredPage();
    fetchProductListPage.mockRejectedValueOnce(new Error("取得できません"));
    fetchProductListPage.mockReturnValueOnce(earlier.promise);
    fetchProductListPage.mockReturnValueOnce(later.promise);
    render(<Probe initial={pageOf(["折りたたみ椅子"], "cursor-1")} />);
    seeSentinel(true);
    const retry = await screen.findByRole("button", { name: "読み直す" });

    await act(async () => {
      observers.at(-1)?.callback([{ isIntersecting: true }]);
      retry.click();
    });
    expect(fetchProductListPage).toHaveBeenCalledTimes(3);
    await act(async () => later.resolve(pageOf(["本棚"])));
    await act(async () => earlier.resolve(pageOf(["スタンドライト"], "cursor-2")));

    expect(screen.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
      "折りたたみ椅子",
      "本棚",
    ]);
    expect(screen.getByText("exhausted")).toBeVisible();
  });

  it("複数選んだ分類を、続きの取得へ同じキーの繰り返しで引き継ぐ", async () => {
    fetchProductListPage.mockResolvedValue(pageOf(["スタンドライト"]));
    render(
      <Probe
        initial={pageOf(["折りたたみ椅子"], "cursor-1")}
        query={{ categoryCodes: ["10", "20"] }}
      />,
    );

    seeSentinel(true);
    await screen.findByText("スタンドライト");

    expect(fetchProductListPage.mock.calls[0]?.[0].getAll("categoryCodes")).toEqual(["10", "20"]);
  });
});
