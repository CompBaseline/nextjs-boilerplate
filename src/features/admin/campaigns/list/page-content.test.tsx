// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Component, type ReactNode } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { CAMPAIGN_PAGE_MAX } from "@/adapters/server/api/campaigns";

import { failedActionState } from "@/model/action-state";

import type { AdminCampaignResultsProps } from "./results";

const { results, request } = vi.hoisted(() => {
  const pending: { current: Promise<void> | null } = { current: null };

  return { results: vi.fn(), request: pending };
});

vi.mock("./results", async () => {
  const { use, useLayoutEffect } = await import("react");
  const { useCampaignSuspension } = await import("./ui/suspension/suspension");
  const { SUSPEND_FORM_NAMES } = await import("./form-names");

  return {
    AdminCampaignResults: (props: AdminCampaignResultsProps) => {
      results(props);
      if (request.current !== null) {
        use(request.current);
      }

      const { formAction, reportListed } = useCampaignSuspension();
      useLayoutEffect(reportListed, [reportListed]);

      return (
        <form action={formAction}>
          <p>{`${props.location.page} ページ目の行`}</p>
          <input name={SUSPEND_FORM_NAMES.campaignCode} type="hidden" value="SPRING2026" />
          <button type="submit">停止する</button>
        </form>
      );
    },
  };
});

import type { SuspendCampaignAction, SuspendCampaignState } from "./form-state";
import { AdminCampaignListPageContent } from "./page-content";
import { ADMIN_CAMPAIGN_PAGE_SIZE } from "./page-size";

const NOW = new Date("2026-01-01T00:00:00.000Z");

const idle = () => Promise.resolve<SuspendCampaignState>({ status: "idle" });

function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });

  return { promise, resolve };
}

function contentOf(
  searchParams: Record<string, string | string[] | undefined>,
  suspendAction: SuspendCampaignAction = idle,
) {
  return (
    <AdminCampaignListPageContent
      ListBoundary={ListBoundary}
      now={NOW}
      searchParams={searchParams}
      suspendAction={suspendAction}
    />
  );
}

/** route が渡す境界の代わり。作り直されるまで、受けた失敗を出し続ける。 */
class ListBoundary extends Component<
  { title: string; children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? <p>{this.props.title}</p> : this.props.children;
  }
}

const LIST_FAILURE = "キャンペーンの一覧を表示できませんでした";

function failFetching() {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  results.mockImplementation(() => {
    throw new Error("取得に失敗しました");
  });
}

function skeleton() {
  return document.querySelector('[data-slot="skeleton"]');
}

function lastResultsProps(): AdminCampaignResultsProps | undefined {
  return results.mock.calls.at(-1)?.[0];
}

beforeEach(() => {
  results.mockReset();
  request.current = null;
});

