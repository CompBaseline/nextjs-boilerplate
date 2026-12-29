import "server-only";

import { createAppError } from "@/errors/app-error";
import { ErrorKind, type ErrorKind as ErrorKindType } from "@/errors/error-kind";
import { createErrorMeta, withErrorMeta } from "@/errors/error-meta";
import type { ScreenViewer } from "@/model/viewer";

import { identifyPerson, type Requester, readRequester } from "./session";

/** ログインしていない人として送れる要求の、相手の見分け方。 */
export type GuestPass = {
  /** いまのブラウザの照合値。見分ける値をまだ持たなければ null。 */
  readonly reference: string | null;
};

/** 送れない理由。 */
type Refusal = "changed" | "unidentified" | "signed-out" | "unreadable";

const REFUSALS: Readonly<
  Record<Refusal, { readonly kind: ErrorKindType; readonly message?: string }>
> = {
  changed: { kind: ErrorKind.VIEWER_CHANGED },
  unidentified: {
    kind: ErrorKind.VIEWER_CHANGED,
    message: "ログインしている人を確かめられないため、送っていません。ログインし直してください。",
  },
  "signed-out": {
    kind: ErrorKind.UNAUTHENTICATED,
    message: "ログインしていません。ログインし直してください。",
  },
  unreadable: {
    kind: ErrorKind.VIEWER_CHANGED,
    message: "操作を受け付けられませんでした。画面を読み込み直してください。",
  },
};

/**
 * 画面を開いた人の要求として、いま送れないなら理由を返す。
 *
 * @param viewer - 画面を開いた人
 * @param requester - いまの人
 * @param guest - ログインしていない人としても送れる要求なら、その見分け方
 * @returns 送れない理由。送れるなら null
 */
function refusalFor(
  viewer: ScreenViewer,
  requester: Requester,
  guest: GuestPass | undefined,
): Refusal | null {
  if (viewer.kind === "unreadable") return "unreadable";
  if (viewer.kind === "unidentified" || requester.kind === "unidentified") return "unidentified";

  if (viewer.kind === "person") {
    if (requester.kind === "signed-out") return "signed-out";

    return requester.reference === viewer.reference ? null : "changed";
  }

  if (guest === undefined) return requester.kind === "signed-out" ? "signed-out" : "changed";
  if (requester.kind === "identified") return "changed";

  return guest.reference === viewer.reference ? null : "unreadable";
}

/**
 * 画面を開いた人といまの人を比べ、その人の資格情報を返す。
 *
 * @param viewer - 画面を開いた人
 * @param guest - ログインしていない人としても送れる要求なら、その見分け方
 * @returns 送る資格情報。ログインしていない人として送るなら null
 * @throws 画面を開いた人として送れないとき `AppError`
 */
export async function authorizeViewer(
  viewer: ScreenViewer,
  guest?: GuestPass,
): Promise<string | null> {
  const requester = await readRequester();
  const refusal = refusalFor(viewer, requester, guest);

  if (refusal !== null) {
    const { kind, message } = REFUSALS[refusal];

    throw withErrorMeta(
      createAppError(kind, { cause: new Error(`画面を開いた人として送れません: ${refusal}`) }),
      createErrorMeta({ message }),
    );
  }

  return requester.kind === "identified" ? requester.accessToken : null;
}

/**
 * 画面を開いた人がいまもログインしていることを確かめる。
 *
 * @remarks
 * 接続先へ送る前の判定や読み取りがある操作で、それより先に呼ぶ。
 *
 * @param viewer - 画面を開いた人
 * @throws 画面を開いた人として送れないとき `AppError`
 */
export async function assertViewer(viewer: ScreenViewer): Promise<void> {
  await authorizeViewer(viewer);
}

/**
 * 画面を開いた人を、画面に持たせる値にするために読む。
 *
 * @remarks
 * 画面の中身と同じ描画の中で読む。別の描画で読むと、値と中身が別の人のものになり得る。
 *
 * @returns 画面を開いた人
 */
export async function readViewer(): Promise<ScreenViewer> {
  const person = await identifyPerson();

  switch (person.kind) {
    case "identified":
      return { kind: "person", reference: person.reference };
    case "unidentified":
      return person;
    case "signed-out":
      return { kind: "guest", reference: null };
  }
}
