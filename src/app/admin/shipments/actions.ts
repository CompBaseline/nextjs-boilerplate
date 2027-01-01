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
  type ShipmentCounts,
  type ShipmentState,
  shipmentSummary,
} from "@/features/admin/shipments/form-state";
import { loginPath } from "@/features/auth/facade/paths";
import {
  actionStateFromError,
  failedActionState,
  succeededActionState,
} from "@/model/action-state";
import {
  carryOpenSubmissions,
  hasOpenSubmission,
  type OpenSubmissionCarrier,
  type SubmissionAnswer,
} from "@/model/open-submission";
import { readViewerField, type ScreenViewer, toViewerValue } from "@/model/viewer";
import { assertAdmin } from "../assert-admin";

/**
 * 送信から、発送する購入を取り出す。
 *
 * @param formData - 発送・配達の送信内容。
 * @returns 文字列として読めた購入コードを、届いた順に重ねずに並べたもの。1 件も載っていなければ空の並び。
 */
function readPurchaseCodes(formData: FormData): readonly string[] {
  const codes = formData
    .getAll(SHIPMENT_FORM_NAMES.purchaseCode)
    .flatMap((value) => (typeof value === "string" && value !== "" ? [value] : []));

  return [...new Set(codes)];
}

/** 扱った注文 1 件の結論。 */
type ShipmentAnswer = SubmissionAnswer & { readonly target: string };

/** 順に送った結果。 */
type ShipmentProgress = {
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
 * 衝突（`CONFLICT`）は先へ進み、それ以外の失敗は打ち切ります
 * （`docs/spec/route/admin/shipments/page.function.md#when-rejected-midway`）。打ち切っても、
 * そこまでに扱った注文の結論は返します。使い道は {@link shipPurchasesAction}。
 *
 * @param viewer - 画面を開いた人
 * @param purchaseCodes - 順に発送する購入コード。
 * @returns 扱った注文ごとの送信の結論と、打ち切った理由（最後まで送れば null）。
 */
async function shipEach(
  viewer: ScreenViewer,
  purchaseCodes: readonly string[],
): Promise<ShipmentProgress> {
  const answers: ShipmentAnswer[] = [];

  for (const purchaseCode of purchaseCodes) {
    const submission = createSubmissionTally();

    try {
      await shipPurchase(viewer, purchaseCode, submission.onAttempt);
    } catch (error) {
      unstable_rethrow(error);

      if (findAppError(error)?.kind !== ErrorKind.CONFLICT) {
        answers.push({ target: purchaseCode, conclusion: submission.conclusion });

        return { answers, abort: { error } };
      }
    }

    answers.push({ target: purchaseCode, conclusion: submission.conclusion });
  }

  return { answers, abort: null };
}

/**
 * 送ろうとした注文を、結果ごとに数える。
 *
 * @remarks
 * どの注文も 4 つのうち 1 つだけに数えるので、合計は送ろうとした注文の数と一致します。
 *
 * 「分からない」には、前の送信で結果が分からなくなり、まだ成立を確かめられていない注文も入れます。今回は
 * 断られたか送っていなくても、前の送信で発送されているかもしれないためです。
 *
 * @param viewer - 画面を開いた人
 * @param purchaseCodes - 送ろうとした購入コード
 * @param answers - 扱った注文ごとの結論。`purchaseCodes` と同じ順で、打ち切った後の分は無い
 * @param earlier - 今回の送信より前の、結果の分からない送信の履歴
 * @returns 結果ごとの件数
 */
function countResults(
  viewer: ScreenViewer,
  purchaseCodes: readonly string[],
  answers: readonly ShipmentAnswer[],
  earlier: OpenSubmissionCarrier,
): ShipmentCounts {
  const counts = { shipped: 0, refused: 0, unknown: 0, unsent: 0 };

  for (const [index, purchaseCode] of purchaseCodes.entries()) {
    const conclusion = answers[index]?.conclusion ?? "unsent";

    if (conclusion === "completed") counts.shipped += 1;
    else if (
      conclusion === "open" ||
      hasOpenSubmission(earlier, toViewerValue(viewer), purchaseCode)
    ) {
      counts.unknown += 1;
    } else counts[conclusion] += 1;
  }

  return counts;
}

/**
 * 発送を指示する。
 *
 * @remarks
 * 1 件ずつの発送も、組をまとめた発送も、同じ送信で受けます（{@link SHIPMENT_FORM_NAMES}）。
 *
 * 1 件も通らなかったときと、途中で打ち切ったときに失敗にします。1 件でも通っているか、結果の
 * 分からない注文があれば、どちらでも一覧を取り直させます（`docs/spec/route/admin/shipments/page.function.md#refetch-if-even-one-went-through`）。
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
  const viewer = readViewerField(formData);

  try {
    await assertAdmin(ADMIN_SHIPMENT_QUEUE_PATH, viewer);
  } catch (error) {
    unstable_rethrow(error);

    return carryOpenSubmissions(
      previous,
      actionStateFromError<ShipmentCounts>(error),
      formData,
      [],
    );
  }

  const purchaseCodes = readPurchaseCodes(formData);

  if (purchaseCodes.length === 0) {
    const lost = failedActionState<ShipmentCounts>({ formError: SHIPMENT_TARGET_LOST_MESSAGE });

    return carryOpenSubmissions(previous, lost, formData, []);
  }

  const { answers, abort } = await shipEach(viewer, purchaseCodes);
  const earlier = carryOpenSubmissions(previous, {}, formData, []);
  const counts = countResults(viewer, purchaseCodes, answers, earlier);

  if (counts.shipped > 0 || counts.unknown > 0) {
    refresh();
  }

  if (abort !== null && isUnauthenticated(abort.error)) {
    redirect(loginPath(ADMIN_SHIPMENT_QUEUE_PATH));
  }

  const handledCodes = answers.map(({ target }) => target);

  const state = { ...concludeShipment(counts, abort), handledCodes };

  return carryOpenSubmissions(previous, state, formData, answers);
}

/**
 * 件数と打ち切った理由から、画面へ返す結果を決める。
 *
 * @param counts - 結果ごとの件数
 * @param abort - 打ち切った理由。最後まで送れば null
 * @returns 最後まで送って 1 件以上通れば成功、それ以外は件数を添えた失敗
 */
function concludeShipment(counts: ShipmentCounts, abort: ShipmentProgress["abort"]): ShipmentState {
  if (abort !== null) return { ...actionStateFromError<ShipmentCounts>(abort.error), counts };
  if (counts.shipped > 0) return succeededActionState(counts);

  const formError = counts.unknown > 0 ? shipmentSummary(counts) : SHIPMENT_CONFLICT_MESSAGE;

  return { ...failedActionState<ShipmentCounts>({ formError, kind: ErrorKind.CONFLICT }), counts };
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
