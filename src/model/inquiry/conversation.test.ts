import { describe, expect, it } from "vitest";

import {
  continueHistory,
  mergeMessages,
  parsePosition,
  prependMessages,
  pruneApplied,
  splitAnnounced,
  toConversationDays,
} from "./conversation";
import {
  INQUIRY_AUTHOR_KIND,
  type InquiryHistory,
  type InquiryMessage,
  toInquiryId,
} from "./inquiry";

function messageAt(sequence: number, createdAt: string, id = `m${sequence}`): InquiryMessage {
  return {
    id,
    authorKind: INQUIRY_AUTHOR_KIND.user,
    body: `本文 ${sequence}`,
    sequence,
    createdAt: new Date(createdAt),
  };
}

/** `from` から `to` までを読んだ正本。 */
function historyOf(from: number, to: number, id = "inquiry-1"): InquiryHistory {
  return {
    inquiryId: toInquiryId(id),
    messages: Array.from({ length: to - from + 1 }, (_, index) =>
      messageAt(from + index, "2026-09-01T01:00:00.000Z"),
    ),
    startedAt: new Date("2026-08-01T00:00:00.000Z"),
    streamCursor: to,
    isEarlierUnread: false,
  };
}

/** 正本が持つ範囲の両端と件数。 */
function rangeOf({ messages }: InquiryHistory) {
  return [messages.at(0)?.sequence, messages.at(-1)?.sequence, messages.length];
}

describe("continueHistory", () => {
  it.each([
    { how: "重なる", next: historyOf(103, 152), range: [101, 152, 52] },
    { how: "隣り合う", next: historyOf(151, 200), range: [101, 200, 100] },
    { how: "位置が変わらない", next: historyOf(101, 150), range: [101, 150, 50] },
  ])("取り直した正本が$howなら、前に読んだ分を残す", ({ next, range }) => {
    const continued = continueHistory(historyOf(101, 150), next);

    expect(rangeOf(continued)).toEqual(range);
    expect(continued.streamCursor).toBe(next.streamCursor);
  });

  it.each([
    {
      how: "読めていた分が残れば、読めたままに",
      held: false,
      heldFrom: 51,
      next: true,
      unread: false,
    },
    {
      how: "前から読めていなければ、読めないままに",
      held: true,
      heldFrom: 101,
      next: true,
      unread: true,
    },
    {
      how: "残る分が無ければ、読めなかったことに",
      held: false,
      heldFrom: 103,
      next: true,
      unread: true,
    },
    {
      how: "取り直しで読めたら、読めたことに",
      held: true,
      heldFrom: 103,
      next: false,
      unread: false,
    },
  ])("以前の分は、$howする", ({ held, heldFrom, next, unread }) => {
    const continued = continueHistory(
      { ...historyOf(heldFrom, 150), isEarlierUnread: held },
      { ...historyOf(103, 152), isEarlierUnread: next },
    );

    expect(continued.isEarlierUnread).toBe(unread);
  });

  it("間が空いたら、取り直した正本だけにする", () => {
    const next = historyOf(152, 201);

    expect(continueHistory(historyOf(101, 150), next)).toBe(next);
  });

  it("取り直した正本の方が古ければ、いまの正本を保つ", () => {
    const held = historyOf(101, 150);

    expect(continueHistory(held, historyOf(100, 149))).toBe(held);
  });

  it("別の問い合わせの正本には、前の分をつながない", () => {
    const next = historyOf(1, 3, "inquiry-2");

    expect(continueHistory(historyOf(1, 4), next)).toBe(next);
  });

  it("取り直した正本が空なら、そのまま使う", () => {
    const next = { ...historyOf(1, 0), startedAt: null };

    expect(continueHistory(historyOf(1, 0), next)).toBe(next);
  });
});

describe("prependMessages", () => {
  it("先頭に隣り合う以前の分を足して読めたことにし、購読の位置は動かさない", () => {
    const widened = prependMessages(
      { ...historyOf(51, 100), isEarlierUnread: true },
      historyOf(1, 50).messages,
    );

    expect(rangeOf(widened)).toEqual([1, 100, 100]);
    expect(widened.streamCursor).toBe(100);
    expect(widened.isEarlierUnread).toBe(false);
  });

  it("重なる以前の分は、先頭より前だけを足す", () => {
    const widened = prependMessages(historyOf(51, 121), historyOf(21, 70).messages);

    expect(widened.messages.map(({ sequence }) => sequence)).toEqual(
      Array.from({ length: 101 }, (_, index) => 21 + index),
    );
  });

  it.each([
    { how: "間が空く", held: historyOf(51, 100), earlier: historyOf(1, 49).messages },
    { how: "先頭より前を持たない", held: historyOf(51, 100), earlier: historyOf(51, 60).messages },
    { how: "空の", held: historyOf(51, 100), earlier: [] },
    { how: "持っている分が無いときの", held: historyOf(1, 0), earlier: historyOf(1, 5).messages },
  ])("$how以前の分は足さない", ({ held, earlier }) => {
    expect(prependMessages(held, earlier)).toBe(held);
  });
});

