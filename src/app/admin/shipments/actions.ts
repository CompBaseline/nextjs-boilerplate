"use server";

import { refresh } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";

import { deliverPurchase, shipPurchase } from "@/adapters/server/api/purchases";
import type { AttemptObserver } from "@/adapters/server/http/request";
import { createSubmissionTally } from "@/adapters/server/http/submission-tally";
import { findAppError, isUnauthenticated } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { ADMIN_SHIPMENT_QUEUE_PATH } from "@/features/admin/paths";
import { SHIPMENT_FORM_NAMES } from "@/features/admin/shipments/form-names";
import {
  DELIVERY_CONFLICT_MESSAGE,
  type DeliveryState,
  SHIPMENT_CONFLICT_MESSAGE,
  SHIPMENT_TARGET_LOST_MESSAGE,
  type ShipmentState,
} from "@/features/admin/shipments/form-state";
import { loginPath } from "@/features/auth/facade/paths";
import {
  actionStateFromError,
  failedActionState,
  succeededActionState,
} from "@/model/action-state";
import { carryOpenSubmissions, type SubmissionAnswer } from "@/model/open-submission";
import { readViewerField, type ScreenViewer } from "@/model/viewer";
import { assertAdmin } from "../assert-admin";

/**
 * 送信から発送する購入を取り出す。1 件も載っていなければ空の並び。
 *
 * @param formData - 発送・配達の送信内容。
 * @returns 文字列として読めた購入コードだけを並べたもの。
 */
function readPurchaseCodes(formData: FormData): readonly string[] {
  return formData
    .getAll(SHIPMENT_FORM_NAMES.purchaseCode)
    .flatMap((value) => (typeof value === "string" && value !== "" ? [value] : []));
}

/** 扱った注文 1 件の結論。 */
type ShipmentAnswer = SubmissionAnswer & { readonly target: string };

/** 順に送った結果。打ち切ったときも、そこまでに通った件数を持つ。 */
type ShipmentProgress = {
  readonly shipped: number;
  readonly refused: number;
  /** 扱った注文ごとの結論。送る前に止まって打ち切った注文も含む。 */
  readonly answers: readonly ShipmentAnswer[];
  /** 打ち切った理由。最後まで送れば null。 */
  readonly abort: { readonly error: unknown } | null;
};

/**
 * 受け取った購入を順に発送済みにする。
 *
 * @remarks
 * **1 件ずつ順に送ります。** 契約の発送が購入 1 件ずつで、まとめて指示する口が無いためです。
 * 並行に送らないのは、途中で拒まれたときにどこまで通ったのかを数えられなくなるためです。
 *
 * 衝突（`CONFLICT`）は数えて先へ進み、それ以外の失敗は打ち切ります
 * （`docs/spec/route/admin/shipments/page.function.md#when-rejected-midway`）。打ち切っても、
 * そこまでに通った件数は返します。使い道は {@link shipPurchasesAction}。
 *
 * @param viewer - 画面を開いた人
 * @param purchaseCodes - 順に発送する購入コード。
 * @returns 通った件数・拒まれた件数・注文ごとの送信の結論、および打ち切った理由（最後まで送れば null）。
 */
async function shipEach(
  viewer: ScreenViewer,
  purchaseCodes: readonly string[],
): Promise<ShipmentProgress> {
  let shipped = 0;
  let refused = 0;
  const answers: ShipmentAnswer[] = [];

  for (const purchaseCode of purchaseCodes) {
    const submission = createSubmissionTally();

    try {
      await shipPurchase(viewer, purchaseCode, submission.onAttempt);
      shipped += 1;
    } catch (error) {
      unstable_rethrow(error);

      if (findAppError(error)?.kind !== ErrorKind.CONFLICT) {
        answers.push({ target: purchaseCode, conclusion: submission.conclusion });

        return { shipped, refused, answers, abort: { error } };
      }

      refused += 1;
    }

    answers.push({ target: purchaseCode, conclusion: submission.conclusion });
  }

  return { shipped, refused, answers, abort: null };
}

/**
 * 発送を指示する。
 *
 * @remarks
 * 1 件ずつの発送も、組をまとめた発送も、同じ送信で受けます（{@link SHIPMENT_FORM_NAMES}）。
 *
 * 1 件も通らなかったときと、途中で打ち切ったときに失敗にします。1 件でも通っていれば、どちらでも
 * 一覧を取り直させます（`docs/spec/route/admin/shipments/page.function.md#refetch-if-even-one-went-through`）。
 *
 * 主体の断言が要る action なので、この層に置きます（[同層の README](../../README.md)）。
 *
 * @param previous - 直前の action state。
 * @param formData - 発送する購入の識別子群を積んだ送信内容。
 * @returns 発送結果を表す action state。
 */
