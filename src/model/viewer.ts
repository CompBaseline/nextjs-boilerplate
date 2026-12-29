/** 画面を開いた人の値を載せる、要求のヘッダー。 */
export const SCREEN_VIEWER_HEADER = "x-screen-viewer";

/** ログインとログアウトのたびに替わる乱数を載せる cookie の名前。ブラウザからも読める。 */
export const AUTH_TURN_COOKIE_NAME = "auth_turn";

/** `auth_turn` と同じ値を、`auth_turn` の期限が短くても残す cookie の名前。ブラウザからも読める。 */
export const AUTH_LAST_TURN_COOKIE_NAME = "auth_last_turn";

/** 画面を開いた人の値を載せる、フォームの項目名。 */
export const VIEWER_FIELD = "viewer";

/** 画面を開いた人。送信のときに、いまログインしている人と比べる。 */
export type ScreenViewer =
  | {
      readonly kind: "person";
      /** 人ごとに決まる照合値。 */
      readonly reference: string;
    }
  | {
      readonly kind: "guest";
      /** ログインしていない人を見分ける照合値。見分ける値をまだ持たなければ null。 */
      readonly reference: string | null;
    }
  /** ログインしていたが、誰かを言い切れなかった。 */
  | { readonly kind: "unidentified" }
  /** 値が届いていないか、読めない。 */
  | { readonly kind: "unreadable" };

const GUEST = "guest";
const GUEST_PREFIX = `${GUEST}.`;
const UNIDENTIFIED = "unidentified";
const REFERENCE_PATTERN = /^[\w-]{22}$/;

/**
 * 画面が持つ文字列にする。
 *
 * @param viewer - 画面を開いた人
 * @returns フォームの項目とヘッダーに載せる値
 */
export function toViewerValue(viewer: ScreenViewer): string {
  switch (viewer.kind) {
    case "person":
      return viewer.reference;
    case "guest":
      return viewer.reference === null ? GUEST : `${GUEST_PREFIX}${viewer.reference}`;
    case "unidentified":
      return UNIDENTIFIED;
    case "unreadable":
      return "";
  }
}

/**
 * 届いた値から、画面を開いた人を読む。
 *
 * @param value - フォームの項目かヘッダーの値
 * @returns 画面を開いた人。読めない値を、ログインしていない人としては扱わない
 */
export function parseViewer(value: unknown): ScreenViewer {
  if (typeof value !== "string") return { kind: "unreadable" };
  if (value === UNIDENTIFIED) return { kind: "unidentified" };
  if (value === GUEST) return { kind: "guest", reference: null };

  const isGuest = value.startsWith(GUEST_PREFIX);
  const reference = isGuest ? value.slice(GUEST_PREFIX.length) : value;
  if (!REFERENCE_PATTERN.test(reference)) return { kind: "unreadable" };

  return { kind: isGuest ? "guest" : "person", reference };
}

/**
 * 送信された内容から、画面を開いた人を読む。
 *
 * @param formData - 送信された内容
 * @returns 画面を開いた人
 */
export function readViewerField(formData: FormData): ScreenViewer {
  return parseViewer(formData.get(VIEWER_FIELD));
}
