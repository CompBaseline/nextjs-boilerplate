import { deliver } from "../http/deliver";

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

/** 送信の記録が画面の外とやり取りする口。 */
export const submissionRecordPorts = { reportShown } as const;