export async function shipPurchasesAction(
  previous: ShipmentState,
  formData: FormData,
): Promise<ShipmentState> {
  const { state, answers } = await shipAll(formData);
  const handledCodes = answers.map(({ target }) => target);

  return carryOpenSubmissions(previous, { ...state, handledCodes }, formData, answers);
}

/**
 * 送信内容を確かめ、注文を順に発送する。
 *
 * @param formData - 送信内容
 * @returns 発送の結果と、扱った注文ごとの結論
 */
async function shipAll(formData: FormData): Promise<{
  readonly state: ShipmentState;
  readonly answers: readonly ShipmentAnswer[];
}> {
  const viewer = readViewerField(formData);

  try {
    await assertAdmin(ADMIN_SHIPMENT_QUEUE_PATH, viewer);
  } catch (error) {
    unstable_rethrow(error);

    return { state: actionStateFromError(error), answers: [] };
  }

  const purchaseCodes = readPurchaseCodes(formData);

  if (purchaseCodes.length === 0) {
    return {
      state: failedActionState({ formError: SHIPMENT_TARGET_LOST_MESSAGE }),
      answers: [],
    };
  }

  const { shipped, refused, answers, abort } = await shipEach(viewer, purchaseCodes);

  if (shipped > 0) {
    refresh();
  }

  if (abort !== null) {
    if (isUnauthenticated(abort.error)) redirect(loginPath(ADMIN_SHIPMENT_QUEUE_PATH));

    return { state: actionStateFromError(abort.error), answers };
  }

  if (shipped === 0) {
    return {
      state: failedActionState({ formError: SHIPMENT_CONFLICT_MESSAGE, kind: ErrorKind.CONFLICT }),
      answers,
    };
  }

  return { state: succeededActionState({ shipped, refused }), answers };
}

/**
 * 配達を確認する。
 *
 * @remarks
 * **1 件だけ受けます**（{@link DeliveryState}）。
 *
 * 通ったら一覧を取り直させます（`docs/spec/route/admin/shipments/page.function.md#delivery-confirmation`）。
 *
 * 置き場の判断は {@link shipPurchasesAction} と同じです。
 *
 * @param previous - 直前の action state。
 * @param formData - 配達を確認する購入コードを積んだ送信内容。
 * @returns 配達確認の結果を表す action state。
 */
export async function deliverPurchaseAction(
  previous: DeliveryState,
  formData: FormData,
): Promise<DeliveryState> {
  const [purchaseCode] = readPurchaseCodes(formData);
  const submission = createSubmissionTally();
  const state = await deliver(formData, submission.onAttempt);

  return carryOpenSubmissions(previous, { ...state, purchaseCode }, formData, [
    { target: purchaseCode ?? null, conclusion: submission.conclusion },
  ]);
}

/**
 * 送信内容を確かめ、注文を配達済みにする。
 *
 * @param formData - 送信内容
 * @param onAttempt - 試行ごとに、分かったことを受け取る関数
 * @returns 配達の確認の結果
 */
async function deliver(formData: FormData, onAttempt: AttemptObserver): Promise<DeliveryState> {
  const viewer = readViewerField(formData);

  try {
    await assertAdmin(ADMIN_SHIPMENT_QUEUE_PATH, viewer);
  } catch (error) {
    unstable_rethrow(error);

    return actionStateFromError(error);
  }

  const [purchaseCode] = readPurchaseCodes(formData);

  if (purchaseCode === undefined) {
    return failedActionState({ formError: SHIPMENT_TARGET_LOST_MESSAGE });
  }

  try {
    await deliverPurchase(viewer, purchaseCode, onAttempt);
  } catch (error) {
    unstable_rethrow(error);

    if (isUnauthenticated(error)) redirect(loginPath(ADMIN_SHIPMENT_QUEUE_PATH));

    if (findAppError(error)?.kind === ErrorKind.CONFLICT) {
      return failedActionState({ formError: DELIVERY_CONFLICT_MESSAGE, kind: ErrorKind.CONFLICT });
    }

    return actionStateFromError(error);
  }

  refresh();

  return succeededActionState({ purchaseCode });
}
