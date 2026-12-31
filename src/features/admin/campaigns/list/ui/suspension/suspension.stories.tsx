import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Fragment, useCallback, useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { Button } from "@/components/design-system/action/button/button";
import { getDefaultErrorMeta } from "@/errors/error-catalog";

import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";
import { toPageLinks } from "../../../../page-window";
import { ADMIN_CAMPAIGN_LIST_PATH } from "../../../../paths";
import { OffsetPagination } from "../../../../ui/offset-pagination/offset-pagination";
import { SUSPEND_FORM_NAMES } from "../../form-names";
import { SUSPEND_CONFLICT_MESSAGE, type SuspendCampaignAction } from "../../form-state";
import { ADMIN_CAMPAIGN_ROWS, SUSPENDED_CAMPAIGN_ROWS } from "../../list.fixture";
import { toCampaignListHref } from "../../query";
import type { AdminCampaignRow } from "../../row";
import { SuspendableCampaignList } from "../suspendable-list/suspendable-list";
import { CampaignSuspension } from "./suspension";

/** canvas では送らない。押した先で何も起きないことを、待ち続けない形で示す。 */
const idle: SuspendCampaignAction = () => Promise.resolve(idleActionState());

/** 停止が成立した状態を作る。 */
const succeeding: SuspendCampaignAction = () =>
  Promise.resolve(succeededActionState({ code: "SPRING2026" }));

/** 既に停止されていて拒まれた状態を作る。 */
const rejecting: SuspendCampaignAction = () =>
  Promise.resolve(
    failedActionState({
      formError: `SPRING2026 は${SUSPEND_CONFLICT_MESSAGE}`,
      kind: ErrorKind.CONFLICT,
    }),
  );

/**
 * 行の操作 menu を開いてから「停止する」を選び、確認の中の送信まで押す。
 *
 * menu も dialog も portal で `body` の側へ出るため、canvas の内側からは辿れない。
 */
async function suspend(canvasElement: HTMLElement, code = "SPRING2026") {
  const body = within(document.body);

  await userEvent.click(within(canvasElement).getByRole("button", { name: `${code} の操作` }));
  await userEvent.click(await body.findByRole("menuitem", { name: "停止する" }));

  const dialog = await body.findByRole("alertdialog");

  await userEvent.click(within(dialog).getByRole("button", { name: "停止する" }));
}

/** 一覧本体を組み立てる。 */
function list(items: readonly AdminCampaignRow[] = ADMIN_CAMPAIGN_ROWS, page = 1) {
  return (
    <SuspendableCampaignList
      items={items}
      pagination={
        <OffsetPagination
          label="キャンペーン一覧のページ送り"
          links={toPageLinks(page, 4, (target) => toCampaignListHref({ page: target }))}
        />
      }
    />
  );
}

/** 続けて停止する、2 つ目の行。 */
const SECOND_CODE = "NEWYEAR2026";

/** 応答が返らず、停止したか分からない結果。 */
const unknownOutcome = () =>
  failedActionState<{ readonly code: string }>({
    formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
    kind: ErrorKind.UNAVAILABLE,
  });

/** 1 回目は結果が分からず、同じ行の送り直しは競合で断られる。 */
const conflictingOnResend: SuspendCampaignAction = (previous) =>
  Promise.resolve(
    previous.status === "error"
      ? failedActionState<{ readonly code: string }>({
          formError: `SPRING2026 は${SUSPEND_CONFLICT_MESSAGE}`,
          kind: ErrorKind.CONFLICT,
        })
      : unknownOutcome(),
  );

/** 先頭の行は結果が分からず、ほかの行は断られる。 */
const failingEach: SuspendCampaignAction = (_previous, formData) =>
  Promise.resolve(
    formData.get(SUSPEND_FORM_NAMES.campaignCode) === "SPRING2026"
      ? unknownOutcome()
      : failedActionState<{ readonly code: string }>({
          formError: getDefaultErrorMeta(ErrorKind.PERMISSION_DENIED).message,
          kind: ErrorKind.PERMISSION_DENIED,
        }),
  );

/** どの行の停止も成立する。 */
const succeedingEach: SuspendCampaignAction = (_previous, formData) => {
  const code = formData.get(SUSPEND_FORM_NAMES.campaignCode);

  return Promise.resolve(succeededActionState({ code: typeof code === "string" ? code : "" }));
};

/** 先頭の行の停止は成立し、ほかの行は断られる。 */
const succeedingFirst: SuspendCampaignAction = (previous, formData) =>
  (formData.get(SUSPEND_FORM_NAMES.campaignCode) === "SPRING2026" ? succeedingEach : failingEach)(
    previous,
    formData,
  );

/** 失敗を返す。遅れて届く場面は、最初の 1 回の返事を `play` が持つ。 */
const failingLate = fn<SuspendCampaignAction>(failingEach);

/** ページを移ると、一覧だけを作り直す。 */
function PagedSuspension({ suspendAction }: { suspendAction: SuspendCampaignAction }) {
  const [page, setPage] = useState(1);
  const moveToNext = useCallback(() => setPage((current) => current + 1), []);

  return (
    <div className="space-y-4">
      <Button onClick={moveToNext} variant="outline">
        次のページへ移る（いま {page} ページ目）
      </Button>
      <CampaignSuspension place={String(page)} suspendAction={suspendAction}>
        <Fragment key={page}>
          {list(page === 1 ? ADMIN_CAMPAIGN_ROWS : SUSPENDED_CAMPAIGN_ROWS, page)}
        </Fragment>
      </CampaignSuspension>
    </div>
  );
}

