import { describe, expect, it } from "vitest";

import {
  INQUIRY_AUTHOR_KIND,
  type InquiryHistory,
  type InquiryMessage,
  toInquiryId,
} from "./inquiry";
import {
  firstPosition,
  type InquiryReading,
  startReading,
  takeEarlier,
  takeHistory,
} from "./reading";

function messagesOf(from: number, to: number): readonly InquiryMessage[] {
  return Array.from({ length: to - from + 1 }, (_, index) => ({
    id: `m${from + index}`,
    authorKind: INQUIRY_AUTHOR_KIND.user,
    body: `本文 ${from + index}`,
    sequence: from + index,
    createdAt: new Date("2026-09-01T01:00:00.000Z"),
  }));
}

function historyOf(from: number, to: number): InquiryHistory {
  return {
    inquiryId: toInquiryId("inquiry-1"),
    messages: messagesOf(from, to),
    startedAt: new Date("2026-08-01T00:00:00.000Z"),
    streamCursor: to,
    isEarlierUnread: false,
  };
}

/** 読んだ範囲の両端と件数。 */
function rangeOf({ kept: { messages } }: InquiryReading) {
  return [messages.at(0)?.sequence, messages.at(-1)?.sequence, messages.length];
}

describe("startReading", () => {
  it("開いたときの正本を持ち、その後の位置からを新しく増えた分とする", () => {
    const history = historyOf(101, 150);

    expect(startReading(history)).toEqual({
      given: history,
      kept: history,
      announcedFrom: 151,
      readFrom: null,
    });
  });
});

describe("takeHistory", () => {
  it("読み足した分を残して取り直した正本をつなぎ、増えた分の始まりは開いたときのままにする", () => {
    const next = historyOf(103, 152);
    const reading = takeHistory(
      takeEarlier(startReading(historyOf(101, 150)), messagesOf(51, 100)),
      next,
    );

    expect(reading.given).toBe(next);
    expect(rangeOf(reading)).toEqual([51, 152, 102]);
    expect(reading.announcedFrom).toBe(151);
    expect(reading.readFrom).toBe(51);
  });

  it.each([
    { how: "読み足しが先", isRetakenFirst: false, readFrom: 1 },
    { how: "取り直しが先", isRetakenFirst: true, readFrom: null },
  ])("$howでも、同じ範囲を持ち、取り直しより狭い位置を残さない", ({ isRetakenFirst, readFrom }) => {
    const started = startReading(historyOf(101, 150));
    const whole = historyOf(1, 150);
    const earlier = messagesOf(51, 100);

    const reading = isRetakenFirst
      ? takeEarlier(takeHistory(started, whole), earlier)
      : takeHistory(takeEarlier(started, earlier), whole);

    expect(reading.kept.messages).toEqual(whole.messages);
    expect(reading.announcedFrom).toBe(151);
    expect(reading.readFrom).toBe(readFrom);
  });
});

describe("takeEarlier", () => {
  it("間が空いた取り直しで前の分を手放しても、開き直す位置は次に読み足すまで残す", () => {
    const read = takeEarlier(startReading(historyOf(101, 150)), messagesOf(51, 100));
    const apart = takeHistory(read, historyOf(211, 260));
    expect(rangeOf(apart)).toEqual([211, 260, 50]);
    expect(apart.readFrom).toBe(51);

    expect(takeEarlier(apart, messagesOf(161, 210)).readFrom).toBe(161);
  });

  it("先頭だけを広げ、読めた位置を持ち、購読の位置と届いた正本は動かさない", () => {
    const started = startReading(historyOf(101, 150));
    const reading = takeEarlier(started, messagesOf(51, 100));

    expect(rangeOf(reading)).toEqual([51, 150, 100]);
    expect(reading.readFrom).toBe(51);
    expect(reading.kept.streamCursor).toBe(150);
    expect(reading.given).toBe(started.given);
    expect(reading.announcedFrom).toBe(151);
  });

  it("間が空いた取り直しの後に足した分は、開いた後に増えた分でも、新着として伝えない", () => {
    const apart = takeHistory(startReading(historyOf(101, 150)), historyOf(211, 260));

    expect(takeEarlier(apart, messagesOf(161, 210)).announcedFrom).toBe(211);
  });

  it.each([
    { how: "空の", earlier: [] },
    { how: "先頭と隣り合わない", earlier: messagesOf(41, 90) },
  ])("$how以前の分では、何も変えない", ({ earlier }) => {
    const started = startReading(historyOf(101, 150));

    expect(takeEarlier(started, earlier)).toBe(started);
  });
});

describe("firstPosition", () => {
  it("先頭の位置を返す", () => {
    expect(firstPosition(messagesOf(51, 100))).toBe(51);
  });

  it("空なら、前に何も無い位置を返す", () => {
    expect(firstPosition([])).toBe(1);
  });
});
