"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { HeldNotice } from "@/components/app-starter/held-notice/held-notice";
import { Button } from "@/components/design-system/action/button/button";
import {
  restartOnNextRender,
  useScreenRestarts,
} from "@/components/design-system/navigation/screen-link/use-screen-restarts";
import { useHeldSubmission } from "@/components/use-held-submission";
import { idleActionState } from "@/model/action-state";
import {
  type HeldDelivery,
  type HeldSeat,
  toHeldFormData,
} from "@/model/held-submission/held-form";
import type { ConflictMeaning } from "@/model/idempotency-key";
import { failuresOf, fieldMessagesOf, resendResultOf } from "../../confirmation-feedback";
import type { CouponDiscountField, CouponDiscountValues } from "../../coupon-discount";
import type { CouponScopeValues } from "../../coupon-scope";
import { ADMIN_CAMPAIGN_LIST_PATH, ADMIN_CAMPAIGN_NEW_PATH } from "../../paths";
import { CouponDiscountFields } from "../../ui/coupon-discount-fields/coupon-discount-fields";
import { CouponScopeFields } from "../../ui/coupon-scope-fields/coupon-scope-fields";
import type { AdminSelectOption } from "../../ui/select-field/select-field";
import { AdminTextField } from "../../ui/text-field/text-field";
import { useUnsavedChanges } from "../../ui/unsaved-changes-guard/unsaved-changes-guard";
import { useProductCandidates } from "../../use-product-candidates";
import { campaignContentOf, campaignValuesOf } from "./campaign-content";
import { closesConfirmation } from "./campaign-feedback";
import { confirmationOf } from "./campaign-summary";
import {
  CAMPAIGN_CONFIRMED_VALUE,
  CAMPAIGN_DEFINE_OPERATION,
  CAMPAIGN_FORM_NAMES,
} from "./form-names";
import {
  CAMPAIGN_FIELD_LABELS,
  CAMPAIGN_RESEND_CONFLICT_MESSAGE,
  type CampaignOwnField,
  type CreateCampaignAction,
  type CreateCampaignField,
  type CreateCampaignState,
} from "./form-state";
import { CampaignConfirmDialog } from "./ui/confirm-dialog/confirm-dialog";
import { CampaignLimitFields } from "./ui/limit-fields/limit-fields";
import { CampaignPeriodFields } from "./ui/period-fields/period-fields";
import { useCampaignValues } from "./use-campaign-values";
import { useHeldConfirmation } from "./use-held-confirmation";

const LOCKED_MESSAGE =
  "前回の定義の結果が分かるまで、内容は変えられません。同じ内容でもう一度定義してください。";

const FAILURE_TITLE = "定義できませんでした";

const CREATE_CONFLICT = "in-progress-on-resend" satisfies ConflictMeaning;

/** `AdminCampaignCreateView` の props。 */
export type AdminCampaignCreateViewProps = {
  /** 範囲として選べるカテゴリ。 */
  categoryOptions: readonly AdminSelectOption[];
  /** 定義の送信先。 */
  createAction: CreateCampaignAction;
  /** 定義を預ける場所。 */
  seat: HeldSeat;
};

/**
 * キャンペーンを定義する画面の、唯一の client island。
 *
 * @remarks
 * **送信の状態・冪等キー・打っている値は、この内側のフォームだけが持ちます。** 確認の面は送るときに
 * その値を載せ直し、弾かれたときは結果がそこへ返ります。定義した後にこの画面へ戻るか、画面を開いた人が
 * 替わると、フォームを作り直し、空の欄から始めます。
 *
 * **冪等キーと控えは {@link useHeldSubmission} が持ちます。** 結果が定まらない失敗の後は欄を止め、同じ
 * 内容の再送だけを受け付けます。別の内容を同じキーで送ると、接続先が拒むためです。その再送への
 * 409 は結果が定まらないままとして扱います（{@link resendResultOf}）。
 *
 * 画面が何を約束するかは
 * [機能要件](../../../../../docs/spec/route/admin/campaigns/new/page.function.md)と[画面要件](../../../../../docs/spec/route/admin/campaigns/new/page.screen.md)。
 *
 * @param props - {@link AdminCampaignCreateViewProps} を参照。
 * @see Storybook `Page/Admin/Campaigns/New`
 */
