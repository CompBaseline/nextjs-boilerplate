import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";

import type { RowActionAnswer } from "../../../../use-row-action-state";
import {
  SUSPEND_CONFLICT_MESSAGE,
  SUSPEND_TARGET_LOST_MESSAGE,
  type SuspendCampaignState,
} from "../../form-state";
import { SuspendFeedback } from "./suspend-feedback";

/** 届いた結果 1 件を組み立てる。 */
function answer(
  overrides: Partial<RowActionAnswer<SuspendCampaignState>>,
): RowActionAnswer<SuspendCampaignState> {
  return {
    row: "campaign-1",
    label: "SPRING2026",
    order: 1,
    outcomeOpen: false,
    settledOrder: 0,
    result: succeededActionState({ code: "SPRING2026" }),
    ...overrides,
  };
}

/** 停止済みとして断られた結果。 */
const CONFLICTED = failedActionState<{ readonly code: string }>({
  formError: `SPRING2026 は${SUSPEND_CONFLICT_MESSAGE}`,
  kind: ErrorKind.CONFLICT,
});

/** 応答が返らず、停止したか分からない結果。 */
const UNKNOWN = failedActionState<{ readonly code: string }>({
  formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
  kind: ErrorKind.UNAVAILABLE,
});

const meta = {
  title: "Features/Admin/Campaigns/List/SuspendFeedback",
  component: SuspendFeedback,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component: [
          "配布を停止した結果の報せです。**一覧の上に、新しい順に置きます** —— 確認の面は結果が返ると閉じ、行ごとに置くとどれが最新か判らないためです。",
          "成立の報せには、配ったクーポンは無効にならないことを添えます。まだ何も送っていない状態では何も描きません。",
        ].join(""),
      },
    },
  },
  args: { answers: [answer({})] },
} satisfies Meta<typeof SuspendFeedback>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 成立した状態。どれを停止したかと、配ったクーポンは無効にならないことを添える。 */
export const Succeeded: Story = {};

/** 既に停止されていて拒まれた状態。一覧は取り直されたことを添える。 */
export const Conflicted: Story = {
  args: { answers: [answer({ result: CONFLICTED })] },
};

/** 結果が分からないまま送り直して拒まれた状態。停止済みとは言い切らない。 */
export const ResendConflicted: Story = {
  args: { answers: [answer({ result: CONFLICTED, outcomeOpen: true })] },
};

/** 停止したか分からない状態。 */
export const OutcomeUnknown: Story = {
  args: { answers: [answer({ result: UNKNOWN, outcomeOpen: true })] },
};

/** 対象が送られてこなかった状態。開き直す先を文言が示す。 */
export const TargetLost: Story = {
  args: {
    answers: [
      answer({
        row: null,
        label: null,
        result: failedActionState({ formError: SUSPEND_TARGET_LOST_MESSAGE }),
      }),
    ],
  },
};
