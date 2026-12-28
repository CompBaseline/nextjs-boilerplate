import type { ReactNode } from "react";
import { fn } from "storybook/test";

import { openedWith, recordedActions } from "@/components/recorded-submission.fixture";
import { succeededActionState } from "@/model/action-state";
import type { OpenedRecord } from "@/model/submission-record";

import { CLAIM_CONFLICT, type ClaimCouponActions, type ClaimCouponFormState } from "./form-state";
import { ClaimRecord } from "./wallet/ui/claim-record/claim-record";

/**
 * カタログとテストでの、受け取りの結果。
 *
 * @remarks
 * 本物は成立すると一覧を取り直し、受け取った 1 枚は取り直した一覧に現れます。ここには取り直す
 * 先が無いので、成功を返して受け取った後の画面に留まります。
 */
export const claimAnswer = fn(
  (_formData: FormData): Promise<ClaimCouponFormState> =>
    Promise.resolve(succeededActionState(undefined)),
).mockName("claimAnswer");

/** {@link claimAnswer} の結果を返す Server Action の組。 */
export const CLAIM_ACTIONS: ClaimCouponActions = recordedActions(
  (formData) => claimAnswer(formData),
  { conflict: CLAIM_CONFLICT },
);

/** {@link ClaimStage} の props。 */
export type ClaimStageProps = {
  /** 受け取りを送る Server Action の組。省くと {@link CLAIM_ACTIONS}。 */
  actions?: ClaimCouponActions;
  /** 画面を開いたときの記録。省くと、何も記録していない。 */
  opened?: OpenedRecord | null;
  children: ReactNode;
};

/** 受け取りの記録を、route と同じく画面の外側に置く。 */
export function ClaimStage({
  actions = CLAIM_ACTIONS,
  opened = openedWith(),
  children,
}: ClaimStageProps) {
  return (
    <ClaimRecord actions={actions} opened={opened} operation="claim">
      {children}
    </ClaimRecord>
  );
}
