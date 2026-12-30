"use client";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { useViewerValue } from "@/components/viewer-boundary";
import { hasOpenSubmission } from "@/model/open-submission";
import { submissionFailureTitle } from "@/model/submission-title";
import {
  type ShipmentCounts,
  type ShipmentState,
  shipmentBreakdown,
  shipmentSummary,
  suggestsRetry,
} from "../../form-state";

/** 一覧から消えた便。 */
export type DepartedShipment = {
  /** 便の購入者の識別子。 */
  readonly userId: string;
  /** 便に最後に届いた結果の件数。 */
  readonly counts: ShipmentCounts;
};

/** `ShipmentNotice` の props。 */
export type ShipmentNoticeProps = {
  /** 発送の結果。 */
  state: ShipmentState;
  /** 便が一覧から消えているときの、その便。 */
  departed?: DepartedShipment;
};

/**
 * 止まった発送の見出しを選ぶ。
 *
 * @param shipped - 発送した件数
 * @param isOutcomeOpen - 結果の分からない注文があるか
 * @returns 見出し
 */
function stoppedTitle(shipped: number, isOutcomeOpen: boolean): string {
  return shipped > 0
    ? "途中で止まりました"
    : submissionFailureTitle(isOutcomeOpen, "発送できませんでした");
}

/**
 * 発送の結果の知らせ。1 件以上通った後に止まったなら、件数の内訳も伝える。
 *
 * @param props - {@link ShipmentNoticeProps} を参照。
 */
export function ShipmentNotice({ departed, state }: ShipmentNoticeProps) {
  const viewer = useViewerValue();

  if (state.status === "idle") return null;

  if (departed !== undefined) return <DepartedNotice departed={departed} state={state} />;

  if (state.status === "success") {
    return <FormFeedback description={shipmentSummary(state.value)} title="発送を受け付けました" />;
  }

  const { counts, formError } = state;

  if (counts !== undefined && counts.shipped > 0) {
    return (
      <FormFeedback
        description={
          <>
            <p>{shipmentSummary(counts)}</p>
            {formError === null ? null : <p>{formError}</p>}
          </>
        }
        title={stoppedTitle(counts.shipped, false)}
        variant="destructive"
      />
    );
  }

  if (formError === null) return null;

  const isOutcomeOpen =
    state.handledCodes?.some((code) => hasOpenSubmission(state, viewer, code)) ?? false;

  return (
    <FormFeedback
      description={formError}
      title={stoppedTitle(0, isOutcomeOpen)}
      variant="destructive"
    />
  );
}

/**
 * 一覧から消えた便の、結果の知らせ。
 *
 * @remarks
 * 再試行を勧めません。注文がもう一覧に無く、再試行する所が無いためです。
 *
 * @param props - 便に最後に届いた結果と、その便
 */
function DepartedNotice({
  departed: { counts, userId },
  state,
}: {
  departed: DepartedShipment;
  state: ShipmentState;
}) {
  const isSuccess = state.status === "success";
  const isUnknown = counts.unknown > 0;
  const isUnknownOnly = isUnknown && counts.shipped + counts.refused + counts.unsent === 0;
  const reason = isUnknown ? null : reasonWithoutRetry(state);

  return (
    <FormFeedback
      title={isSuccess ? "発送を受け付けました" : stoppedTitle(counts.shipped, isUnknown)}
      variant={isSuccess ? "default" : "destructive"}
    >
      <p className="sr-only">宛先 {userId}</p>
      {isUnknownOnly ? null : <p>{shipmentBreakdown(counts)}</p>}
      {reason === null ? null : <p>{reason}</p>}
      <p>
        この便の注文は、発送待ちの一覧にもうありません。
        {isUnknown ? "発送済みの一覧にも無ければ、運用の担当へ確かめてください。" : null}
      </p>
    </FormFeedback>
  );
}

/**
 * 止まった理由の文を、再試行を勧めるものを除いて取り出す。
 *
 * @param state - 発送の結果
 * @returns 止まった理由。無いか、再試行を勧めるものなら null
 */
function reasonWithoutRetry(state: ShipmentState): string | null {
  if (state.status !== "error") return null;

  return state.kind !== undefined && suggestsRetry(state.kind) ? null : state.formError;
}
