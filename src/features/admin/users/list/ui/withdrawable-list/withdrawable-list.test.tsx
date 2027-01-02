// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { toUserId } from "@/model/user/user";

import type { WithdrawUserAction, WithdrawUserState } from "../../form-state";
import type { AdminUserRow } from "../../row";
import { UserWithdrawal, useUserWithdrawal } from "../withdrawal/withdrawal";
import { WithdrawableUserList, type WithdrawableUserListProps } from "./withdrawable-list";

const ROW: AdminUserRow = {
  id: toUserId("0195f0c2-0000-7000-8000-000000000001"),
  name: "山田 太郎",
  email: "yamada@example.com",
  phone: "09012345678",
  withdrawn: false,
};

const OTHER: AdminUserRow = {
  id: toUserId("0195f0c2-0000-7000-8000-000000000002"),
  name: "佐藤 花子",
  email: "sato@example.com",
  phone: "09087654321",
  withdrawn: false,
};

const idle = () => Promise.resolve<WithdrawUserState>({ status: "idle" });

function SendingList({
  place = "all-1",
  withdrawAction,
  ...props
}: WithdrawableUserListProps & { place?: string; withdrawAction: WithdrawUserAction }) {
  return (
    <UserWithdrawal place={place} withdrawAction={withdrawAction}>
      <WithdrawableUserList {...props} />
    </UserWithdrawal>
  );
}

function renderList(withdrawAction: () => Promise<WithdrawUserState> = idle) {
  return render(<SendingList items={[ROW]} withdrawAction={withdrawAction} />);
}

const succeed = () => Promise.resolve(succeededActionState({ name: ROW.name }));

function ListUntilAnswered() {
  const { answer } = useUserWithdrawal();

  return answer.result.status === "idle" ? <WithdrawableUserList items={[ROW]} /> : null;
}

async function confirmWithdraw() {
  await userEvent.click(screen.getByRole("button", { name: "山田 太郎 の操作" }));
  await userEvent.click(await within(document.body).findByRole("menuitem", { name: "退会させる" }));

  const dialog = await screen.findByRole("alertdialog");

  await userEvent.click(within(dialog).getByRole("button", { name: "退会させる" }));
}

