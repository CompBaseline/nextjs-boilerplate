import * as z from "zod/mini";

import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import {
  type HeldContent,
  type HeldValue,
  heldContentSchema,
  heldValueSchema,
} from "@/model/held-submission/held-value";

import { postJson } from "./post-json";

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
