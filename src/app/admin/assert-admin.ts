import { redirect } from "next/navigation";

import { verifySession } from "@/adapters/server/auth/session";
import { assertViewer } from "@/adapters/server/auth/viewer";
import { createAppError, isUnauthenticated } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { loginPath } from "@/features/auth/facade/paths";
import { type ActionState, actionStateFromError } from "@/model/action-state";
import { isAdmin } from "@/model/authz";
import type { Session } from "@/model/session";
import type { ScreenViewer } from "@/model/viewer";

/**
 * 管理の操作に進めない要求をここで止める。
 *
 * @remarks
 * 役割より先に、画面を開いた人といまの人を比べる。人が変わっただけなのに、権限が無いと答えないため。
 *
 * session が無ければ、操作を出した画面へ戻る入り直しへ送る。`redirect` は投げて抜けるため、
 * 呼び出し側の `catch` は先頭で `unstable_rethrow` に通す。
 *
 * @param returnTo - 入り直した後に戻す画面のパス。
 * @param viewer - 画面を開いた人。
 * @throws 画面を開いた人として進めないか、管理の役割を持たないとき `AppError`。
 */
export async function assertAdmin(returnTo: string, viewer: ScreenViewer): Promise<void> {
  const session = await requireSession(returnTo);

  try {
    await assertViewer(viewer);
  } catch (error) {
    if (isUnauthenticated(error)) redirect(loginPath(returnTo));

    throw error;
  }

  assertRole(session);
}

/**
 * 管理の役割を持たない主体なら、画面へ返す拒否を返す。
 *
 * @remarks
 * session が無ければ {@link assertAdmin} と同じく、入り直しへ送ります。画面を開いた人とは比べません。
 * 比べる操作では、比べ終えた後に呼びます。
 *
 * @param returnTo - 入り直した後に戻す画面のパス。
 * @returns 拒否。進めるなら null
 */
export async function refusalOf(returnTo: string): Promise<ActionState<never, never> | null> {
  const session = await requireSession(returnTo);

  try {
    assertRole(session);

    return null;
  } catch (error) {
    return actionStateFromError(error);
  }
}

/**
 * いまの session を返す。無ければ入り直しへ送る。
 *
 * @param returnTo - 入り直した後に戻す画面のパス。
 * @returns いまの session
 */
async function requireSession(returnTo: string): Promise<Session> {
  const session = await verifySession();

  if (session === null) {
    redirect(loginPath(returnTo));
  }

  return session;
}

/**
 * 管理の役割を持つことを確かめる。
 *
 * @param session - いまの session
 * @throws 管理の役割を持たなければ `PERMISSION_DENIED` を {@link createAppError} で投げる。
 */
function assertRole(session: Session): void {
  if (!isAdmin(session)) {
    throw createAppError(ErrorKind.PERMISSION_DENIED, {
      cause: new Error("管理の操作に必要な役割がありません"),
    });
  }
}
