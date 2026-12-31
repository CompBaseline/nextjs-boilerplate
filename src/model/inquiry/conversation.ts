import { formatDate } from "../datetime";
import type { InquiryHistory, InquiryMessage } from "./inquiry";

/** 読み始めの位置を URL に載せるときの名前。 */
export const READING_START_KEY = "from";

/**
 * URL から、位置として読める値を取り出す。
 *
 * @param value - URL に載っていた値
 * @returns 1 以上の位置。読めなければ undefined
 */
export function parsePosition(
  value: string | readonly string[] | null | undefined,
): number | undefined {
  const position = typeof value === "string" && /^[1-9]\d*$/.test(value) ? Number(value) : 0;

  return Number.isSafeInteger(position) && position > 0 ? position : undefined;
}

/** 日付で区切った、その日のやり取り。 */
export type ConversationDay = {
  /** 区切りに出す日付。同じ日かどうかの判定にも使う。 */
  readonly day: string;
  readonly messages: readonly InquiryMessage[];
};

/** 新着として伝える分と、そうでない分に分けたやり取り。 */
export type AnnouncedConversation = {
  /** 画面を開いたときからある分と、読み足した以前の分。 */
  readonly settled: readonly ConversationDay[];
  /** 画面を開いた後に増えた分。 */
  readonly arrived: readonly ConversationDay[];
  /** {@link arrived} の最初の日が、{@link settled} の最後の日の続きか。続きなら、日付はもう出ている。 */
  readonly isSameDay: boolean;
};

/**
 * 正本のメッセージと、購読で届いたメッセージを 1 本の並びに畳む。
 *
 * @remarks
 * **同じ識別子は 1 件に畳みます。** 追記しかされないため、同じ識別子が別の内容を持つことは
 * なく、どちらを残しても結果は変わりません。
 *
 * 並べ直すのは位置の昇順です。届いた順は保証されないため、受け取った順のまま並べると、
 * 遅れて届いた発言が最後に付きます。
 *
 * @param base - 正本のメッセージ
 * @param appended - 購読で届いたメッセージ
 * @returns 位置の昇順に畳んだ並び
 */
export function mergeMessages(
  base: readonly InquiryMessage[],
  appended: readonly InquiryMessage[],
): readonly InquiryMessage[] {
  const byId = new Map<string, InquiryMessage>();

  for (const message of [...base, ...appended]) {
    byId.set(message.id, message);
  }

  return [...byId.values()].sort((left, right) => left.sequence - right.sequence);
}

/**
 * 正本に入ったぶんを、購読で受け取った控えから落とす。
 *
 * @remarks
 * 取り直した正本は、その時点の位置までを含みます。同じものを控えにも持ち続けると、次の
 * 取り直しまで畳み込みが効き続け、控えが際限なく伸びます。
 *
 * @param appended - 購読で受け取った控え
 * @param streamCursor - 正本を読んだ時点の購読の位置
 * @returns 正本にまだ入っていない分だけの控え
 */
export function pruneApplied(
  appended: readonly InquiryMessage[],
  streamCursor: number,
): readonly InquiryMessage[] {
  return appended.filter((message) => message.sequence > streamCursor);
}

/**
 * 取り直した正本に、前に読んだ分をつなぐ。
 *
 * @remarks
 * 取り直した正本は最新の分だけを含むため、そのまま置き換えると、画面に出ていた古い側が消えます。
 *
 * つなぐのは、間が空かないときだけです。空くかどうかは**正本として持っている範囲の終わり**で
 * 決めます。購読で届いた分は飛び飛びになり得るため、呼び出し側はここへ渡しません。
 *
 * @param held - いま持っている正本
 * @param next - 取り直した正本
 * @returns つないだ正本。取り直した方が古ければ、いま持っている正本
 */
export function continueHistory(held: InquiryHistory, next: InquiryHistory): InquiryHistory {
  if (held.inquiryId !== next.inquiryId) {
    return next;
  }

  if (next.streamCursor < held.streamCursor) {
    return held;
  }

  const first = next.messages.at(0)?.sequence;

  if (first === undefined || first > held.streamCursor + 1) {
    return next;
  }

  const kept = held.messages.filter(({ sequence }) => sequence < first);

  return {
    ...next,
    messages: [...kept, ...next.messages],
    isEarlierUnread: next.isEarlierUnread && (kept.length === 0 || held.isEarlierUnread),
  };
}

/**
 * 正本の先頭に、以前の分を足す。
 *
 * @remarks
 * 読んでいる間に正本が替わり、間が空いていれば足しません。重なっていれば、先頭より前の分だけを足します。
 *
 * @param held - いま持っている正本
 * @param earlier - 位置の昇順に並んだ以前の分
 * @returns 先頭を広げた正本。広がらなければ、いま持っている正本
 */
export function prependMessages(
  held: InquiryHistory,
  earlier: readonly InquiryMessage[],
): InquiryHistory {
  const first = held.messages.at(0)?.sequence;

  if (first === undefined) {
    return held;
  }

  const added = earlier.filter(({ sequence }) => sequence < first);

  if (added.at(-1)?.sequence !== first - 1) {
    return held;
  }

  return { ...held, messages: [...added, ...held.messages], isEarlierUnread: false };
}

/**
 * 並びを日付で区切る。
 *
 * @remarks
 * 区切りの判定は {@link formatDate} が返す整形済みの日付で行います。
 *
 * @param messages - 位置の昇順に並んだメッセージ
 * @returns 日付で区切った並び
 */
export function toConversationDays(
  messages: readonly InquiryMessage[],
): readonly ConversationDay[] {
  const days: ConversationDay[] = [];

  for (const message of messages) {
    const day = formatDate(message.createdAt);
    const current = days.at(-1);

    if (current?.day === day) {
      days[days.length - 1] = { day, messages: [...current.messages, message] };
    } else {
      days.push({ day, messages: [message] });
    }
  }

  return days;
}

/**
 * 日付の区切りを保って、当てはまるメッセージだけを残す。1 通も残らない日は落とす。
 *
 * @param days - 日付で区切った並び
 * @param isPicked - 残すか
 * @returns 残ったメッセージの並び
 */
function pickMessages(
  days: readonly ConversationDay[],
  isPicked: (message: InquiryMessage) => boolean,
): readonly ConversationDay[] {
  return days
    .map(({ day, messages }) => ({ day, messages: messages.filter(isPicked) }))
    .filter(({ messages }) => messages.length > 0);
}

/**
 * 日付で区切った並びを、新着として伝える位置で分ける。
 *
 * @param days - 日付で区切った並び
 * @param announcedFrom - 新着として伝える分の、最初の位置
 * @returns 位置より前の分と、その位置からの分
 */
export function splitAnnounced(
  days: readonly ConversationDay[],
  announcedFrom: number,
): AnnouncedConversation {
  const settled = pickMessages(days, ({ sequence }) => sequence < announcedFrom);
  const arrived = pickMessages(days, ({ sequence }) => sequence >= announcedFrom);

  return {
    settled,
    arrived,
    isSameDay: arrived.length > 0 && settled.at(-1)?.day === arrived[0]?.day,
  };
}
