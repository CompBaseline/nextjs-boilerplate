"use client";

import { useActionState } from "react";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { Button } from "@/components/design-system/action/button/button";
import { BUTTON_VARIANT } from "@/components/design-system/action/button/button.definition";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/design-system/display/card/card";
import { useViewerValue, ViewerField } from "@/components/viewer-boundary";
import { idleActionState } from "@/model/action-state";
import { formatDateTime } from "@/model/datetime";
import { formatMoney } from "@/model/money";
import { hasOpenSubmission } from "@/model/open-submission";
import type { PurchaseDispatchGroup } from "@/model/purchase/purchase";
import { submissionFailureTitle } from "@/model/submission-title";
import { SHIPMENT_FORM_NAMES } from "../../form-names";
import { type ShipmentAction, type ShipmentState, shipmentSummary } from "../../form-state";
import { usePurchaseSubmission } from "../../use-purchase-submission";

/** 失敗した発送の結果。 */
type FailedShipment = Extract<ShipmentState, { status: "error" }>;

/** `DispatchGroupCard` の props。 */
export type DispatchGroupCardProps = {
  /** まとめて発送してよい組。 */
  group: PurchaseDispatchGroup;
  /** 発送の送信先。 */
  shipAction: ShipmentAction;
};

/**
 * 送信中は押せなくする操作。
 *
 * @remarks
 * 二重送信を止めるのと、押した操作が進んでいることを示すのを兼ねます。
 *
 * @param props - ボタンの文言と見た目と、送る注文がすべて送信中か
 * @defaultValue variant = BUTTON_VARIANT.DEFAULT
 */
function ShipSubmit({
  label,
  pending,
  pendingLabel,
  variant = BUTTON_VARIANT.DEFAULT,
}: {
  label: string;
  pending: boolean;
  pendingLabel: string;
  variant?: typeof BUTTON_VARIANT.DEFAULT | typeof BUTTON_VARIANT.OUTLINE;
}) {
  return (
    <Button pending={pending} pendingLabel={pendingLabel} size="sm" type="submit" variant={variant}>
      {label}
    </Button>
  );
}

/**
 * 失敗した発送の知らせ。1 件以上通った後に止まったなら、件数の内訳も伝える。
 *
 * @param props - 失敗した結果と、今回扱った注文に結果の分からないものが残っているか
 */
function ShipmentFailure({
  state,
  isOutcomeOpen,
}: {
  state: FailedShipment;
  isOutcomeOpen: boolean;
}) {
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
        title="途中で止まりました"
        variant="destructive"
      />
    );
  }

  return formError === null ? null : (
    <FormFeedback
      description={formError}
      title={submissionFailureTitle(isOutcomeOpen, "発送できませんでした")}
      variant="destructive"
    />
  );
}

/**
 * まとめて発送してよい 1 組。
 *
 * @remarks
 * **組そのものに識別子がありません。** 算出結果であって保存されたものではないため、見出しに置く
 * のは組をまとめている軸、すなわち購入者です。
 *
 * 契約の発送は購入 1 件ずつなので、まとめる側は同じ送信に注文を並べて送るだけです
 * （{@link SHIPMENT_FORM_NAMES}）。
 *
 * 何をどう見せるか（宛先の明示・1 件しかない便でまとめる操作を出さない・結果を便ごとに出す）は
 * [画面要件](../../../../../../docs/spec/route/admin/shipments/page.screen.md)。
 */
export function DispatchGroupCard({ group, shipAction }: DispatchGroupCardProps) {
  const viewer = useViewerValue();
  const [state, dispatch, pending] = useActionState<ShipmentState, FormData>(
    shipAction,
    idleActionState(),
  );
  const [formAction, sending] = usePurchaseSubmission(dispatch, pending);
  const isOutcomeOpen =
    state.handledCodes?.some((code) => hasOpenSubmission(state, viewer, code)) ?? false;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-baseline gap-2 text-base">
          宛先
          <span className="break-all font-mono font-normal text-muted-foreground text-sm">
            {group.userId}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ul className="flex flex-col divide-y">
          {group.purchases.map((purchase) => (
            <li
              className="flex flex-wrap items-center justify-between gap-3 py-3"
              key={purchase.code}
            >
              <div className="flex min-w-0 flex-col">
                <span className="break-all font-mono text-sm">{purchase.code}</span>
                <span className="text-muted-foreground text-sm">
                  {formatDateTime(purchase.orderedAt)} / {formatMoney(purchase.totalAmount)}
                </span>
              </div>
              <form action={formAction}>
                <ViewerField />
                <input
                  name={SHIPMENT_FORM_NAMES.purchaseCode}
                  type="hidden"
                  value={purchase.code}
                />
                <ShipSubmit
                  label="発送する"
                  pending={sending.includes(purchase.code)}
                  pendingLabel="発送しています…"
                  variant={BUTTON_VARIANT.OUTLINE}
                />
              </form>
            </li>
          ))}
        </ul>

        {group.purchases.length > 1 ? (
          <form action={formAction}>
            <ViewerField />
            {group.purchases.map((purchase) => (
              <input
                key={purchase.code}
                name={SHIPMENT_FORM_NAMES.purchaseCode}
                type="hidden"
                value={purchase.code}
              />
            ))}
            <ShipSubmit
              label="この便をまとめて発送"
              pending={group.purchases.every(({ code }) => sending.includes(code))}
              pendingLabel="この便をまとめて発送しています…"
            />
          </form>
        ) : null}

        {state.status === "success" ? (
          <FormFeedback description={shipmentSummary(state.value)} title="発送を受け付けました" />
        ) : null}

        {state.status === "error" ? (
          <ShipmentFailure isOutcomeOpen={isOutcomeOpen} state={state} />
        ) : null}
      </CardContent>
    </Card>
  );
}
