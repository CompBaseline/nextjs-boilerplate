import { type $ZodType, safeParse } from "zod/v4/core";

import { assertRequestTargetWithinBudget } from "@/adapters/http/url-budget";
import { MAX_URL_BYTES } from "@/config/http/http.client";
import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

import { failureOf } from "./failure";

/** 呼び出し 1 件の指定。既定は打ち切りも持たない GET。 */
export type RequestOptions = {
  /** 条件が変わった、または画面を離れたときに取得を打ち切る合図。 */
  readonly signal?: AbortSignal;
  /**
   * HTTP メソッド。既定は `GET`。
   *
   * @remarks
   * **本文を載せる口を持ちません。** 引数を持たない要求（取得、購読の発券）だけがここを通ります。
   */
  readonly method?: "GET" | "POST";
  readonly headers?: Readonly<Record<string, string>>;
};

/**
 * 同一オリジンの BFF を叩き、応答を検証して返す。
 *
 * @remarks
 * ブラウザーから BFF へ送る本文のない要求に使います。本文を届けるだけの要求は `deliver` です。ストリーム接続とテレメトリーの送信は
 * それぞれのアダプターが持ちます。timeout・再試行・遮断を持たない理由は
 * [adapters の README](../../README.md#browser-originated-fetch-endpoints) が持ちます。
 *
 * **送る前に予算を確かめます。** 予算を超えた要求は経路の中継が弾き、返るのは中継が
 * 組み立てた応答です。送る前に落とせば、条件が多すぎることを画面が同じ 1 つの分類で扱えます。
 *
 * 生の status を投げ直さず分類へ写します。呼び出し側は「入力が悪いのか、取得できなかったのか」
 * だけを見て表示を決めます。
 *
 * @typeParam T - 検証を通過した応答本体の型（`schema` の推論結果）
 * @param path - 同一オリジンの絶対パス。クエリを含み、percent-encode 済みであること
 * @param schema - 応答の検証スキーマ。core の型を受けるため、`zod` と `zod/mini` のどちらも渡せる
 * @param options - 打ち切りの合図と、取得以外の要求で使う method、添えるヘッダー
 * @returns 検証を通過した応答本体（`schema` が推論する `T`）
 * @throws 送る前に URL が予算を超えているとき（`uri-too-long`）、応答が `ok` でないとき、または
 *   JSON として読めない・検証に失敗したとき（`internal`）に `AppError` を投げる。通信そのものの失敗と
 *   打ち切り（`AbortError`）は `AppError` に包まず、そのまま伝わる
 */
export async function request<T>(
  path: string,
  schema: $ZodType<T>,
  options: RequestOptions = {},
): Promise<T> {
  assertRequestTargetWithinBudget(path, MAX_URL_BYTES);

  const response = await fetch(path, {
    method: options.method ?? "GET",
    headers: { ...options.headers, accept: "application/json" },
    signal: options.signal,
  });

  if (!response.ok) {
    throw failureOf(response);
  }

  const parsed = safeParse(schema, await readJson(response, path));

  if (!parsed.success) {
    throw createAppError(ErrorKind.INTERNAL, { cause: parsed.error });
  }

  return parsed.data;
}

/**
 * 応答の本文を JSON として読む。
 *
 * @remarks
 * 読めなかった失敗に残すのは、クエリを除いた送り先・状態コード・例外の種類だけです。元の例外は
 * `cause` に付けません。
 *
 * @param response - 読む対象の応答
 * @param path - 失敗に残す送り先
 * @returns JSON として読んだ値
 * @throws JSON として読めないとき（`internal`）。通信の失敗と打ち切りは、そのエラーのまま
 */
async function readJson(response: Response, path: string): Promise<unknown> {
  try {
    return await response.json();
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) throw cause;

    const pathname = path.replace(/\?.*$/, "");

    throw createAppError(ErrorKind.INTERNAL, {
      cause: new Error(`応答を読めませんでした: ${pathname}（${response.status}、${cause.name}）`),
    });
  }
}
