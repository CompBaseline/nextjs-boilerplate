"use client";

import { createContext, type ReactNode, use, useMemo } from "react";

import { useViewerValue } from "@/components/viewer-boundary";
import { idleActionState } from "@/model/action-state";
import { hasOpenSubmission } from "@/model/open-submission";

import { type RowActionAnswer, useRowActionState } from "../../../../use-row-action-state";
import { useUnreadAnswers } from "../../../../use-unread-answers";
import { WITHDRAW_FORM_NAMES } from "../../form-names";
import type { WithdrawUserAction, WithdrawUserState } from "../../form-state";
import { WithdrawFeedback } from "../withdraw-feedback/withdraw-feedback";

/** 一覧が退会を送るために使う値。 */
export type UserWithdrawalControls = {
  /** 直近の結果と、それが答えた行。 */
  readonly answer: RowActionAnswer<WithdrawUserState>;
  /** 退会を送る操作。 */
  readonly formAction: (formData: FormData) => void;
  /** いまの結果が一覧と一緒に表示されたことを知らせ、外れたと知らせる関数を返す。結果が届くたびに替わる。 */
  readonly reportListed: () => () => void;
};

const UserWithdrawalContext = createContext<UserWithdrawalControls | null>(null);

/** `UserWithdrawal` の props。 */
export type UserWithdrawalProps = {
  /** 退会の送信先。 */
  withdrawAction: WithdrawUserAction;
  /** いま見ている一覧の場所。表示されている一覧から変わると、一緒に表示された知らせを下げる。 */
  place: string;
  /** 一覧本体。 */
  children: ReactNode;
};

/**
 * 退会の送信と結果を、一覧の作り直しより外で持つ。
 *
 * @remarks
 * 結果と一覧を囲む枠は focus を受けられます。確認が閉じると同時に一覧が外れたとき、focus が戻る先に
 * なります。
 *
 * @param props - {@link UserWithdrawalProps} を参照。
 * @see Storybook `Features/Admin/Users/List/Withdrawal`
 */
export function UserWithdrawal({ children, place, withdrawAction }: UserWithdrawalProps) {
  const viewer = useViewerValue();
  const [answers, formAction] = useRowActionState<WithdrawUserState>(
    withdrawAction,
    idleActionState(),
    { row: WITHDRAW_FORM_NAMES.userId },
  );
  const [answer] = answers;
  const [unread, reportListed] = useUnreadAnswers(answers, place);
  const controls = useMemo(
    () => ({ answer, formAction, reportListed }),
    [answer, formAction, reportListed],
  );

  return (
    <UserWithdrawalContext value={controls}>
      <section aria-label="利用者一覧" className="space-y-4 outline-hidden" tabIndex={-1}>
        {unread.map(({ order, result }) => (
          <WithdrawFeedback
            isOutcomeOpen={
              result.target != null && hasOpenSubmission(result, viewer, result.target.id)
            }
            key={order}
            state={result}
          />
        ))}
        {children}
      </section>
    </UserWithdrawalContext>
  );
}

/**
 * 退会の送信と直近の結果を読む。
 *
 * @returns 一覧が退会を送るために使う値
 * @throws {@link UserWithdrawal} の外で呼ばれたとき
 */
export function useUserWithdrawal(): UserWithdrawalControls {
  const controls = use(UserWithdrawalContext);

  if (controls === null) throw new Error("UserWithdrawal の内側で使ってください");

  return controls;
}
