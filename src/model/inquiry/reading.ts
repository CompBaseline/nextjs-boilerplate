import { continueHistory, prependMessages } from "./conversation";
import type { InquiryHistory, InquiryMessage } from "./inquiry";

/** 画面を開いてから読んだやり取り。 */
export type InquiryReading = {
  /** 最後に届いた正本。取り直しが届いたことは、これが替わったことで分かる。 */
  readonly given: InquiryHistory;
  /** 前に読んだ分をつないだ正本。 */
  readonly kept: InquiryHistory;
  /** 新着として伝える分の、最初の位置。 */
  readonly announcedFrom: number;
  /**
   * 開き直したときに、読み足した分もまた読めるように残す位置。まだ読み足していなければ null。
   * 読み足すと、いま持っている分の先頭になる。取り直しでは、その先頭のほうが古いときだけ動く。
   */
  readonly readFrom: number | null;
};

/**
 * 画面を開いたときの正本から、読み始める。
 *
 * @param history - サーバが取得した正本
 * @returns まだ何も読み足していない状態
 */
export function startReading(history: InquiryHistory): InquiryReading {
  return {
    given: history,
    kept: history,
    announcedFrom: history.streamCursor + 1,
    readFrom: null,
  };
}

/**
 * 取り直した正本を受け取る。
 *
 * @param reading - いまの状態
 * @param history - 取り直した正本
 * @returns 前に読んだ分をつないだ状態
 */
export function takeHistory(reading: InquiryReading, history: InquiryHistory): InquiryReading {
  const kept = continueHistory(reading.kept, history);

  return {
    ...reading,
    given: history,
    kept,
    readFrom: reading.readFrom && Math.min(reading.readFrom, firstPosition(kept.messages)),
  };
}

/**
 * 読み足した以前の分を受け取る。
 *
 * @remarks
 * 広げるのは先頭だけです。末尾の位置は購読の再開位置になるため、動かしません。
 *
 * @param reading - いまの状態
 * @param earlier - 位置の昇順に並んだ以前の分
 * @returns 先頭を広げた状態。広がらなければ、いまの状態
 */
export function takeEarlier(
  reading: InquiryReading,
  earlier: readonly InquiryMessage[],
): InquiryReading {
  const kept = prependMessages(reading.kept, earlier);

  if (kept === reading.kept) {
    return reading;
  }

  return {
    ...reading,
    kept,
    // 間が空いた取り直しの後では、開いた後に増えた分も、以前の分として届く。
    announcedFrom: Math.max(reading.announcedFrom, firstPosition(reading.kept.messages)),
    readFrom: firstPosition(kept.messages),
  };
}

/**
 * 並びの先頭の位置を読む。これより前が、まだ読んでいない分になる。
 *
 * @param messages - 位置の昇順に並んだメッセージ
 * @returns 先頭の位置。空なら、前に何も無い `1`
 */
export function firstPosition(messages: readonly InquiryMessage[]): number {
  return messages.at(0)?.sequence ?? 1;
}
