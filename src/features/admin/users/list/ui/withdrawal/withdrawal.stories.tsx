import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Fragment, useCallback, useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { Button } from "@/components/design-system/action/button/button";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { toPageLinks } from "../../../../page-window";
import { ADMIN_USER_LIST_PATH } from "../../../../paths";
import { OffsetPagination } from "../../../../ui/offset-pagination/offset-pagination";
import { WITHDRAW_FORM_NAMES } from "../../form-names";
import { WITHDRAW_CONFLICT_MESSAGE, type WithdrawUserAction } from "../../form-state";
import { ADMIN_USER_ROWS, WITHDRAWN_USER_ROWS } from "../../list.fixture";
import { toUserListHref, USER_SCOPE } from "../../query";
import type { AdminUserRow } from "../../row";
import { WithdrawableUserList } from "../withdrawable-list/withdrawable-list";
import { UserWithdrawal } from "./withdrawal";

const TARGET = { id: ADMIN_USER_ROWS[0]?.id ?? "", name: "山田 太郎" };

/** canvas では送らない。押した先で何も起きないことを、待ち続けない形で示す。 */
const idle: WithdrawUserAction = () => Promise.resolve(idleActionState());

/** 退会が成立した状態を作る。 */
const succeeding: WithdrawUserAction = () =>
  Promise.resolve(succeededActionState({ name: "山田 太郎" }));

/** 進行中の購入が残って拒まれた状態を作る。 */
const rejecting: WithdrawUserAction = () =>
  Promise.resolve({
    ...failedActionState({ formError: WITHDRAW_CONFLICT_MESSAGE, kind: ErrorKind.CONFLICT }),
    target: TARGET,
  });

/** 応答が返らず、退会したか分からない状態を作る。 */
const openOutcome: WithdrawUserAction = () =>
  Promise.resolve({
    ...withOpenSubmission(
      failedActionState({
        formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
        kind: ErrorKind.UNAVAILABLE,
      }),
      TARGET.id,
      "",
    ),
    target: TARGET,
  });

/** 山田 太郎 は応答が返らず、ほかの利用者は進行中の購入が残って拒まれた状態を作る。 */
const failingEach: WithdrawUserAction = (previous, formData) =>
  formData.get(WITHDRAW_FORM_NAMES.userId) === TARGET.id
    ? openOutcome(previous, formData)
    : Promise.resolve({
        ...failedActionState({ formError: WITHDRAW_CONFLICT_MESSAGE, kind: ErrorKind.CONFLICT }),
        target: { id: ADMIN_USER_ROWS[1]?.id ?? "", name: "佐藤 花子" },
      });

/** どの利用者の退会も成立した状態を作る。 */
const succeedingEach: WithdrawUserAction = (_previous, formData) =>
  Promise.resolve(
    succeededActionState({
      name:
        ADMIN_USER_ROWS.find(({ id }) => id === formData.get(WITHDRAW_FORM_NAMES.userId))?.name ??
        "",
    }),
  );

/** 山田 太郎 の退会は成立し、ほかの利用者は進行中の購入が残って拒まれた状態を作る。 */
const succeedingFirst: WithdrawUserAction = (previous, formData) =>
  (formData.get(WITHDRAW_FORM_NAMES.userId) === TARGET.id ? succeeding : failingEach)(
    previous,
    formData,
  );

/**
 * 行の操作 menu を開いてから「退会させる」を選び、確認の中の送信まで押す。
 *
 * menu も dialog も portal で `body` の側へ出るため、canvas の内側からは辿れない。
 *
 * @param canvasElement - 一覧を描いた要素
 * @param name - 退会させる利用者の名前
 * @defaultValue name は "山田 太郎"
 */
async function withdraw(canvasElement: HTMLElement, name = "山田 太郎") {
  const body = within(document.body);

  await userEvent.click(within(canvasElement).getByRole("button", { name: `${name} の操作` }));
  await userEvent.click(await body.findByRole("menuitem", { name: "退会させる" }));

  const dialog = await body.findByRole("alertdialog");

  await userEvent.click(within(dialog).getByRole("button", { name: "退会させる" }));
}

/** 一覧本体を組み立てる。 */
function list(items: readonly AdminUserRow[] = ADMIN_USER_ROWS, page = 1) {
  return (
    <WithdrawableUserList
      items={items}
      pagination={
        <OffsetPagination
          label="利用者一覧のページ送り"
          links={toPageLinks(page, 4, (target) =>
            toUserListHref({ scope: USER_SCOPE.ALL, page: target }),
          )}
        />
      }
    />
  );
}

/** 失敗を返す。遅れて届く場面は、最初の 1 回の返事を `play` が持つ。 */
const rejectingLate = fn<WithdrawUserAction>(rejecting);

