"use client";

import { createContext, type ReactNode, use, useMemo, useState } from "react";

import { idleActionState } from "@/model/action-state";
import type { CampaignId } from "@/model/campaign/campaign";

import { type RowActionAnswer, useRowActionState } from "../../../../use-row-action-state";
import { useUnreadAnswers } from "../../../../use-unread-answers";
import { SUSPEND_FORM_NAMES } from "../../form-names";
import {
  SUSPEND_CONFLICT,
  type SuspendCampaignAction,
  type SuspendCampaignState,
} from "../../form-state";
import { useSuspendAttempts } from "../../use-suspend-attempts";
import { SuspendFeedback } from "../suspend-feedback/suspend-feedback";

/** 一覧が停止を送るために使う値。 */
export type CampaignSuspensionControls = {
  /** 直近の結果と、それが答えた行。 */
  readonly answer: RowActionAnswer<SuspendCampaignState>;
  /** 停止を送る操作。 */
  readonly formAction: (formData: FormData) => void;
  /** 行の、いまの試みの冪等キーを返す。 */
  readonly keyFor: (id: CampaignId) => string;
  /** いまの結果が一覧と一緒に表示されたことを知らせ、外れたと知らせる関数を返す。結果が届くたびに替わる。 */
  readonly reportListed: () => () => void;
  /** 一覧が停止済みとして並べている行を知らせる。 */
  readonly reportSuspended: (ids: readonly CampaignId[]) => void;
};

const CampaignSuspensionContext = createContext<CampaignSuspensionControls | null>(null);

/** `CampaignSuspension` の props。 */
export type CampaignSuspensionProps = {
  /** 停止の送信先。 */
  suspendAction: SuspendCampaignAction;
  /** いま見ている一覧の場所。表示されている一覧から変わると、一緒に表示された知らせを下げる。 */
  place: string;
  /** 一覧本体。 */
  children: ReactNode;
};

/**
 * 停止の送信と結果を、一覧の作り直しより外で持つ。
 *
 * @remarks
 * 結果と一覧を囲む枠は focus を受けられます。確認が閉じると同時に一覧が外れたとき、focus が戻る先に
 * なります。
 *
 * 一覧が停止済みと並べた行の失敗は、直近の結果でなければ下げます。成立した行も一覧は停止済みと
 * 並べるので、成立は下げません。
 *
 * @param props - {@link CampaignSuspensionProps} を参照。
 * @see Storybook `Features/Admin/Campaigns/List/Suspension`
 */
export function CampaignSuspension({ children, place, suspendAction }: CampaignSuspensionProps) {
  const [answers, formAction] = useRowActionState<SuspendCampaignState>(
    suspendAction,
    idleActionState(),
    {
      row: SUSPEND_FORM_NAMES.campaignId,
      label: SUSPEND_FORM_NAMES.campaignCode,
      conflict: SUSPEND_CONFLICT,
    },
  );
  const [answer] = answers;
  const keyFor = useSuspendAttempts(answers);
  const [unread, reportListed] = useUnreadAnswers(answers, place);
  const [suspended, setSuspended] = useState<readonly (string | null)[]>([]);
  const controls = useMemo(
    () => ({ answer, formAction, keyFor, reportListed, reportSuspended: setSuspended }),
    [answer, formAction, keyFor, reportListed],
  );

  return (
    <CampaignSuspensionContext value={controls}>
      <section aria-label="キャンペーン一覧" className="space-y-4 outline-hidden" tabIndex={-1}>
        <SuspendFeedback
          answers={unread.filter(
            ({ order, result, row }) =>
              order === answer.order || result.status === "success" || !suspended.includes(row),
          )}
        />
        {children}
      </section>
    </CampaignSuspensionContext>
  );
}

/**
 * 停止の送信と直近の結果を読む。
 *
 * @returns 一覧が停止を送るために使う値
 * @throws {@link CampaignSuspension} の外で呼ばれたとき
 */
export function useCampaignSuspension(): CampaignSuspensionControls {
  const controls = use(CampaignSuspensionContext);

  if (controls === null) throw new Error("CampaignSuspension の内側で使ってください");

  return controls;
}
