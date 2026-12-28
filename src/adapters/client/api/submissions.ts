import { SCREEN_VIEWER_HEADER } from "@/model/submission-record";

import { deliver } from "../http/deliver";
import { holds } from "../http/precondition";

/** 画面が見せた成立。 */
export type ShownNotice = {
  /** 操作の名前。 */
  readonly operation: string;
  /** 見せた操作の照合値。 */
  readonly ref: string;
  /** 成立の返事に付いていた証拠。無ければ、記録だけで確かめられる。 */
  readonly proof?: string;
};

/**
 * 画面が成立を見せたことを知らせる。
 *
 * @remarks
 * 届かなくても投げません。届かなければ、次に開いた画面が同じ案内をもう一度出します。
 *
 * @param notice - 見せた成立
 */
export async function reportShown(notice: ShownNotice): Promise<void> {
  try {
    await deliver("/api/submissions/shown", notice);
  } catch {
    // 利用者ができることは無い。
  }
}

/**
 * 画面を開いた人が、いまもログインしているかを確かめる。
 *
 * @param person - 画面を開いた人の照合値
 * @returns 同じ人なら true。別の人か、誰でもなければ false
 * @throws 確かめられなかったとき。分類は {@link holds} の契約に従う
 */
export function isStillSignedIn(person: string): Promise<boolean> {
  return holds("/api/submissions/who", { [SCREEN_VIEWER_HEADER]: person });
}

/** 送信の記録が画面の外とやり取りする口。 */
export const submissionRecordPorts = { reportShown, isStillSignedIn } as const;
