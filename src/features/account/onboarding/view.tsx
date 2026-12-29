"use client";

import { useCallback, useLayoutEffect, useState } from "react";
import { useWatch } from "react-hook-form";
import { HeldNotice } from "@/components/app-starter/held-notice/held-notice";
import { Button } from "@/components/design-system/action/button/button";
import { BUTTON_VARIANT } from "@/components/design-system/action/button/button.definition";
import type { WizardSteps } from "@/components/patterns/wizard-form/wizard-form";
import { WizardForm } from "@/components/patterns/wizard-form/wizard-form";
import { useHeldSubmission } from "@/components/use-held-submission";
import { ErrorKind } from "@/errors/error-kind";
import {
  type HeldDelivery,
  type HeldSeat,
  toHeldFormData,
} from "@/model/held-submission/held-form";
import type { SafeReturnUrl } from "@/model/return-url";
import { REGISTRATION_ATTEMPT_FIELD } from "@/model/user/registration";
import type { Prefecture } from "@/model/user/user";

import { registerAction } from "../actions";
import { ProfileSubmitButton } from "../ui/submit-button/submit-button";
import { useAddressField } from "../use-address-field";
import { useProfileFields } from "../use-profile-fields";
import { REGISTER_OPERATION, RETURN_URL_FIELD } from "./form-names";
import { registrationContentOf, registrationValuesOf } from "./registration-content";
import { ADDRESS_FIELDS, BASICS_FIELDS, isStepComplete, STEP_IDS } from "./steps";
import { RegistrationAddressSection } from "./ui/address-section/address-section";
import { RegistrationBasicsSection } from "./ui/basics-section/basics-section";
import { RegistrationConfirmSection } from "./ui/confirm-section/confirm-section";

const SUBMIT_LABEL = "登録する";
const PENDING_LABEL = "登録しています…";
const FAILURE_TITLE = "登録できませんでした";
/** 送信の結果が分からないあいだの見出し。登録が成立したかもしれない。 */
const OPEN_OUTCOME_TITLE = "結果を確認できませんでした";
const LOCKED_MESSAGE =
  "前回の登録の結果が分かるまで、内容は変えられません。同じ内容でもう一度登録してください。";

/** {@link OnboardingView} の props。 */
export type OnboardingViewProps = {
  /** 選べる都道府県。 */
  readonly prefectures: readonly Prefecture[];
  /** 登録を終えた利用者を戻す先。 */
  readonly returnUrl: SafeReturnUrl;
  /** 登録用の session が持つ試行。 */
  readonly attempt: string;
  /** 登録を預ける場所。 */
  readonly seat: HeldSeat;
};

/**
 * 9 項目を段に分けて進め、送信は最後の段で 1 回だけ行う登録の器。
 *
 * @remarks
 * 進捗と行き来だけを `WizardForm` が持ちます。
 * **送るのは、欄の値を持つ rhf の値です。** 前の送信を戻すと確認の段から開き、前の段の欄は DOM にありません。
 *
 * 検証といつ誤りを見せるかは `useProfileFields`、住所の補完は住所の段が持ちます。
 *
 * **今の段が埋まるまで次へは進めません**（`blocked`。判定は `steps.ts` の `isStepComplete`）。
 *
 * 鍵と、結果が分かるまでの控えは {@link useHeldSubmission} が持ちます（画面の約束は
 * `docs/spec/route/auth/onboarding/page.function.md#submission`）。
 *
 * パンくずを置きません。この画面に着いた利用者はまだどの画面にも入れず、戻れる祖先がありません。
 */
export function OnboardingView({ prefectures, returnUrl, attempt, seat }: OnboardingViewProps) {
  const deliver = useCallback(
    (delivery: HeldDelivery) =>
      registerAction(
        toHeldFormData(delivery, seat.person, {
          [RETURN_URL_FIELD]: returnUrl,
          [REGISTRATION_ATTEMPT_FIELD]: attempt,
        }),
      ),
    [attempt, returnUrl, seat.person],
  );
  const held = useHeldSubmission({
    operation: REGISTER_OPERATION,
    seat,
    conflict: "in-progress",
    deliver,
  });
  const { fill, isPending, outcomeOpen, send, state } = held;
  const fields = useProfileFields(null, state, held.formProps.autoComplete);
  const address = useAddressField(fields);
  const values = useWatch({ control: fields.control });
  const { getValues, replace } = fields;
  const [wizard, setWizard] = useState({ fill, round: 0 });

  if (wizard.fill !== fill) setWizard({ fill, round: wizard.round + 1 });

  useLayoutEffect(() => {
    if (fill !== null) replace(registrationValuesOf(fill.content ?? []));
  }, [fill, replace]);

  const register = useCallback(() => send(registrationContentOf(getValues())), [getValues, send]);

  const steps: WizardSteps = [
    {
      id: STEP_IDS[0],
      title: "基本情報",
      content: <RegistrationBasicsSection fields={fields} />,
      blocked: !isStepComplete(values, BASICS_FIELDS),
    },
    {
      id: STEP_IDS[1],
      title: "住所",
      content: (
        <RegistrationAddressSection address={address} fields={fields} prefectures={prefectures} />
      ),
      blocked: !isStepComplete(values, ADDRESS_FIELDS),
      nextLabel: "確認へ進む",
    },
    {
      id: STEP_IDS[2],
      title: "確認",
      content: <RegistrationConfirmSection control={fields.control} />,
    },
  ];

  return (
    <form
      {...held.formProps}
      action={register}
      className="flex max-w-2xl flex-col gap-8"
      onSubmit={address.cancel}
    >
      <HeldNotice failureTitle={FAILURE_TITLE} held={held} openTitle={OPEN_OUTCOME_TITLE} />

      {outcomeOpen ? <p className="text-muted-foreground text-sm">{LOCKED_MESSAGE}</p> : null}
      {outcomeOpen &&
      state.status === "error" &&
      (state.kind === ErrorKind.CONFLICT || state.kind === ErrorKind.PERMISSION_DENIED) ? (
        <Button
          disabled={isPending}
          type="button"
          variant={BUTTON_VARIANT.OUTLINE}
          onClick={held.revise}
        >
          入力を修正してやり直す
        </Button>
      ) : null}

      <fieldset className="contents" disabled={held.isChecking || held.isUnverifiable}>
        <WizardForm
          key={wizard.round}
          label="登録"
          locked={isPending || outcomeOpen}
          startIndex={fill === null || fill.content === null ? 0 : STEP_IDS.length - 1}
          steps={steps}
          submit={<ProfileSubmitButton label={SUBMIT_LABEL} pendingLabel={PENDING_LABEL} />}
        />
      </fieldset>
    </form>
  );
}
