// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Component, type ReactNode } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { MANAGED_USER_PAGE_MAX } from "@/adapters/server/api/users";
import { failedActionState } from "@/model/action-state";
import type { RawSearchParams } from "@/model/search-params";

const { fetching } = vi.hoisted(() => ({ fetching: { failed: false } }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

vi.mock("./results", async () => {
  const { useLayoutEffect } = await import("react");
  const { useUserWithdrawal } = await import("./ui/withdrawal/withdrawal");

  return {
    AdminUserResults: (props: { location: { scope: string; page: number }; perPage: number }) => {
      if (fetching.failed) throw new Error("取得に失敗しました");

      const { formAction, reportListed } = useUserWithdrawal();
      useLayoutEffect(reportListed, [reportListed]);

      return (
        <form action={formAction}>
          <output>{`${props.location.scope}:${props.location.page}:${props.perPage}`}</output>
          <button type="submit">退会させる</button>
        </form>
      );
    },
  };
});

import type { WithdrawUserAction, WithdrawUserState } from "./form-state";
import { AdminUserListPageContent } from "./page-content";
import { ADMIN_USER_PAGE_SIZE } from "./page-size";
import { USER_SCOPE } from "./query";

const withdrawAction = () => Promise.resolve({ status: "idle" } as const);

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

const LIST_FAILURE = "利用者の一覧を表示できませんでした";

function contentOf(searchParams: RawSearchParams, action: WithdrawUserAction = withdrawAction) {
  return (
    <AdminUserListPageContent
      ListBoundary={ListBoundary}
      searchParams={searchParams}
      withdrawAction={action}
    />
  );
}

function renderContent(searchParams: RawSearchParams) {
  return render(contentOf(searchParams));
}

function failFetching() {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  fetching.failed = true;
}

beforeEach(() => {
  fetching.failed = false;
});

describe("AdminUserListPageContent", () => {
  it("URL の条件を読んで、取り直す範囲へ渡す", async () => {
    renderContent({ scope: "withdrawn", page: "3" });

    expect(await screen.findByText(`withdrawn:3:${ADMIN_USER_PAGE_SIZE}`)).toBeInTheDocument();
  });

  it("条件が無ければ、すべての先頭ページとして読む", async () => {
    renderContent({});

    expect(
      await screen.findByText(`${USER_SCOPE.ALL}:1:${ADMIN_USER_PAGE_SIZE}`),
    ).toBeInTheDocument();
  });

  it("契約の上限を超えるページ番号は、取得へ届く前に先頭へ倒れる", async () => {
    renderContent({ page: String(MANAGED_USER_PAGE_MAX + 1) });

    expect(
      await screen.findByText(`${USER_SCOPE.ALL}:1:${ADMIN_USER_PAGE_SIZE}`),
    ).toBeInTheDocument();
  });

  it("初回の描画で絞り込み欄を表示する", () => {
    renderContent({ scope: "active" });

    expect(screen.getByRole("combobox", { name: "状態" })).toBeInTheDocument();
  });

  it.each<{ name: string; moved: RawSearchParams }>([
    { name: "ページ", moved: { page: "2" } },
    { name: "範囲", moved: { scope: "active" } },
  ])("$name を移った後に届いた退会の失敗を、移った先の一覧の上に出す", async ({ moved }) => {
    const { promise, resolve } = Promise.withResolvers<WithdrawUserState>();
    onTestFinished(() => resolve({ status: "idle" }));
    const withdrawLater = () => promise;
    const { rerender } = render(contentOf({}, withdrawLater));

    await userEvent.click(await screen.findByRole("button", { name: "退会させる" }));
    rerender(contentOf(moved, withdrawLater));
    await act(async () => resolve(failedActionState({ formError: "応答がありません" })));

    expect(screen.getByRole("alert")).toHaveTextContent("応答がありません");

    rerender(contentOf({}, withdrawLater));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // ----- 取得が失敗したとき -----
  it("一覧の場所だけを失敗に替え、絞り込みは残す", () => {
    failFetching();

    renderContent({ scope: "active" });

    expect(screen.getByText(LIST_FAILURE)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "状態" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "退会させる" })).not.toBeInTheDocument();
  });

  it("退会の結果が出た後に一覧の取得が失敗しても、結果を残す", async () => {
    const reject = () =>
      Promise.resolve(
        failedActionState<{ readonly name: string }>({ formError: "応答がありません" }),
      );
    const { rerender } = render(contentOf({}, reject));

    await userEvent.click(await screen.findByRole("button", { name: "退会させる" }));
    await screen.findByText("応答がありません");
    failFetching();
    rerender(contentOf({}, reject));

    expect(screen.getByText(LIST_FAILURE)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("応答がありません");
  });

  it.each<{ name: string; moved: RawSearchParams; shown: string }>([
    { name: "ページ", moved: { page: "2" }, shown: `all:2:${ADMIN_USER_PAGE_SIZE}` },
    { name: "範囲", moved: { scope: "active" }, shown: `active:1:${ADMIN_USER_PAGE_SIZE}` },
  ])("失敗した後に$nameを移ったら、失敗を下げて移った先の一覧を出す", async ({ moved, shown }) => {
    failFetching();
    const { rerender } = renderContent({});

    expect(screen.getByText(LIST_FAILURE)).toBeInTheDocument();

    fetching.failed = false;
    rerender(contentOf(moved));

    expect(await screen.findByText(shown)).toBeInTheDocument();
    expect(screen.queryByText(LIST_FAILURE)).not.toBeInTheDocument();
  });

  it("a11y 検査を通る", async () => {
    const { container } = renderContent({});

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
