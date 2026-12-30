import "server-only";

import { findAppError } from "@/errors/app-error";
import { getLogger, reportQuietly } from "@/logging/logging.server";
import { type ActionState, actionStateFromError, withoutFailureKind } from "@/model/action-state";

/**
 * 冪等キーを載せる要求を送る前に起きた失敗を、画面へ返す結果にする。
 *
 * @remarks
 * 画面は分類を送信の結果として読むので、送っていない失敗には付けません。原因はログに残します。
 *
 * @typeParam T - 成功時に画面へ返す値
 * @typeParam TField - 項目エラーのキーになり得る項目名
 * @param operation - ログに残す操作の名前
 * @param error - 投げられた値
 * @returns 文言だけを載せ、分類を持たない失敗の状態
 */
export function unsentFailureState<T, TField extends string = string>(
  operation: string,
  error: unknown,
): ActionState<T, TField> {
  reportUnsentFailure(operation, error);

  return withoutFailureKind(actionStateFromError(error));
}

/**
 * 冪等キーを載せる要求を送る前に起きた失敗の原因を、ログに残す。
 *
 * @param operation - ログに残す操作の名前
 * @param error - 投げられた値
 */
export function reportUnsentFailure(operation: string, error: unknown): void {
  reportQuietly(() =>
    getLogger().warn("送信の前に失敗しました", {
      operation,
      cause: String(findAppError(error)?.cause ?? error),
    }),
  );
}
