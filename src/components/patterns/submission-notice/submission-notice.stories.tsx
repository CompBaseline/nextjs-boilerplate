import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { ComponentProps } from "react";

import {
  completedView,
  openedWith,
  PARALLEL_VIEW,
  recordedActions,
  sentView,
} from "@/components/recorded-submission.fixture";
import { SubmissionRecordProvider } from "@/components/use-recorded-submission";
import { idleActionState } from "@/model/action-state";
import type { SubmissionView } from "@/model/submission-record";

import type { SubmissionWords } from "./notice-content";
import { SubmissionNotice } from "./submission-notice";

const WORDS: SubmissionWords = {
  noun: "申し込み",
  whereToCheck: "申し込みの一覧で確かめてください。",
  history: { href: "/", label: "一覧を見る" },
  contentTooLong: "内容が長すぎるため、送れません。",
  receiptLinkOf: () => ({ href: "/", label: "控えを見る" }),
};

const ACTIONS = recordedActions(() => Promise.resolve(idleActionState()));

const PORTS = {
  reportShown: () => Promise.resolve(),
  isStillSignedIn: () => Promise.resolve(true),
};

type NoticeProps = {
  /** 記録の状態。 */
  view: SubmissionView;
  /** 送った内容を行にする関数。見せないなら省く。 */
  readTerms?: ComponentProps<typeof SubmissionRecordProvider>["readTerms"];
};

/** 記録の状態を渡して、案内だけを描く。 */
function Notice({ readTerms, view }: NoticeProps) {
  return (
    <SubmissionRecordProvider
      actions={ACTIONS}
      opened={openedWith(view)}
      operation="apply"
      ports={PORTS}
      readTerms={readTerms}
    >
      <SubmissionNotice words={WORDS} />
    </SubmissionRecordProvider>
  );
}

const meta = {
  title: "Feedback/SubmissionNotice",
  component: Notice,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "結果の分からない操作と、止めた送信を伝え、次にできる操作を出す案内です。文言は操作ごとに渡します。",
      },
    },
  },
  args: { view: sentView() },
} satisfies Meta<typeof Notice>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 前の操作の結果が分からない。 */
export const Unknown: Story = {};

/** 確かめられる時間を過ぎた。 */
export const Expired: Story = { args: { view: sentView({ expired: true }) } };

/** 前の操作の結果が分からず、送った内容も見せる。 */
export const WithTerms: Story = {
  args: {
    view: sentView({ disclosed: { content: [], labels: [] } }),
    readTerms: () => [
      { term: "プラン", detail: "年間" },
      { term: "開始日", detail: "2030/10/01" },
    ],
  },
};

/** 前の操作の結果が分からず、送った内容も読めない。 */
export const UnreadableTerms: Story = { args: { view: sentView(), readTerms: () => null } };

/** 前の操作が成立していた。 */
export const Completed: Story = { args: { view: completedView("RECEIPT") } };

/** 2 つの画面の記録が両方残った。 */
export const Parallel: Story = { args: { view: PARALLEL_VIEW } };

/** 狭い幅。 */
export const Mobile: Story = { globals: { viewport: { value: "mobile2", isRotated: false } } };