/** ページを移ると、一覧だけを作り直す。 */
function PagedWithdrawal({ withdrawAction }: { withdrawAction: WithdrawUserAction }) {
  const [page, setPage] = useState(1);
  const moveToNext = useCallback(() => setPage((current) => current + 1), []);

  return (
    <div className="space-y-4">
      <Button onClick={moveToNext} variant="outline">
        次のページへ移る（いま {page} ページ目）
      </Button>
      <UserWithdrawal place={String(page)} withdrawAction={withdrawAction}>
        <Fragment key={page}>
          {list(page === 1 ? ADMIN_USER_ROWS : WITHDRAWN_USER_ROWS, page)}
        </Fragment>
      </UserWithdrawal>
    </div>
  );
}

const meta = {
  title: "Features/Admin/Users/List/Withdrawal",
  component: UserWithdrawal,
  parameters: {
    layout: "fullscreen",
    nextjs: { navigation: { pathname: ADMIN_USER_LIST_PATH } },
    docs: {
      story: { inline: false, iframeHeight: 640 },
      description: {
        component: [
          "退会の送信と、その結果の報せを持つ層です。",
          "**一覧の外側に置く**ので、ページや範囲を変えた後に届いた結果も失いません。",
        ].join(""),
      },
    },
  },
  args: { withdrawAction: idle, place: "1", children: list() },
} satisfies Meta<typeof UserWithdrawal>;

export default meta;
type Story = StoryObj<typeof meta>;

/** まだ何も送っていない状態。報せの領域は場所を取らない。 */
export const Default: Story = {};

/** 退会が成立した状態。確認は閉じ、何が起きたかは一覧の上に残る。 */
export const Withdrawn: Story = {
  args: { withdrawAction: succeeding },
  play: async ({ canvasElement }) => {
    await withdraw(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByText(/関連データの処理や一覧への反映/);
    canvas.getByRole("button", { name: "山田 太郎 の操作" }).focus();
  },
};

/** 拒まれた状態。確認は同じく閉じ、拒まれた理由が一覧の上に残る。 */
export const Conflicted: Story = {
  args: { withdrawAction: rejecting },
  play: async ({ canvasElement }) => {
    await withdraw(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByText("山田 太郎 を退会させられませんでした");
    canvas.getByRole("button", { name: "山田 太郎 の操作" }).focus();
  },
};

/** 応答が返らず、退会したか分からない状態。確認は閉じ、分からないことが一覧の上に残る。 */
export const OutcomeOpen: Story = {
  args: { withdrawAction: openOutcome },
  play: async ({ canvasElement }) => {
    await withdraw(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByText("山田 太郎 の退会の結果を確認できませんでした");
    canvas.getByRole("button", { name: "山田 太郎 の操作" }).focus();
  },
};

/** 別の利用者の退会が続けて失敗した状態。読まれていない失敗を、新しい順に並べる。 */
export const TwoFailures: Story = {
  args: { withdrawAction: failingEach },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await withdraw(canvasElement);
    await canvas.findByText("山田 太郎 の退会の結果を確認できませんでした");
    await withdraw(canvasElement, "佐藤 花子");
    await canvas.findByText("佐藤 花子 を退会させられませんでした");
    canvas.getByRole("button", { name: "佐藤 花子 の操作" }).focus();
  },
};

/** 別の利用者の退会が続けて成立した状態。どちらの成立も、新しい順に並べる。 */
export const TwoSuccesses: Story = {
  args: { withdrawAction: succeedingEach },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await withdraw(canvasElement);
    await canvas.findByText("山田 太郎 を退会させました");
    await withdraw(canvasElement, "佐藤 花子");
    await canvas.findByText("佐藤 花子 を退会させました");
    canvas.getByRole("button", { name: "佐藤 花子 の操作" }).focus();
  },
};

/** 1 人目の退会は成立し、2 人目は断られた状態。後の失敗の下に、前の成立も残す。 */
export const SuccessThenFailure: Story = {
  args: { withdrawAction: succeedingFirst },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await withdraw(canvasElement);
    await canvas.findByText("山田 太郎 を退会させました");
    await withdraw(canvasElement, "佐藤 花子");
    await canvas.findByText("佐藤 花子 を退会させられませんでした");
    canvas.getByRole("button", { name: "佐藤 花子 の操作" }).focus();
  },
};

/** 送った後にページを移り、その後で失敗が届いた状態。移った先の一覧の上に出し、もう一度移ると下げる。 */
export const LateFailureAfterMoving: Story = {
  args: { withdrawAction: rejectingLate },
  render: ({ withdrawAction }) => <PagedWithdrawal withdrawAction={withdrawAction} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const answer = Promise.withResolvers<Awaited<ReturnType<WithdrawUserAction>>>();
    rejectingLate.mockReturnValueOnce(answer.promise);

    await withdraw(canvasElement);
    await waitFor(() => expect(rejectingLate).toHaveBeenCalled());
    await userEvent.click(
      within(await within(document.body).findByRole("alertdialog")).getByRole("button", {
        name: "やめる",
      }),
    );
    await userEvent.click(await canvas.findByRole("button", { name: /次のページへ移る/ }));
    await canvas.findByRole("button", { name: /いま 2 ページ目/ });

    answer.resolve(rejecting({ status: "idle" }, new FormData()));

    await canvas.findByText("山田 太郎 を退会させられませんでした");
  },
};
