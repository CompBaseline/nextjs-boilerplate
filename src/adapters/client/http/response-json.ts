import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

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
export async function readJson(response: Response, path: string): Promise<unknown> {
  try {
    return await response.json();
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) throw cause;

    const pathname = path.split("?")[0];

    throw createAppError(ErrorKind.INTERNAL, {
      cause: new Error(`応答を読めませんでした: ${pathname}（${response.status}、${cause.name}）`),
    });
  }
}
