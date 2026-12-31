import "server-only";

import { redirect } from "next/navigation";
import { z } from "zod";

import {
  endRecord,
  haltFor,
  type RecordedOperation,
  type ReservationResult,
  reserveResend,
  type SendResult,
} from "@/adapters/server/submission-record/submission-record";
// sample:begin
import {
  isReadableBulkIssue,
  isSameBulkIssue,
} from "@/features/admin/coupons/bulk-issue/issue-content";
// sample:end
import { loginPath } from "@/features/auth/facade/paths";
import {
  type ActionState,
  actionStateFromError,
  carryViewerRefusal,
  withoutFailureKind,
} from "@/model/action-state";
import { type ConflictMeaning, leavesOutcomeOpen } from "@/model/idempotency-key";
import type {
  EndReply,
  ReserveReply,
  ScreenContext,
  SendReply,
  StoppedReply,
  SubmissionTicket,
} from "@/model/submission-record";

// sample:begin
/** 購入。 */
export const ORDER = { name: "order", stopsOutdated: true } as const satisfies RecordedOperation;
/** キャンペーンコードの受け取り。 */
export const COUPON_CLAIM = {
  name: "claim",
  stopsOutdated: false,
} as const satisfies RecordedOperation;
/** 利用者 1 人への発行。 */
export const COUPON_ISSUE = {
  name: "issue",
  stopsOutdated: false,
} as const satisfies RecordedOperation;
/** 全利用者への発行。 */
export const COUPON_BULK_ISSUE = {
  name: "bulk",
  stopsOutdated: true,
  disclosure: { isReadable: isReadableBulkIssue, isSame: isSameBulkIssue },
} as const satisfies RecordedOperation;
// sample:end

/** 画面から届いた値を読めなかったときの返事。 */
export const UNREADABLE: StoppedReply = { status: "stopped", stop: "record-missing", view: null };

/** 役割を失った人へ、終わらせる操作を断る返事。記録があるかは伝えない。 */
export const ROLE_REFUSED: StoppedReply = { ...UNREADABLE, viewerRefused: true };

const SETTLED = z.literal(true).brand<"submissionSettled">().parse(true);

const contextSchema = z.object({
  person: z.string(),
  known: z.array(z.string()),
  isResend: z.boolean().optional(),
});
const ticketSchema = contextSchema.extend({ ref: z.string(), attempt: z.string() });
const sourceSchema = z.object({ ref: z.string() });
const endSchema = z.object({ person: z.string(), refs: z.array(z.string()) });

/**
 * 画面の前提を読む。
 *
 * @param value - Server Action の引数
 * @returns 画面の前提。形が違えば null
 */
export function readContext(value: unknown): ScreenContext | null {
  return contextSchema.safeParse(value).data ?? null;
}

/**
 * 記録した送信を指す値を読む。
 *
 * @param value - Server Action の引数
 * @returns 記録した送信を指す値。形が違えば null
 */
export function readTicket(value: unknown): SubmissionTicket | null {
  return ticketSchema.safeParse(value).data ?? null;
}

/**
 * 画面を開いた人として続けられないなら、画面への返事を返す。
 *
 * @remarks
 * 記録を開く前に役割の判定や読み取りがある操作で、それより先に呼ぶ。
 *
 * @param person - 画面を開いた人の照合値
 * @param returnTo - ログインした後に戻る画面のパス。ログインしていなければ、ログイン画面へ送る
 * @returns 止める返事。続けられるなら null
 */
export async function stopFor(person: string, returnTo: string): Promise<StoppedReply | null> {
  const halt = await haltFor(person);
  if (halt?.status === "signed-out") redirect(loginPath(returnTo));

  return halt;
}

/**
 * 送る前の記録の結果を、画面への返事にする。
 *
 * @param result - 記録の結果
 * @param returnTo - ログインした後に戻る画面のパス。ログインしていなければ、ログイン画面へ送る
 * @returns 画面への返事
 */