describe("WithdrawableUserList", () => {
  it("送る前は結果を出さない", () => {
    renderList();

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("行から選んだ相手を確認の面へ渡す", async () => {
    renderList();

    await userEvent.click(screen.getByRole("button", { name: "山田 太郎 の操作" }));
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: "退会させる" }),
    );

    expect(await screen.findByRole("alertdialog")).toHaveAccessibleName(
      "山田 太郎 を退会させますか？",
    );
  });

  it("成立したら確認を閉じ、結果を一覧の上に残す", async () => {
    renderList(() => Promise.resolve(succeededActionState({ name: "山田 太郎" })));

    await confirmWithdraw();

    expect(await screen.findByText("山田 太郎 を退会させました")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("拒まれたときも確認を閉じ、理由を読める場所へ出す", async () => {
    renderList(() =>
      Promise.resolve(
        failedActionState({
          formError: "山田 太郎 は進行中の購入が残っています。",
          kind: ErrorKind.CONFLICT,
        }),
      ),
    );

    await confirmWithdraw();

    expect(await screen.findByText("山田 太郎 は進行中の購入が残っています。")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("結果を伴わない応答では、確認を閉じない", async () => {
    const answer = Promise.withResolvers<WithdrawUserState>();
    onTestFinished(() => answer.resolve({ status: "idle" }));
    renderList(() => answer.promise);

    await confirmWithdraw();
    expect(screen.getByRole("button", { name: "退会させています…" })).toBeVisible();
    await act(async () => answer.resolve({ status: "idle" }));

    expect(await screen.findByRole("button", { name: "退会させる" })).toBeVisible();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("やめる操作では送らない", async () => {
    const withdrawAction = vi.fn(idle);

    renderList(withdrawAction);

    await userEvent.click(screen.getByRole("button", { name: "山田 太郎 の操作" }));
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: "退会させる" }),
    );

    const dialog = await screen.findByRole("alertdialog");

    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));

    expect(withdrawAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("確認をやめたら、開いた行の操作へ focus を戻す", async () => {
    renderList();

    await userEvent.click(screen.getByRole("button", { name: "山田 太郎 の操作" }));
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: "退会させる" }),
    );

    const dialog = await screen.findByRole("alertdialog");

    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "山田 太郎 の操作" })).toHaveFocus(),
    );
  });

  it("結果が返って確認が閉じたら、開いた行の操作へ focus を戻す", async () => {
    renderList(() =>
      Promise.resolve(
        failedActionState({
          formError: "山田 太郎 は進行中の購入が残っています。",
          kind: ErrorKind.CONFLICT,
        }),
      ),
    );

    await confirmWithdraw();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "山田 太郎 の操作" })).toHaveFocus(),
    );
  });

  it("結果が返ると同時に一覧が外れたら、結果を囲む枠へ focus を戻す", async () => {
    render(
      <UserWithdrawal place="all-1" withdrawAction={succeed}>
        <ListUntilAnswered />
      </UserWithdrawal>,
    );

    await confirmWithdraw();

    await waitFor(() => expect(screen.getByRole("region", { name: "利用者一覧" })).toHaveFocus());
    expect(screen.getByRole("alert")).toHaveTextContent("山田 太郎 を退会させました");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("送信中に閉じて別の行を開いても、先に送った行の結果ではその確認を閉じない", async () => {
    let settle: (state: WithdrawUserState) => void = () => undefined;
    const withdrawAction = vi.fn(
      () =>
        new Promise<WithdrawUserState>((resolve) => {
          settle = resolve;
        }),
    );

    render(<SendingList items={[ROW, OTHER]} withdrawAction={withdrawAction} />);

    await confirmWithdraw();
    await waitFor(() => expect(withdrawAction).toHaveBeenCalledTimes(1));
    await userEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "やめる" }),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "佐藤 花子 の操作" }));
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: "退会させる" }),
    );
    await screen.findByRole("alertdialog");

    await act(async () => settle(succeededActionState({ name: ROW.name })));

    expect(screen.getByRole("alertdialog")).toHaveTextContent(OTHER.name);
  });

  it("下に置くページ送りをそのまま並べる", () => {
    render(<SendingList items={[ROW]} pagination={<p>ページ送り</p>} withdrawAction={idle} />);

    expect(screen.getByText("ページ送り")).toBeInTheDocument();
  });

  it("結果を出した状態で a11y 検査を通る", async () => {
    const succeeding = () => Promise.resolve(succeededActionState({ name: "山田 太郎" }));
    const { container } = render(<SendingList items={[ROW]} withdrawAction={succeeding} />);

    await confirmWithdraw();
    await screen.findByText("山田 太郎 を退会させました");

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  it.each([
    { name: "この利用者の", opened: ROW.id, title: "山田 太郎 の退会の結果を確認できませんでした" },
    { name: "別の利用者の", opened: OTHER.id, title: "山田 太郎 を退会させられませんでした" },
  ])("$name結果の分からない退会が残っていれば、見出しは「$title」", async ({ opened, title }) => {
    const answer: WithdrawUserState = {
      ...withOpenSubmission(failedActionState({ formError: "応答がありません。" }), opened),
      target: { id: ROW.id, name: ROW.name },
    };
    const withdrawAction = () => Promise.resolve(answer);
    render(<SendingList items={[ROW]} withdrawAction={withdrawAction} />, {
      wrapper: ScreenPersonBoundary,
    });

    await confirmWithdraw();

    expect(await screen.findByText(title)).toBeInTheDocument();
  });

  it("一覧が表示された場所から移ったら、そこで出ていた結果を下げる", async () => {
    const succeeding = () => Promise.resolve(succeededActionState({ name: "山田 太郎" }));
    const { rerender } = render(<SendingList items={[ROW]} withdrawAction={succeeding} />);

    await confirmWithdraw();
    await screen.findByText("山田 太郎 を退会させました");
    rerender(<SendingList items={[OTHER]} place="all-2" withdrawAction={succeeding} />);

    expect(screen.queryByText("山田 太郎 を退会させました")).not.toBeInTheDocument();
  });

  it("対象の読めない失敗では、呼び名の無い見出しを出す", async () => {
    renderList(() =>
      Promise.resolve({
        ...failedActionState({ formError: "開き直してください。" }),
        target: null,
      }),
    );

    await confirmWithdraw();

    expect(await screen.findByText("退会させられませんでした")).toBeInTheDocument();
  });
});