describe("parsePosition", () => {
  it("1 以上の整数を、位置として読む", () => {
    expect(parsePosition("51")).toBe(51);
  });

  it.each([
    undefined,
    null,
    "",
    "0",
    "-1",
    "1.5",
    "051",
    "abc",
    "99999999999999999999",
    ["1", "2"],
  ])("%j は読まない", (value) => {
    expect(parsePosition(value)).toBeUndefined();
  });
});

describe("mergeMessages", () => {
  it("正本と受信分を、位置の昇順で 1 本に畳む", () => {
    const merged = mergeMessages(
      [messageAt(1, "2026-09-01T01:00:00.000Z")],
      [messageAt(3, "2026-09-01T03:00:00.000Z"), messageAt(2, "2026-09-01T02:00:00.000Z")],
    );

    expect(merged.map((message) => message.sequence)).toEqual([1, 2, 3]);
  });

  it("同じ識別子を 1 件に畳む", () => {
    const merged = mergeMessages(
      [messageAt(1, "2026-09-01T01:00:00.000Z")],
      [messageAt(1, "2026-09-01T01:00:00.000Z")],
    );

    expect(merged).toHaveLength(1);
  });

  it("どちらも空なら空を返す", () => {
    expect(mergeMessages([], [])).toEqual([]);
  });
});

describe("pruneApplied", () => {
  it("正本に入った位置までを落とす", () => {
    const appended = [
      messageAt(2, "2026-09-01T02:00:00.000Z"),
      messageAt(3, "2026-09-01T03:00:00.000Z"),
    ];

    expect(pruneApplied(appended, 2).map((message) => message.sequence)).toEqual([3]);
  });

  it("正本がまだ追いついていなければ、何も落とさない", () => {
    const appended = [messageAt(5, "2026-09-01T05:00:00.000Z")];

    expect(pruneApplied(appended, 4)).toEqual(appended);
  });
});

describe("toConversationDays", () => {
  it("日付が変わる位置で区切る", () => {
    const days = toConversationDays([
      messageAt(1, "2026-09-01T01:00:00.000Z"),
      messageAt(2, "2026-09-01T02:00:00.000Z"),
      messageAt(3, "2026-09-02T02:00:00.000Z"),
    ]);

    expect(days.map((day) => day.messages.length)).toEqual([2, 1]);
  });

  it("表示するタイムゾーンで丸めた日付を、区切りの文言にする", () => {
    // UTC では 8/31 だが、表示するタイムゾーンでは 9/1 に当たる時刻。
    const days = toConversationDays([messageAt(1, "2026-08-31T15:30:00.000Z")]);

    expect(days).toHaveLength(1);
    expect(days[0]?.day).toBe("2026/09/01");
  });

  it("空の並びからは、区切りを作らない", () => {
    expect(toConversationDays([])).toEqual([]);
  });
});

describe("splitAnnounced", () => {
  const days = toConversationDays([
    messageAt(1, "2026-09-01T01:00:00.000Z"),
    messageAt(2, "2026-09-01T02:00:00.000Z"),
    messageAt(3, "2026-09-02T02:00:00.000Z"),
  ]);

  it.each([
    { title: "すべて前からある分", from: 4, settled: [[1, 2], [3]], arrived: [], isSameDay: false },
    {
      title: "日の変わり目で分かれる",
      from: 3,
      settled: [[1, 2]],
      arrived: [[3]],
      isSameDay: false,
    },
    {
      title: "同じ日の途中で分かれる",
      from: 2,
      settled: [[1]],
      arrived: [[2], [3]],
      isSameDay: true,
    },
    { title: "すべて新着", from: 1, settled: [], arrived: [[1, 2], [3]], isSameDay: false },
  ])("$title", ({ from, settled, arrived, isSameDay }) => {
    const split = splitAnnounced(days, from);
    const positions = (part: typeof split.settled) =>
      part.map(({ messages }) => messages.map(({ sequence }) => sequence));

    expect(positions(split.settled)).toEqual(settled);
    expect(positions(split.arrived)).toEqual(arrived);
    expect(split.isSameDay).toBe(isSameDay);
  });
});