describe("AdminCampaignListPageContent", () => {
  // ----- 取得を待っているとき -----
  it("取得を待つ間は、一覧の代わりに待機の枠を出す", () => {
    request.current = deferred().promise;

    render(contentOf({}));

    expect(skeleton()).not.toBeNull();
    expect(screen.queryByText("1 ページ目の行")).not.toBeInTheDocument();
  });

  it("ページを移ったら、前のページの行を残さず待機の枠へ戻す", async () => {
    const { rerender } = render(contentOf({ page: "1" }));

    await screen.findByText("1 ページ目の行");

    request.current = deferred().promise;
    rerender(contentOf({ page: "2" }));

    expect(skeleton()).not.toBeNull();
    expect(screen.queryByText("1 ページ目の行")).not.toBeInTheDocument();
  });

  // ----- 取得できたとき -----
  it("取得が済んだら、待機の枠を一覧へ差し替える", async () => {
    const fetching = deferred();

    request.current = fetching.promise;
    await act(async () => {
      render(contentOf({}));
    });

    expect(skeleton()).not.toBeNull();

    await act(async () => {
      fetching.resolve();
      await fetching.promise;
    });

    expect(screen.getByText("1 ページ目の行")).toBeInTheDocument();
    expect(skeleton()).toBeNull();
  });

  it("URL のページ番号を読んで、取り直す範囲へ渡す", async () => {
    render(contentOf({ page: "2" }));

    await screen.findByText("2 ページ目の行");

    expect(lastResultsProps()?.location).toEqual({ page: 2 });
  });

  it("数として読めないページ番号は、先頭ページとして渡す", async () => {
    render(contentOf({ page: "abc" }));

    await screen.findByText("1 ページ目の行");

    expect(lastResultsProps()?.location).toEqual({ page: 1 });
  });

  it("契約の上限を超えるページ番号は、取得へ届く前に先頭へ倒れる", async () => {
    render(contentOf({ page: String(CAMPAIGN_PAGE_MAX + 1) }));

    await screen.findByText("1 ページ目の行");

    expect(lastResultsProps()?.location).toEqual({ page: 1 });
  });

  it("1 ページの件数に、この画面が決めた件数を渡す", async () => {
    render(contentOf({}));

    await screen.findByText("1 ページ目の行");

    expect(lastResultsProps()?.perPage).toBe(ADMIN_CAMPAIGN_PAGE_SIZE);
  });

  it("受け取った時刻を、状態の判定の基準としてそのまま渡す", async () => {
    render(contentOf({}));

    await screen.findByText("1 ページ目の行");

    expect(lastResultsProps()?.now).toBe(NOW);
  });

  it("ページを移った後に届いた停止の失敗を、移った先の一覧の上に出す", async () => {
    const { promise, resolve } = Promise.withResolvers<SuspendCampaignState>();
    onTestFinished(() => resolve({ status: "idle" }));
    const suspendAction = () => promise;
    const { rerender } = render(contentOf({ page: "1" }, suspendAction));

    await userEvent.click(await screen.findByRole("button", { name: "停止する" }));
    rerender(contentOf({ page: "2" }, suspendAction));
    await screen.findByText("2 ページ目の行");
    await act(async () => resolve(failedActionState({ formError: "応答がありません" })));

    expect(screen.getByRole("alert")).toHaveTextContent("応答がありません");

    rerender(contentOf({ page: "3" }, suspendAction));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("a11y 検査を通る", async () => {
    const { container } = render(contentOf({}));

    await screen.findByText("1 ページ目の行");

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  // ----- 取得が失敗したとき -----
  it("一覧の場所だけを失敗に替え、配布期間の補足は残す", () => {
    failFetching();

    render(contentOf({}));

    expect(screen.getByText(LIST_FAILURE)).toBeInTheDocument();
    expect(screen.getByText(/配布期間は/)).toBeInTheDocument();
    expect(screen.queryByText("1 ページ目の行")).not.toBeInTheDocument();
  });

  it("停止の結果が出た後に一覧の取得が失敗しても、結果を残す", async () => {
    const reject = () =>
      Promise.resolve(
        failedActionState<{ readonly code: string }>({ formError: "応答がありません" }),
      );
    const { rerender } = render(contentOf({}, reject));

    await userEvent.click(await screen.findByRole("button", { name: "停止する" }));
    await screen.findByText("応答がありません");
    failFetching();
    rerender(contentOf({}, reject));

    expect(screen.getByText(LIST_FAILURE)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("応答がありません");
  });

  it("失敗した後にページを移ったら、失敗を下げて移った先の一覧を出す", async () => {
    failFetching();
    const { rerender } = render(contentOf({ page: "1" }));

    expect(screen.getByText(LIST_FAILURE)).toBeInTheDocument();

    results.mockReset();
    rerender(contentOf({ page: "2" }));

    expect(await screen.findByText("2 ページ目の行")).toBeInTheDocument();
    expect(screen.queryByText(LIST_FAILURE)).not.toBeInTheDocument();
  });

  it("一覧が失敗している間に届いた停止の結果は、次に出た一覧の上にも残す", async () => {
    const { promise, resolve } = Promise.withResolvers<SuspendCampaignState>();
    onTestFinished(() => resolve({ status: "idle" }));
    const suspendAction = () => promise;
    const { rerender } = render(contentOf({ page: "1" }, suspendAction));

    await userEvent.click(await screen.findByRole("button", { name: "停止する" }));
    failFetching();
    rerender(contentOf({ page: "2" }, suspendAction));
    await act(async () => resolve(failedActionState({ formError: "応答がありません" })));

    expect(screen.getByText(LIST_FAILURE)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("応答がありません");

    results.mockReset();
    rerender(contentOf({ page: "3" }, suspendAction));

    expect(await screen.findByText("3 ページ目の行")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("応答がありません");
  });
});