export function AdminCampaignCreateView(props: AdminCampaignCreateViewProps) {
  const restarts = useScreenRestarts(ADMIN_CAMPAIGN_NEW_PATH);

  return <CampaignForm key={`${restarts}:${props.seat.person}`} {...props} />;
}

/**
 * キャンペーンを定義するフォーム。送信の状態・冪等キー・打っている値を持つ。
 *
 * @param props - {@link AdminCampaignCreateViewProps} を参照。
 */
function CampaignForm({ categoryOptions, createAction, seat }: AdminCampaignCreateViewProps) {
  const idPrefix = useId();
  const deliver = useCallback(
    (delivery: HeldDelivery) =>
      createAction(
        toHeldFormData(delivery, seat.person, {
          [CAMPAIGN_FORM_NAMES.confirmed]: CAMPAIGN_CONFIRMED_VALUE,
        }),
      ),
    [createAction, seat.person],
  );
  const held = useHeldSubmission<void, CreateCampaignField>({
    operation: CAMPAIGN_DEFINE_OPERATION,
    seat,
    conflict: CREATE_CONFLICT,
    keepsCompleted: true,
    deliver,
  });
  const { earlierCompletions, fill, outcomeOpen, send, state } = held;
  const result = outcomeOpen
    ? resendResultOf<void, CreateCampaignField>(state, CAMPAIGN_RESEND_CONFLICT_MESSAGE)
    : state;
  const openerRef = useRef<HTMLButtonElement>(null);
  const [seenFill, setSeenFill] = useState(fill);
  const [productKeyword, setProductKeyword] = useState("");
  const values = useCampaignValues();
  const productCandidates = useProductCandidates(productKeyword);
  const isRefilled = seenFill !== fill;
  const restored = fill?.content ?? null;
  const refill = restored === null ? "emptied" : "restored";
  const dialog = useHeldConfirmation({ held, result, refill: isRefilled ? refill : null });
  const { dismissResult: dismiss, isOpen, markSent, open } = dialog;
  const isSavedAway = dialog.hasReturned && earlierCompletions > 0;
  const isSaved = useSaved({
    isCompleted: state.status === "success" || isSavedAway,
    isGivenUp: isRefilled && restored === null && !held.isAway,
  });
  const isWaiting = held.isPending || isSaved;
  const isLocked = isWaiting || held.isChecking || held.isUnverifiable;

  if (isRefilled) {
    setSeenFill(fill);

    if (restored === null) {
      values.reset();
      setProductKeyword("");
    } else {
      values.replace(campaignValuesOf(restored));
    }
  }

  useUnsavedChanges(values.dirty && !isSaved);
  useMoveToList(isSaved);

  const { own, setDiscount, setOwn, setScope, touch, touchAll } = values;

  const changeOwn = useCallback(
    (field: CampaignOwnField, value: string) => {
      setOwn(field, value);
      dismiss();
    },
    [dismiss, setOwn],
  );
  const changeCode = useCallback((value: string) => changeOwn("code", value), [changeOwn]);
  const leaveCode = useCallback(() => touch("code"), [touch]);
  const changeDiscount = useCallback(
    (next: CouponDiscountValues) => {
      setDiscount(next);
      dismiss();
    },
    [dismiss, setDiscount],
  );
  const leaveDiscount = useCallback((field: CouponDiscountField) => touch(field), [touch]);
  const changeScope = useCallback(
    (next: CouponScopeValues) => {
      setScope(next);
      dismiss();
    },
    [dismiss, setScope],
  );

  const openConfirmation = useCallback(() => {
    if (touchAll()) open();
  }, [open, touchAll]);

  const define = useCallback(() => {
    markSent();

    return send(campaignContentOf({ own, discount: values.discount, scope: values.scope }));
  }, [markSent, own, send, values.discount, values.scope]);

  const shown = dialog.isResultDismissed ? null : result;
  const messages = fieldMessagesOf(values.errors, shown);
  const categoryName =
    categoryOptions.find((option) => option.value === values.scope.categoryId)?.label ?? "";
  const confirmation = useMemo(
    () => confirmationOf(own, values.discount, values.scope, categoryName),
    [categoryName, own, values.discount, values.scope],
  );

  return (
    <div className="grid gap-8">
      <HeldNotice
        failureTitle={FAILURE_TITLE}
        held={{
          ...held,
          state: noticeStateOf(shown),
        }}
        isCovered={isOpen}
      />
      {outcomeOpen ? <p className="text-muted-foreground text-sm">{LOCKED_MESSAGE}</p> : null}
      <form {...held.formProps} aria-label="キャンペーンの定義" className="outline-hidden">
        <fieldset className="grid gap-8" disabled={isLocked || outcomeOpen}>
          <div className="sm:max-w-md">
            <AdminTextField
              controlId={`${idPrefix}code`}
              description="利用者が受け取るときに打つコードです。前後の空白を除き、大文字に揃えて保存します。"
              label={CAMPAIGN_FIELD_LABELS.code}
              name={CAMPAIGN_FORM_NAMES.code}
              onLeave={leaveCode}
              onValueChange={changeCode}
              required={true}
              type="text"
              value={own.code}
              {...(messages.code === undefined ? {} : { message: messages.code })}
            />
          </div>
          <CouponDiscountFields
            messages={messages}
            onLeave={leaveDiscount}
            onValuesChange={changeDiscount}
            values={values.discount}
          />
          <CouponScopeFields
            categoryOptions={categoryOptions}
            messages={messages}
            onProductSearchChange={setProductKeyword}
            onValuesChange={changeScope}
            productCandidates={productCandidates}
            values={values.scope}
          />
          <CampaignPeriodFields
            messages={messages}
            onLeave={touch}
            onValueChange={changeOwn}
            values={own}
          />
          <CampaignLimitFields
            messages={messages}
            onLeave={touch}
            onValueChange={changeOwn}
            values={own}
          />
        </fieldset>
      </form>
      <div className="flex flex-wrap items-center gap-3">
        <Button aria-disabled={isLocked} onClick={openConfirmation} ref={openerRef} type="button">
          内容を確認する
        </Button>
        <Button asChild variant="ghost">
          <Link href={ADMIN_CAMPAIGN_LIST_PATH}>キャンセル</Link>
        </Button>
      </div>
      <CampaignConfirmDialog
        confirmation={confirmation}
        failures={shown === null ? [] : failuresOf(shown, closesConfirmation)}
        formAction={define}
        onDismiss={dialog.close}
        open={isOpen}
        openerRef={openerRef}
        outcomeOpen={outcomeOpen}
        pending={isWaiting}
      />
    </div>
  );
}

