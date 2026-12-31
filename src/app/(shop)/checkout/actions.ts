"use server";

import { refresh, revalidatePath } from "next/cache";
import { RedirectType, redirect, unstable_rethrow } from "next/navigation";
import { z } from "zod";

import { getSignedInCart, removeMyCartItem } from "@/adapters/server/api/cart";
import { createPurchase, PURCHASE_COUPON_FIELD } from "@/adapters/server/api/purchases";
import { reportUnsentFailure } from "@/adapters/server/http/unsent-failure";
import { reserve, sendRecorded } from "@/adapters/server/submission-record/submission-record";
import {
  endSubmission,
  ORDER,
  readContext,
  readTicket,
  reserveAgain,
  stopFor,
  toReserveReply,
  toSendReply,
  UNREADABLE,
} from "@/app/recorded-submission";
import { findAppError, isUnauthenticated } from "@/errors/app-error";
import { getDefaultErrorMeta, resolveErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { errorMetaFrom } from "@/errors/error-meta";
import { loginPath } from "@/features/auth/facade/paths";
import { CHECKOUT_PATH } from "@/features/checkout/facade/paths/paths";
import { COUPON_ID_FIELD, SHOWN_LINES_FIELD } from "@/features/checkout/form-fields";
import {
  type ContentChangedState,
  NOTHING_TO_ORDER_MESSAGE,
  PLACE_ORDER_CONFLICT,
  type PlaceOrderFormState,
  type RefetchedFailure,
} from "@/features/checkout/form-state";
import { linesDigestOf } from "@/features/checkout/lines-digest";
import { parseShownLines } from "@/features/checkout/parse-shown-lines";
import { purchaseCompletePath } from "@/features/checkout/paths";
import { changesSinceShown, type ShownLine, shownLinesOf } from "@/features/checkout/shown-lines";
import { getLogger, reportQuietly } from "@/logging/logging.server";
import {
  type ActionState,
  actionStateFromError,
  failedActionState,
  succeededActionState,
} from "@/model/action-state";
import type { Cart } from "@/model/cart/cart";
import { type CouponId, toCouponId } from "@/model/coupon/coupon";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import type {
  EndReply,
  ReserveReply,
  ScreenContext,
  SendReply,
  SubmissionSource,
  SubmissionTicket,
} from "@/model/submission-record";
import type { ScreenViewer } from "@/model/viewer";

const INVALID_REQUEST_MESSAGE = "画面を開き直してから、もう一度お試しください。";
const CONFLICT_MESSAGE =
  "確定するあいだに在庫か価格が変わりました。内容を確かめてから、もう一度お試しください。";
const CONTENT_CHANGED_MESSAGE =
  "注文はまだ確定していません。新しい内容を確かめてから、もう一度確定してください。";
const COUPON_REJECTED_MESSAGE =
  "選んだクーポンを使えなかったため、注文は確定していません。クーポンを選び直してください。";
const COUPON_REJECTED_FIELD_MESSAGE = "このクーポンは使えなくなりました。選び直してください。";

/**
 * 送信に載ったクーポンを読む。
 *
 * @param formData - 送信された入力
 * @returns 載っていなければ null。識別子として読めなければ undefined
 */
function readCouponId(formData: FormData): CouponId | null | undefined {
  const raw = formData.get(COUPON_ID_FIELD);

  if (raw === null) {
    return null;
  }

  const parsed = z.uuid().safeParse(raw);

  return parsed.success ? toCouponId(parsed.data) : undefined;
}

/**
 * 確定がクーポンを理由に拒まれたか。
 *
 * @param error - 確定で投げられたエラー
 * @returns 接続先がクーポンを名指しして拒んでいれば true
 */
function isCouponRejected(error: unknown): boolean {
  return (
    findAppError(error)?.kind === ErrorKind.VALIDATION &&
    (errorMetaFrom(error)?.details ?? []).includes(PURCHASE_COUPON_FIELD)
  );
}

/**
 * 確定で投げられたエラーを、画面へ返す状態に写す。
 *
 * @remarks
 * 画面に出ている内容が古いと分かる失敗では、確認画面を取り直させます。認証が切れていれば
 * ログイン画面へ送るため、戻りません。
 *
 * @param error - 確定で投げられたエラー
 * @returns 確定の失敗。分類つき
 */
function purchaseFailureState(error: unknown): OrderState {
  if (isUnauthenticated(error)) redirect(loginPath(CHECKOUT_PATH));

  if (findAppError(error)?.kind === ErrorKind.CONFLICT) {
    refresh();

    return {
      status: "error",
      formError: CONFLICT_MESSAGE,
      kind: ErrorKind.CONFLICT,
      refetched: true,
    };
  }

  if (isCouponRejected(error)) {
    refresh();

    return {
      status: "error",
      formError: COUPON_REJECTED_MESSAGE,
      fieldErrors: { [COUPON_ID_FIELD]: [COUPON_REJECTED_FIELD_MESSAGE] },
      kind: ErrorKind.VALIDATION,
      refetched: true,
    };
  }

  return actionStateFromError(error);
}

/**
 * 購入を送る前の失敗を、画面へ返す状態に写す。
 *
 * @remarks
 * 分類を付けません。付けると、送っていない購入の結果として画面が読み、キーを替えるか、結果が
 * 分からないことにします。認証が切れていればログイン画面へ送るため、戻りません。
 *
 * @param error - カートの取得で投げられたエラー
 * @returns 理由だけを持つ失敗
 */
function unsentFailureState(error: unknown): OrderState {
  if (isUnauthenticated(error)) redirect(loginPath(CHECKOUT_PATH));

  reportQuietly(() =>
    getLogger().warn("購入の前にカートを読めませんでした", {
      cause: String(findAppError(error)?.cause ?? error),
    }),
  );

  const { message } = resolveErrorMeta(error) ?? getDefaultErrorMeta(ErrorKind.INTERNAL);

  return failedActionState({ formError: message });
}

/**
 * カートから購入した明細を取り除く。取り除けなくても投げない。
 *
 * @remarks
 * 購入は成立済みで、後始末の失敗は完了の表示を妨げません（[機能要件](../../../../docs/spec/route/shop/checkout/page.function.md#after-it-succeeds)）。
 *
 * 買った明細だけを取り除きます。カートを丸ごと空にすると、買えなくて今回の購入から外れた明細まで
 * 消え、利用者が選び直す手掛かりを失います。
 *
 * @param viewer - 画面を開いた人。
 * @param lines - 取り除く対象の明細。
 */
async function removeOrderedLines(
  viewer: ScreenViewer,
  lines: readonly ShownLine[],
): Promise<void> {
  try {
    await Promise.all(lines.map(({ productId }) => removeMyCartItem(viewer, productId)));
  } catch (cause) {
    unstable_rethrow(cause);

    reportQuietly(() =>
      getLogger().warn("購入した明細をカートから取り除けませんでした", { cause: String(cause) }),
    );
  }
}

/** 購入の記録に残す、明細の照合値の項目。 */
const LINES_CONTENT = "lines";
/** 購入の記録に残す、クーポンの項目。使わないなら載せない。 */
const COUPON_CONTENT = "coupon";

type OrderState =
  (ActionState<string, typeof COUPON_ID_FIELD> & { readonly refetched?: never }) | RefetchedFailure;

/**
 * 購入を送る前に、画面で見せた内容を確かめて記録する。
 *
 * @remarks
 * **画面で見せた明細といまのカートが 1 つでも違えば、記録も送信もしません。** 画面を取り直させ、違いで
 * 止まったことだけを返します（[機能要件](../../../../docs/spec/route/shop/checkout/page.function.md#line-items-included-in-the-purchase)）。
 *
 * @param screen - 画面の前提
 * @param source - 送信された入力。前の購入を確かめるなら、その照合値
 * @returns 記録した送信を指す値。止めたか断ったなら、その理由
 */
export async function reserveOrderAction(
  screen: ScreenContext,
  source: SubmissionSource,
): Promise<ReserveReply<PlaceOrderFormState>> {
  const context = readContext(screen);
  if (context === null) return UNREADABLE;
  if (!(source instanceof FormData)) {
    return reserveAgain(ORDER, context, source, CHECKOUT_PATH);
  }

  const key = z.uuid().safeParse(source.get(IDEMPOTENCY_KEY_FIELD));
  const couponId = readCouponId(source);
  const shownLines = parseShownLines(source.get(SHOWN_LINES_FIELD));

  if (!key.success || couponId === undefined || shownLines === null) {
    return rejected(failedActionState({ formError: INVALID_REQUEST_MESSAGE }));
  }

  const stopped = await stopFor(context.person, CHECKOUT_PATH);
  if (stopped !== null) return stopped;

  let cart: Cart;

  try {
    cart = await getSignedInCart();
  } catch (error) {
    unstable_rethrow(error);

    return rejected(unsentFailureState(error));
  }

  if (changesSinceShown(shownLines, cart.lines).length > 0) {
    return rejected(contentChangedState());
  }

  if (shownLines.length === 0) {
    return rejected(failedActionState({ formError: NOTHING_TO_ORDER_MESSAGE }));
  }

  return toReserveReply(
    await reserve(
      ORDER,
      { ...context, key: key.data },
      {
        content: [
          [LINES_CONTENT, await linesDigestOf(shownLines)],
          ...(couponId === null ? [] : [[COUPON_CONTENT, couponId] as const]),
        ],
        target: null,
      },
    ),
    CHECKOUT_PATH,
  );
}

/**
 * 記録した購入を確定する。
 *
 * @remarks
 * **明細は、送る直前のカートから組みます。** 記録した明細と違えば送りません。
 *
 * **クーポンを理由に拒まれたら、候補を取り直してから返します。** 拒まれたクーポンは取り直した候補に
 * 並びません（[機能要件](../../../../docs/spec/route/shop/checkout/page.function.md#submitting-the-order)）。
 *
 * **取り直したことは、返す失敗の分類が替わっても伝えます。** 前の購入の結果が分からないままなら、
 * クーポンの拒否も結果の分からない失敗に替わり、分類からは読めません。
 *
 * **成立したら、積み増しではなく置き換えで完了画面へ移ります。** 確定した後の確認画面はもう見せる
 * 内容を持たず、被せた overlay の中から確定したときは、その overlay が積んだ 1 件が戻り先として残ります。
 *
 * @param ticket - 記録した送信を指す値
 * @returns 確定の失敗。成立したら完了画面へ移るため、戻らない
 */
export async function sendOrderAction(
  ticket: SubmissionTicket,
): Promise<SendReply<PlaceOrderFormState>> {
  const recorded = readTicket(ticket);
  if (recorded === null) return UNREADABLE;

  const ordered: {
    lines: readonly ShownLine[];
    purchaseId: string | null;
    unsent: UnsentOrder | null;
    refetched: boolean;
  } = { lines: [], purchaseId: null, unsent: null, refetched: false };
  const result = await sendRecorded<OrderState>(ORDER, recorded, {
    run: async (send, content) => {
      const recordedContent = new Map(content);
      const couponId = recordedContent.get(COUPON_CONTENT);
      const lines = await linesToOrder(recordedContent.get(LINES_CONTENT));
      if (lines.status !== "ready") {
        ordered.unsent = lines;

        return lines.state;
      }

      ordered.lines = lines.lines;

      try {
        const purchaseId = await createPurchase(
          lines.lines,
          send,
          couponId === undefined ? null : toCouponId(couponId),
        );
        ordered.purchaseId = purchaseId;

        return succeededActionState(purchaseId);
      } catch (error) {
        unstable_rethrow(error);

        const state = purchaseFailureState(error);
        ordered.refetched = state.refetched === true;
        if (!send.isSent) reportUnsentFailure(ORDER.name, error);

        return state;
      }
    },
    receiptOf: () => ordered.purchaseId,
  });
  const { lines, unsent } = ordered;

  if (result.status === "failed" && unsent !== null) {
    if (unsent.status === "changed" && result.isResent) {
      return { status: "stopped", stop: "content-changed", view: result.view };
    }

    return { status: "failed", state: unsent.state, view: result.view };
  }

  const reply = toSendReply(result, PLACE_ORDER_CONFLICT, CHECKOUT_PATH);

  if (reply.status === "failed" && reply.state.status === "error" && ordered.refetched) {
    return { ...reply, state: { ...reply.state, refetched: true } };
  }

  if (reply.status !== "completed" || reply.state.status !== "success") {
    return reply;
  }

  await removeOrderedLines({ kind: "person", reference: recorded.person }, lines);

  // 経路を 1 つ指定しても外枠は古いままなので、layout の段で無効にする。買った直後の画面に、
  // 買った物が残って見えることになる。
  // eslint-disable-next-line project-rules/no-app-wide-revalidate -- 明細は外枠に出る
  revalidatePath("/", "layout");

  redirect(purchaseCompletePath(reply.state.value, reply.proof), RedirectType.replace);
}

/**
 * 結果の分からない購入を終わらせる。
 *
 * @param person - 画面を開いた人の照合値
 * @param refs - 画面が見せていた購入
 * @returns 終わらせた後の状態。止めたなら、その理由
 */
export async function endOrderAction(person: string, refs: readonly string[]): Promise<EndReply> {
  return endSubmission(ORDER, person, refs, CHECKOUT_PATH);
}

/**
 * 記録する前に断った返事を組む。
 *
 * @param state - 断った理由
 * @returns 画面への返事
 */
function rejected(state: PlaceOrderFormState): ReserveReply<PlaceOrderFormState> {
  return { status: "rejected", state };
}

/** 明細を揃えられず、送らなかった購入。 */
type UnsentOrder =
  | { readonly status: "changed"; readonly state: OrderState & ContentChangedState }
  | { readonly status: "unread"; readonly state: OrderState };

/**
 * 購入に載せる明細を、いまのカートから組む。
 *
 * @param digest - 記録した明細の照合値
 * @returns 明細。記録と違うか、カートを読めなければ、その理由
 */
async function linesToOrder(
  digest: string | undefined,
): Promise<{ readonly status: "ready"; readonly lines: readonly ShownLine[] } | UnsentOrder> {
  let lines: readonly ShownLine[];

  try {
    lines = shownLinesOf((await getSignedInCart()).lines);
  } catch (error) {
    unstable_rethrow(error);

    return { status: "unread", state: unsentFailureState(error) };
  }

  if ((await linesDigestOf(lines)) !== digest) {
    return { status: "changed", state: contentChangedState() };
  }

  return { status: "ready", lines };
}

/**
 * 画面で見せた内容がカートと違うことを、画面へ返す状態にする。画面を取り直させる。
 *
 * @returns 違いで止まったことを伝える失敗
 */
function contentChangedState(): ContentChangedState {
  refresh();

  return { status: "error", formError: CONTENT_CHANGED_MESSAGE, contentChanged: true };
}
