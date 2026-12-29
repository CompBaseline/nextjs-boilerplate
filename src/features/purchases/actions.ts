"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { cancelMyPurchase, payMyPurchase } from "@/adapters/server/api/purchases";
import type { AttemptObserver } from "@/adapters/server/http/request";
import { createSubmissionTally } from "@/adapters/server/http/submission-tally";
import { findAppError, isUnauthenticated } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { loginPath } from "@/features/auth/facade/paths";
import {
  actionStateFromError,
  failedActionState,
  succeededActionState,
} from "@/model/action-state";
import { carryOpenSubmissions } from "@/model/open-submission";
import { readViewerField, type ScreenViewer } from "@/model/viewer";

import { purchaseDetailPath } from "./facade/paths/paths";
import { PURCHASE_TRANSITION_FORM_NAMES } from "./form-names";
import {
  CANCEL_CONFLICT_MESSAGE,
  PAY_CONFLICT_MESSAGE,
  type PurchaseTransitionState,
  TRANSITION_TARGET_LOST_MESSAGE,
} from "./form-state";

/** 購入 1 件の状態を進める呼び出し。 */
type PurchaseTransitionCall = (
  viewer: ScreenViewer,
  purchaseCode: string,
  onAttempt: AttemptObserver,
) => Promise<void>;

/**
 * 送信から対象の購入を取り出す。載っていなければ null。
 *
 * @param formData - 送信された FormData。
 * @returns 購入コード。取り出せなければ null。
 */
function readPurchaseCode(formData: FormData): string | null {
  const code = formData.get(PURCHASE_TRANSITION_FORM_NAMES.purchaseCode);

  return typeof code === "string" && code !== "" ? code : null;
}

/**
 * 購入 1 件の状態を進め、結果を画面の状態へ写す。
 *
 * @remarks
 * 成立したら `refresh()` で詳細を取り直させる。409 にだけ専用文言を当てる
 * （[機能要件](<../../../docs/spec/route/shop/purchases/[code]/page.function.md#conflict-409>)）。
 *
 * @param previous - 直前の状態。
 * @param formData - 送信された FormData。対象の購入コードを含む。
 * @param transition - 実際に状態を進める呼び出し（キャンセル or 支払い）。
 * @param conflictMessage - 409 で拒まれたときに出す専用の文言。
 * @returns 進めた結果の画面向け状態。
 */
async function runTransition(
  previous: PurchaseTransitionState,
  formData: FormData,
  transition: PurchaseTransitionCall,
  conflictMessage: string,
): Promise<PurchaseTransitionState> {
  const submission = createSubmissionTally();
  const state = await advancePurchase(formData, transition, conflictMessage, submission.onAttempt);

  return carryOpenSubmissions(previous, state, formData, [
    { target: readPurchaseCode(formData), conclusion: submission.conclusion },
  ]);
}

/**
 * 購入 1 件の状態を進める。
 *
 * @param formData - 送信された FormData。対象の購入コードを含む。
 * @param transition - 実際に状態を進める呼び出し（キャンセル or 支払い）。
 * @param conflictMessage - 409 で拒まれたときに出す専用の文言。
 * @param onAttempt - 試行ごとに、分かったことを受け取る関数。
 * @returns 進めた結果。
 */
async function advancePurchase(
  formData: FormData,
  transition: PurchaseTransitionCall,
  conflictMessage: string,
  onAttempt: AttemptObserver,
): Promise<PurchaseTransitionState> {
  const purchaseCode = readPurchaseCode(formData);

  if (purchaseCode === null) {
    return failedActionState({ formError: TRANSITION_TARGET_LOST_MESSAGE });
  }

  try {
    await transition(readViewerField(formData), purchaseCode, onAttempt);
  } catch (error) {
    if (isUnauthenticated(error)) redirect(loginPath(purchaseDetailPath(purchaseCode)));

    if (findAppError(error)?.kind === ErrorKind.CONFLICT) {
      return failedActionState({ formError: conflictMessage, kind: ErrorKind.CONFLICT });
    }

    return actionStateFromError(error);
  }

  refresh();

  return succeededActionState(undefined);
}

/**
 * 購入をキャンセルする。
 *
 * @remarks
 * 主体を断言しない
 * （[機能要件](<../../../docs/spec/route/shop/purchases/[code]/page.function.md#no-actor-assertion>)）。
 *
 * @param previous - `useActionState` が渡す直前の状態。
 * @param formData - 送信された FormData。対象の購入コードを含む。
 * @returns 進めた結果の画面向け状態。
 */
export async function cancelPurchaseAction(
  previous: PurchaseTransitionState,
  formData: FormData,
): Promise<PurchaseTransitionState> {
  return runTransition(previous, formData, cancelMyPurchase, CANCEL_CONFLICT_MESSAGE);
}

/**
 * 購入を支払う。主体を断言しない理由は {@link cancelPurchaseAction} と同じ。
 *
 * @param previous - `useActionState` が渡す直前の状態。
 * @param formData - 送信された FormData。対象の購入コードを含む。
 * @returns 進めた結果の画面向け状態。
 */
export async function payPurchaseAction(
  previous: PurchaseTransitionState,
  formData: FormData,
): Promise<PurchaseTransitionState> {
  return runTransition(previous, formData, payMyPurchase, PAY_CONFLICT_MESSAGE);
}