/**
 * この画面で送った定義が成立したかを覚える。
 *
 * @param isCompleted - 成立の答えが届いたか、戻った後に成立していたと分かったか
 * @param isGivenUp - 見えている間に中身を手放し、空の欄から始めるか
 * @returns 成立したか
 */
function useSaved({
  isCompleted,
  isGivenUp,
}: {
  readonly isCompleted: boolean;
  readonly isGivenUp: boolean;
}): boolean {
  const [isSaved, setIsSaved] = useState(false);

  if (isSaved && isGivenUp) setIsSaved(false);
  else if (!isSaved && isCompleted) setIsSaved(true);

  return isSaved;
}

/**
 * 定義が成立したら、一覧へ 1 回だけ移す。
 *
 * @param isSaved - この画面で送った定義が成立したか
 */
function useMoveToList(isSaved: boolean): void {
  const router = useRouter();
  const hasMovedRef = useRef(false);

  useEffect(() => {
    if (!isSaved) {
      hasMovedRef.current = false;
      return;
    }

    /** 一覧へ 1 回だけ移す。戻るや進むでほかの画面へ向かっていれば、またこの画面が見えるまで移さない。 */
    const moveToList = () => {
      if (hasMovedRef.current || window.location.pathname !== ADMIN_CAMPAIGN_NEW_PATH) return;

      hasMovedRef.current = true;
      restartOnNextRender(ADMIN_CAMPAIGN_NEW_PATH);
      router.replace(ADMIN_CAMPAIGN_LIST_PATH);
    };
    moveToList();
    window.addEventListener("popstate", moveToList);

    return () => window.removeEventListener("popstate", moveToList);
  }, [isSaved, router]);
}

/**
 * 欄の上の知らせに出す結果を決める。欄の誤りは、それぞれの欄が伝えるので出さない。
 *
 * @param shown - 画面に出している結果。無ければ null
 * @returns 知らせに出す結果
 */
function noticeStateOf(shown: CreateCampaignState | null): CreateCampaignState {
  return shown === null || closesConfirmation(shown) ? idleActionState() : shown;
}
