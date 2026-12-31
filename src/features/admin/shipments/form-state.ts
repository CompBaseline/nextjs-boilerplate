import { ErrorKind } from "@/errors/error-kind";
import type { ActionState } from "@/model/action-state";
import type { OpenSubmissionCarrier } from "@/model/open-submission";

/** 注文ごとの結果の件数。合計は、送ろうとした注文の数と一致する。 */
export type ShipmentCounts = {
  readonly shipped: number;
  /** 発送されなかったと分かっている。 */
  readonly refused: number;
  /** 発送されたか分からない。前の送信で分からなくなった分も含む。 */
  readonly unknown: number;
  /** 途中で止まったため、送っていない。 */
  readonly unsent: number;
};

/**
 * 発送を指示した結果。
 *
 * @remarks
 * **注文ごとの結果の件数を持ちます。** 契約の発送は購入 1 件ずつなので、
 * 組をまとめて送ると途中まで通ることがあります。1 つの成否に畳むと、通った分がそのまま見えなく
 * なります。
 */
export type ShipmentState = ActionState<ShipmentCounts> &
  OpenSubmissionCarrier & {
    /** 失敗した送信の、注文ごとの結果の件数。注文を扱う前に止まれば無い。 */
    readonly counts?: ShipmentCounts;
    /** 今回扱った注文。送る前に止まって打ち切った注文も含む。 */
    readonly handledCodes?: readonly string[];
  };

/** 発送の送信先。 */
export type ShipmentAction = (state: ShipmentState, formData: FormData) => Promise<ShipmentState>;

/**
 * 注文を結果ごとに数えた文を作る。
 *
 * @param counts - 結果ごとの件数
 * @returns 0 件の結果を除いた文
 */
export function shipmentBreakdown({ shipped, refused, unknown, unsent }: ShipmentCounts): string {
  return [
    shipped > 0 ? `${shipped} 件を発送しました。` : "",
    refused > 0 ? `${refused} 件はいまの状況では発送できませんでした。` : "",
    unknown > 0 ? `${unknown} 件は結果を確認できませんでした。` : "",
    unsent > 0 ? `${unsent} 件は送っていません。` : "",
  ].join("");
}

/**
 * 結果ごとの件数を、画面の文にする。
 *
 * @remarks
 * 0 件の結果は文に出しません。分からない注文があるときだけ、一覧で確かめるよう促します。
 *
 * @param counts - 結果ごとの件数
 * @returns 件数を伝える文
 */
export function shipmentSummary(counts: ShipmentCounts): string {
  return `${shipmentBreakdown(counts)}${counts.unknown > 0 ? "一覧で確かめてください。" : ""}`;
}

/**
 * 発送されたと言えない注文が残る結果から、件数を取り出す。
 *
 * @param state - 発送の結果
 * @returns 通らなかった・分からない・送っていない注文が 1 件以上あれば、結果ごとの件数。
 *   すべて通ったか、注文を扱う前に止まった結果なら null
 */
export function unshippedCounts(state: ShipmentState): ShipmentCounts | null {
  const counts = state.status === "success" ? state.value : state.counts;

  if (counts === undefined || counts.refused + counts.unknown + counts.unsent === 0) return null;

  return counts;
}

const SUGGESTS_RETRY: Readonly<Record<ErrorKind, boolean>> = {
  [ErrorKind.INVALID_ARGUMENT]: false,
  [ErrorKind.UNAUTHENTICATED]: false,
  [ErrorKind.PERMISSION_DENIED]: false,
  [ErrorKind.NOT_FOUND]: false,
  [ErrorKind.CONFLICT]: false,
  [ErrorKind.VIEWER_CHANGED]: false,
  [ErrorKind.VALIDATION]: false,
  [ErrorKind.UNSUPPORTED_MEDIA_TYPE]: false,
  [ErrorKind.PAYLOAD_TOO_LARGE]: false,
  [ErrorKind.URI_TOO_LONG]: true,
  [ErrorKind.TOO_MANY_REQUESTS]: true,
  [ErrorKind.CANCELED]: false,
  [ErrorKind.UNAVAILABLE]: true,
  [ErrorKind.UNIMPLEMENTED]: false,
  [ErrorKind.INTERNAL]: true,
};

/**
 * 失敗の文が、再試行を勧めるものか。
 *
 * @param kind - 失敗の分類
 * @returns その分類の既定の文が再試行を勧めていれば true
 */
export function suggestsRetry(kind: ErrorKind): boolean {
  return SUGGESTS_RETRY[kind];
}

/** 対象が送られてこなかったときの文言。 */
export const SHIPMENT_TARGET_LOST_MESSAGE = "対象の注文が判りません。画面を開き直してください。";

/**
 * 1 件も通らなかったときの文言。
 *
 * @remarks
 * カタログの既定文言は分類だけを伝えるもので、拒まれた理由が「読み込んでからの間に注文が進んだ」
 * ことであるのは、この画面でしか言えません。
 */
export const SHIPMENT_CONFLICT_MESSAGE =
  "いまの状況では発送できません。読み込んでからの間に注文が進んだか、すでに発送済みです。";

/**
 * 配達を確認した結果。
 *
 * @remarks
 * **件数を持ちません。** 配達の確認はまとめる軸を持たず、常に注文 1 件です。発送と同じ形にすると、
 * まとめて送れるかのように読めます。
 */
export type DeliveryState = ActionState<{ readonly purchaseCode: string }> &
  OpenSubmissionCarrier & {
    /** 今回扱った注文。送る前に止まったときも載る。 */
    readonly purchaseCode?: string;
  };

/** 配達の確認の送信先。 */
export type DeliveryAction = (state: DeliveryState, formData: FormData) => Promise<DeliveryState>;

/**
 * 配達の確認が通らなかったときの文言。
 *
 * @remarks
 * 理由の言い方が発送と違います。ここで競合が起きるのは、読み込んでからの間に別の担当者が同じ
 * 注文を確認したときです。
 */
export const DELIVERY_CONFLICT_MESSAGE =
  "いまの状況では配達済みにできません。読み込んでからの間に、すでに確認されたようです。";
