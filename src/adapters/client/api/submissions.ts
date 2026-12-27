import * as z from "zod/mini";

import { deliver, request } from "../http/request";

const whoSchema = z.object({ person: z.nullable(z.string()) });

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
 * いまログインしている人の照合値を読む。
 *
 * @returns 照合値。誰でもなければ null
 * @throws 読めなかったとき。分類は {@link request} の契約に従う
 */
export async function fetchSignedInPerson(): Promise<string | null> {
  return (await request("/api/submissions/who", whoSchema)).person;
}

/** 送信の記録が画面の外とやり取りする口。 */
export const submissionRecordPorts = { reportShown, fetchPerson: fetchSignedInPerson } as const;
