import { type $ZodType, safeParse } from "zod/v4/core";

import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

import { failureOf } from "./failure";
import { readJson } from "./response-json";

/**
 * 同一オリジンの BFF に JSON を送り、検証した答えを返す。
 *
 * @remarks
 * バックエンドに状態を作る操作には使いません。失敗には、送った本文も受け取った値も残しません。
 *
 * @typeParam T - 検証を通過した答えの型
 * @param path - 同一オリジンの絶対パス。クエリを含まない
 * @param body - 送る値
 * @param schema - 答えの検証スキーマ
 * @param signal - 打ち切りの合図。答えを読み終えるまで効く
 * @returns 検証を通過した答え
 * @throws 応答が `ok` でないときと、答えの形が違うとき（`internal`）`AppError`。通信の失敗と打ち切りは、
 *   そのまま伝わる
 */
export async function postJson<T>(
  path: string,
  body: unknown,
  schema: $ZodType<T>,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    throw failureOf(response);
  }

  const parsed = safeParse(schema, await readJson(response, path));

  if (!parsed.success) {
    throw createAppError(ErrorKind.INTERNAL, {
      cause: new Error(`応答の形が違います: ${path}`),
    });
  }

  return parsed.data;
}