export function toReserveReply(result: ReservationResult, returnTo: string): ReserveReply<never> {
  if (result.status === "signed-out") redirect(loginPath(returnTo));

  return result;
}

/**
 * 送信の結果を、画面への返事にする。
 *
 * @remarks
 * 成立したか分からない記録が残っていれば、最後の応答が拒否でも、結果が分からない失敗として返します。
 * 画面はそのキーと入力を保ち、成立していないとは言いません。誰がログインしているかを理由に断られた印は残します。
 *
 * @typeParam T - 成功時に画面へ返す値
 * @typeParam TField - 項目エラーのキーになり得る項目名
 * @param result - 送信の結果
 * @param conflict - 送信先が競合（409）を何に充てているか
 * @param returnTo - ログインした後に戻る画面のパス。ログインしていなければ、ログイン画面へ送る
 * @returns 画面への返事
 */
export function toSendReply<T, TField extends string>(
  result: SendResult<ActionState<T, TField>>,
  conflict: ConflictMeaning,
  returnTo: string,
): SendReply<ActionState<T, TField>> {
  switch (result.status) {
    case "signed-out":
      return redirect(loginPath(returnTo));
    case "stopped":
      return result;
    case "completed":
      return { status: "completed", state: result.value, ref: result.ref, proof: result.proof };
    case "failed": {
      if (!result.isSent && !result.isOpen && result.view.state === "none") {
        return {
          status: "failed",
          state: withoutFailureKind(result.value),
          settled: SETTLED,
          view: result.view,
        };
      }

      const isMisleading =
        result.isOpen && !leavesOutcomeOpen(result.value, conflict, result.isResent);

      return {
        status: "failed",
        state: isMisleading
          ? carryViewerRefusal(result.value, actionStateFromError(null))
          : result.value,
        ...(result.isOpen ? {} : { settled: SETTLED }),
        view: result.view,
      };
    }
  }
}

/**
 * 送信への返事を、操作の役割を失った人へ返す形にする。
 *
 * @remarks
 * 記録の内容と名前を、画面へ渡さない。止めた返事には、ログインの理由で断った印を付ける。
 *
 * @typeParam TState - 操作の結果の型
 * @param reply - 送信への返事
 * @returns 記録の状態を null にした返事。成立した返事は、そのまま
 */
export function toRoleRefused<TState>(reply: SendReply<TState>): SendReply<TState> {
  if (reply.status === "completed") return reply;

  return reply.status === "stopped"
    ? { ...reply, view: null, viewerRefused: true }
    : { ...reply, view: null };
}

/**
 * 画面が見せていた操作を終わらせる。
 *
 * @param operation - 操作
 * @param person - 画面を開いた人の照合値
 * @param refs - 画面が見せていた操作の照合値
 * @param returnTo - ログインした後に戻る画面のパス。ログインしていなければ、ログイン画面へ送る
 * @returns 画面への返事
 */
export async function endSubmission(
  operation: RecordedOperation,
  person: unknown,
  refs: unknown,
  returnTo: string,
): Promise<EndReply> {
  const input = endSchema.safeParse({ person, refs });
  if (!input.success) return UNREADABLE;

  const ended = await endRecord(operation, input.data.person, input.data.refs);
  if (ended.status === "signed-out") redirect(loginPath(returnTo));

  return ended;
}

/**
 * 結果の分からない操作を、同じキーで送り直すために記録する。
 *
 * @param operation - 操作
 * @param context - 画面の前提
 * @param source - 送り直す操作を指す値
 * @param returnTo - ログインした後に戻る画面のパス。ログインしていなければ、ログイン画面へ送る
 * @returns 画面への返事
 */
export async function reserveAgain(
  operation: RecordedOperation,
  context: ScreenContext,
  source: unknown,
  returnTo: string,
): Promise<ReserveReply<never>> {
  const input = sourceSchema.safeParse(source);
  if (!input.success) return UNREADABLE;

  return toReserveReply(
    await reserveResend(operation, { ...context, ref: input.data.ref }),
    returnTo,
  );
}
