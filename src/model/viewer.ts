/** 画面を開いた人の値を載せる、要求のヘッダー。 */
export const SCREEN_VIEWER_HEADER = "x-screen-viewer";

/** 画面の中身を、どの立場の人のものとして描いたかを載せるヘッダー。答える側は、応じた立場を同じ名前で返す。 */
export const SCREEN_VIEWER_AS_HEADER = "x-screen-viewer-as";

/** 登録の画面が、どの試行のために描かれたかを載せるヘッダー。 */
export const SCREEN_VIEWER_ATTEMPT_HEADER = "x-screen-viewer-attempt";

/** 本人だという答えを、訊いたときから何ミリ秒の間だけ使えるかを載せるヘッダー。 */
export const SCREEN_VIEWER_VALID_FOR_HEADER = "x-screen-viewer-valid-for";

const VIEWED_AS = [
  "person",
  "admin",
  "guest", // sample:line
  "registration",
] as const;

/** 画面の中身を、どの立場の人のものとして描いたか。 */
export type ViewedAs = (typeof VIEWED_AS)[number];

/** 画面を開いた人がいまも同じかを、サーバーに訊く内容。 */
export type ViewerQuestion = {
  /** 画面を開いた人の値。 */
  readonly viewer: string;
  readonly viewedAs: ViewedAs;
  /** 登録の試行。登録の画面でなければ null。 */
  readonly attempt: string | null;
};

/**
 * 訊いた結果。
 *
 * @remarks
 * `lapsed` は、同じ人だが、その立場ではなくなったこと。`failed` は、答えが得られなかったか、まだ
 * 決まらないこと。
 */
export type ViewerAnswer = "same" | "signed-out" | "lapsed" | "changed" | "failed";

/** 訊いた結果と、それを使える間。 */
export type ViewerReply = {
  readonly answer: ViewerAnswer;
  /** 訊いたときから、この答えを使えるミリ秒数。無ければ、限りが無い。 */
  readonly validForMs?: number;
};

/** 区画の照会の行方を聞く側。`askId` は、訊いた順に大きくなる。 */
export type ViewerHearing = {
  readonly onAsked: (askId: number) => void;
  /** 本人のままだと確かめた。区画をまだ見せていないこともある。 */
  readonly onConfirmed: (askId: number) => void;
  /** 本人だと分からないまま終わった。 */
  readonly onDropped: (askId: number) => void;
};

/** 区画の照会を聞いている間に使う操作。 */
export type ViewerHearingHandle = {
  readonly ask: () => void;
  /** 誰がログインしているかを理由に断られたことを伝える。中身を見えなくしてから訊く。同じ中身で続けて断られたら、2 度目からは訊くだけにする。 */
  readonly refuse: () => void;
  /** ログインの印と時刻を読み直す。印が替わっていれば中身を見えなくして訊き直し、待つ期限を過ぎた照会は終える。 */
  readonly look: () => void;
  readonly stop: () => void;
};

/** 届いた物を画面へ渡す前に、中身が見えているかと、本人のままかを確かめる口。 */
export type ViewerGate = {
  readonly isShown: boolean;
  readonly hear: (hearing: ViewerHearing) => ViewerHearingHandle;
  /** 中身をサーバーで描くたびに替わる値。分からなければ無い。 */
  readonly renderId?: string;
};

/** 人ごとの中身を捨てた理由。`unconfirmed` は、待つ間に確かめられなかったこと。 */
export type DiscardReason = Exclude<ViewerAnswer, "same" | "failed"> | "unconfirmed";

/** 人ごとの中身の見え方。 */
export type PersonalView =
  | { readonly kind: "shown" }
  /** 本人と確かめ終え、見せてよい。画面にはまだ出していない。 */
  | { readonly kind: "ready" }
  /** 確かめる間、見えなくしている。中身は残っている。 */
  | { readonly kind: "hidden" }
  | { readonly kind: "discarded"; readonly reason: DiscardReason };

/** 見張っている、人ごとの中身の全部の様子。 */
export type PersonalViews = {
  /** 区画ごとの見え方。見えている区画は載せない。 */
  readonly views: ReadonlyMap<string, PersonalView>;
  /** いまの画面で中身を捨てた理由。答えがそろうまでは、増やさない。 */
  readonly reasons: ReadonlySet<DiscardReason>;
};

/** 人ごとの中身を、誰の、どの組のときのものとして描いたか。 */
export type PersonalDrawing = {
  readonly question: ViewerQuestion;
  readonly pair: string;
  /** サーバーで描くたびに替わる値。 */
  readonly renderId?: string;
  /** 別の区画の外へ描いた写しなら、元の区画。写しでなければ null。 */
  readonly origin: string | null;
  /** 見ている人を確かめ終えるまで、見せずに始めるか。 */
  readonly startsHidden?: boolean;
};

/** 人ごとの中身を、サーバーで誰の、どの組のときに用意したか。 */
export type PersonalStamp = ViewerQuestion & {
  /** 用意したときの、ログインの印の組。 */
  readonly pair: string;
  /** 用意するたびに替わる値。 */
  readonly renderId: string;
};

/** ログインとログアウトのたびに替わる乱数を載せる cookie の名前。ブラウザからも読める。 */
export const AUTH_TURN_COOKIE_NAME = "auth_turn";

/** `auth_turn` と同じ値を、`auth_turn` の期限が短くても残す cookie の名前。ブラウザからも読める。 */
export const AUTH_LAST_TURN_COOKIE_NAME = "auth_last_turn";

/** 要求に載っていた `auth_turn` と `auth_last_turn` の組を、入口から描く側へ渡すヘッダー。 */
export const VIEWER_PAIR_HEADER = "x-viewer-pair";

/**
 * `auth_turn` と `auth_last_turn` を、1 つの組にまとめる。
 *
 * @param read - cookie の名前から値を読む関数。無ければ空の文字列か undefined を返す
 * @returns 組。比べるためだけの値で、どちらも無いときも決まった値になる
 */
export function toViewerPair(read: (name: string) => string | undefined): string {
  return [AUTH_TURN_COOKIE_NAME, AUTH_LAST_TURN_COOKIE_NAME]
    .map((name) => read(name) ?? "")
    .join(".");
}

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
 * 届いた値から、画面の中身をどの立場の人のものとして描いたかを読む。
 *
 * @param value - ヘッダーの値。無ければ null
 * @returns 立場。届いていないか、知らない値なら null
 */
export function parseViewedAs(value: string | null): ViewedAs | null {
  return VIEWED_AS.find((known) => known === value) ?? null;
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
