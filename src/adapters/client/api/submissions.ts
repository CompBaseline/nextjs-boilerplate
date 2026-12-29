import * as z from "zod/mini";

import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import {
  type HeldContent,
  type HeldValue,
  heldContentSchema,
  heldValueSchema,
} from "@/model/held-submission/held-value";
import { SCREEN_VIEWER_HEADER } from "@/model/viewer";

import { deliver } from "../http/deliver";
import { postJson } from "../http/post-json";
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

const sealedSchema = z.object({ key: z.string(), value: heldValueSchema });

const openedSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("opened"), key: z.string(), content: heldContentSchema }),
  z.object({ kind: z.literal("settled") }),
  z.object({ kind: z.literal("expired") }),
  z.object({ kind: z.literal("withheld") }),
]);

const sweptSchema = z.object({ removable: z.array(z.boolean()) });

/** 預ける送信を指す組。`person` は、画面を開いた人の照合値。 */
type HeldSubject = {
  readonly operation: string;
  readonly target: string | null;
  readonly person: string;
};

/** 封を頼む送信。`key` は送信のキー。 */
export type HeldSubmission = HeldSubject & {
  readonly key: string;
  readonly content: HeldContent;
};

/** 封の答え。`key` は、値を置く保存キー。 */
export type SealedHeld = z.infer<typeof sealedSchema>;

/** 開ける頼みへの答え。 */
export type OpenedHeld = z.infer<typeof openedSchema>;

/**
 * 送信に封をしてもらう。
 *
 * @param submission - 封をする送信
 * @param signal - 打ち切りの合図
 * @returns 預ける値と保存キー
 * @throws 封をできなかったとき。分類は {@link postJson} の契約に従う
 */
export function sealHeld(submission: HeldSubmission, signal: AbortSignal): Promise<SealedHeld> {
  return postJson("/api/submissions/held/seal", submission, sealedSchema, signal);
}

/**
 * 預けた送信を開けてもらう。
 *
 * @param held - 預けた値と、それを置いていた保存キー
 * @param signal - 打ち切りの合図
 * @returns 答え
 * @throws 答えを得られなかったとき。分類は {@link postJson} の契約に従う
 */
export function openHeld(
  held: HeldSubject & { readonly heldKey: string; readonly value: HeldValue },
  signal: AbortSignal,
): Promise<OpenedHeld> {
  return postJson("/api/submissions/held/open", held, openedSchema, signal);
}

/**
 * 預けた送信を、期限で消してよいかを尋ねる。
 *
 * @param times - 封をした時刻（ミリ秒）の並び。`MAX_SWEEP_TIMES` 個まで
 * @param signal - 打ち切りの合図
 * @returns 同じ順の、消してよいか
 * @throws 答えを得られなかったとき。分類は {@link postJson} の契約に従う
 */
export async function sweepHeld(
  times: readonly number[],
  signal: AbortSignal,
): Promise<readonly boolean[]> {
  const { removable } = await postJson(
    "/api/submissions/held/sweep",
    { times },
    sweptSchema,
    signal,
  );

  if (removable.length !== times.length) {
    throw createAppError(ErrorKind.INTERNAL, {
      cause: new Error("消してよいかの答えの数が、尋ねた数と違います"),
    });
  }

  return removable;
}

/** 送信の記録が画面の外とやり取りする口。 */
export const submissionRecordPorts = { reportShown, isStillSignedIn } as const;