const meta = {
  title: "Features/Admin/Campaigns/List/Suspension",
  component: CampaignSuspension,
  parameters: {
    layout: "fullscreen",
    nextjs: { navigation: { pathname: ADMIN_CAMPAIGN_LIST_PATH } },
    docs: {
      story: { inline: false, iframeHeight: 640 },
      description: {
        component: [
          "停止の送信と、その結果の報せを持つ層です。",
          "**一覧の外側に置く**ので、ページを移った後に届いた結果も失いません。結果は、その行をもう一度送って次の結果が届くまで残ります。",
        ].join(""),
      },
    },
  },
  args: { suspendAction: idle, place: "1", children: list() },
} satisfies Meta<typeof CampaignSuspension>;

export default meta;
type Story = StoryObj<typeof meta>;

/** まだ何も送っていない状態。報せの領域は場所を取らない。 */
export const Default: Story = {};

/** 停止が成立した状態。確認は閉じ、何が起きたかは一覧の上に残る。 */
export const Suspended: Story = {
  args: { suspendAction: succeeding },
  play: async ({ canvasElement }) => {
    await suspend(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByText("すでに配ったクーポンは無効にならず、受け取った人はそのまま使えます。");
    canvas.getByRole("button", { name: "SPRING2026 の操作" }).focus();
  },
};

/** 既に停止されていて拒まれた状態。確認は同じく閉じ、拒まれた理由が一覧の上に残る。 */
export const Conflicted: Story = {
  args: { suspendAction: rejecting },
  play: async ({ canvasElement }) => {
    await suspend(canvasElement);
    const canvas = within(canvasElement);
    await canvas.findByText(`SPRING2026 は${SUSPEND_CONFLICT_MESSAGE}`);
    canvas.getByRole("button", { name: "SPRING2026 の操作" }).focus();
  },
};

/** 結果が分からないまま送り直し、処理中か停止済みのどちらかで断られた状態。停止済みとは言い切らない。 */
export const ResendConflicted: Story = {
  args: { suspendAction: conflictingOnResend },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await suspend(canvasElement);
    await canvas.findByText("SPRING2026 の停止の結果を確認できませんでした");
    await suspend(canvasElement);
    await canvas.findByText(/前回の停止がまだ処理中か/);
    canvas.getByRole("button", { name: "SPRING2026 の操作" }).focus();
  },
};

/** 2 行を続けて停止し、どちらも失敗した状態。新しい結果を上に出し、前の失敗も残す。 */
export const TwoFailures: Story = {
  args: { suspendAction: failingEach },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await suspend(canvasElement);
    await canvas.findByText("SPRING2026 の停止の結果を確認できませんでした");
    await suspend(canvasElement, SECOND_CODE);
    await canvas.findByText(`${SECOND_CODE} の配布を停止できませんでした`);
    canvas.getByRole("button", { name: `${SECOND_CODE} の操作` }).focus();
  },
};

/** 2 行の停止が続けて成立した状態。どちらの成立も、新しい順に並べる。 */
export const TwoSuccesses: Story = {
  args: { suspendAction: succeedingEach },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await suspend(canvasElement);
    await canvas.findByText("SPRING2026 の配布を停止しました");
    await suspend(canvasElement, SECOND_CODE);
    await canvas.findByText(`${SECOND_CODE} の配布を停止しました`);
    canvas.getByRole("button", { name: `${SECOND_CODE} の操作` }).focus();
  },
};

/** 1 行目の停止は成立し、2 行目は断られた状態。後の失敗の下に、前の成立も残す。 */
export const SuccessThenFailure: Story = {
  args: { suspendAction: succeedingFirst },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await suspend(canvasElement);
    await canvas.findByText("SPRING2026 の配布を停止しました");
    await suspend(canvasElement, SECOND_CODE);
    await canvas.findByText(`${SECOND_CODE} の配布を停止できませんでした`);
    canvas.getByRole("button", { name: `${SECOND_CODE} の操作` }).focus();
  },
};

/** 送った後にページを移り、その後で失敗が届いた状態。移った先の一覧の上に出し、もう一度移ると下げる。 */
export const LateFailureAfterMoving: Story = {
  args: { suspendAction: failingLate },
  render: ({ suspendAction }) => <PagedSuspension suspendAction={suspendAction} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const answer = Promise.withResolvers<Awaited<ReturnType<SuspendCampaignAction>>>();
    failingLate.mockReturnValueOnce(answer.promise);

    await suspend(canvasElement);
    await waitFor(() => expect(failingLate).toHaveBeenCalled());
    await userEvent.click(
      within(await within(document.body).findByRole("alertdialog")).getByRole("button", {
        name: "やめる",
      }),
    );
    await userEvent.click(await canvas.findByRole("button", { name: /次のページへ移る/ }));
    await canvas.findByRole("button", { name: /いま 2 ページ目/ });

    answer.resolve(unknownOutcome());

    await canvas.findByText("SPRING2026 の停止の結果を確認できませんでした");
  },
};
