// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { MANAGED_USER_PAGE_MAX } from "@/adapters/server/api/users";
import { failedActionState } from "@/model/action-state";
import type { RawSearchParams } from "@/model/search-params";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

vi.mock("./results", async () => {
  const { useLayoutEffect } = await import("react");
  const { useUserWithdrawal } = await import("./ui/withdrawal/withdrawal");

  return {
    AdminUserResults: (props: { location: { scope: string; page: number }; perPage: number }) => {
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

import type { WithdrawUserState } from "./form-state";
import { AdminUserListPageContent } from "./page-content";
import { ADMIN_USER_PAGE_SIZE } from "./page-size";
import { USER_SCOPE } from "./query";

const withdrawAction = () => Promise.resolve({ status: "idle" } as const);

function renderContent(searchParams: Record<string, string | string[] | undefined>) {
  return render(
    <AdminUserListPageContent searchParams={searchParams} withdrawAction={withdrawAction} />,
  );
}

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
    const contentOf = (searchParams: RawSearchParams) => (
      <AdminUserListPageContent searchParams={searchParams} withdrawAction={withdrawLater} />
    );
    const { rerender } = render(contentOf({}));

    await userEvent.click(await screen.findByRole("button", { name: "退会させる" }));
    rerender(contentOf(moved));
    await act(async () => resolve(failedActionState({ formError: "応答がありません" })));

    expect(screen.getByRole("alert")).toHaveTextContent("応答がありません");

    rerender(contentOf({}));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("a11y 検査を通る", async () => {
    const { container } = renderContent({});

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
