import { beforeEach, describe, expect, it, vi } from "vitest";

import { PARSED_ENVIRONMENT } from "@/config/environment.fixture";
import { createAppError, findAppError } from "@/errors/app-error";
import { ErrorKind, type ErrorKind as ErrorKindType } from "@/errors/error-kind";

import {
  serveJson,
  serveJsonBy,
  serveNoResponseOnce,
  serveStatus,
  serveWrite,
} from "../../../../vitest.setup.msw";

const { getAccessToken, getEnvironment } = vi.hoisted(() => ({
  getAccessToken: vi.fn(async (): Promise<string | null> => null),
  getEnvironment: vi.fn(() => PARSED_ENVIRONMENT),
}));

vi.mock("@/config/environment", () => ({ getEnvironment }));
vi.mock("../auth/session", async () => {
  const { signedInAs } = await import("../auth/session.fixture");

  return signedInAs(getAccessToken);
});

import { toInquiryId } from "@/model/inquiry/inquiry";
import { SCREEN_PERSON } from "@/model/viewer.fixture";
import { ignoreAttempts } from "../http/submission-tally.fixture";
import {
  getEarlierMessages,
  getInquiryHistory,
  getMyEarlierMessages,
  getMyInquiryHistory,
  listInquiries,
  postInquiryReply,
  postMyInquiryMessage,
} from "./inquiries";

const TOKEN = "test-access-token";

const INQUIRY_ID = toInquiryId("0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a60");

const MY_MESSAGES_URL = `${PARSED_ENVIRONMENT.APP_API_BASE_URL}/v1/inquiries/me/messages`;

const INQUIRIES_URL = `${PARSED_ENVIRONMENT.APP_API_BASE_URL}/v1/inquiries`;

const DETAIL_MESSAGES_URL = `${INQUIRIES_URL}/:inquiryId/messages`;

const wireMessage = {
  id: "0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a01",
  inquiryId: INQUIRY_ID,
  authorKind: "user",
  body: "注文した商品がまだ届きません。",
  sequence: 3,
  createdAt: "2026-09-01T12:34:56.789Z",
};

const wireHistory = {
  inquiryId: INQUIRY_ID,
  messages: [wireMessage],
  nextAfterSequence: null,
  streamCursor: 3,
};

/** `sequence` 番目の 1 通の時刻。 */
function sentAt(sequence: number): Date {
  return new Date(Date.UTC(2026, 8, 1, 0, sequence));
}

/** 位置と件数に従って返す履歴。`totals` は要求ごとの総数で、最後の値を使い続ける。 */
function serveConversation(
  url: string,
  { totals, pageLimit = 200 }: { readonly totals: readonly number[]; readonly pageLimit?: number },
): readonly string[] {
  const searches: string[] = [];

  serveJsonBy(url, (request) => {
    const { search, searchParams } = new URL(request.url);
    const total = totals[Math.min(searches.length, totals.length - 1)] ?? 0;
    const after = Number(searchParams.get("afterSequence") ?? 0);
    const last = Math.min(total, after + Math.min(Number(searchParams.get("first")), pageLimit));
    searches.push(search);

    return {
      inquiryId: INQUIRY_ID,
      messages: Array.from({ length: last - after }, (_, index) => {
        const sequence = after + index + 1;

        return {
          ...wireMessage,
          id: `0198a1b2-c3d4-7e5f-8a9b-${String(sequence).padStart(12, "0")}`,
          sequence,
          createdAt: sentAt(sequence).toISOString(),
        };
      }),
      nextAfterSequence: last < total ? last : null,
      streamCursor: total,
    };
  });

  return searches;
}

/** 最新の分までは読ませ、その後の取得を `kind` で失敗させる。 */
function failAfterLatest(searches: readonly string[], kind: ErrorKindType): void {
  getAccessToken.mockImplementation(async () => {
    if (searches.length >= 2) {
      throw createAppError(kind);
    }

    return TOKEN;
  });
}

/** 前のケースの失敗を数えていない client で送るよう、module を読み直す。 */
async function loadWithFreshClient() {
  vi.resetAllMocks();
  vi.resetModules();
  getAccessToken.mockResolvedValue(TOKEN);

  return import("./inquiries");
}

beforeEach(() => {
  vi.clearAllMocks();
  getAccessToken.mockResolvedValue(TOKEN);
});

describe("getMyInquiryHistory", () => {
  // ----- 正常系 -----
  it("契約の応答を表示用の履歴へ写す", async () => {
    serveJson(MY_MESSAGES_URL, wireHistory);

    await expect(getMyInquiryHistory()).resolves.toEqual({
      inquiryId: INQUIRY_ID,
      messages: [
        {
          id: wireMessage.id,
          authorKind: "user",
          body: wireMessage.body,
          sequence: 3,
          createdAt: new Date(wireMessage.createdAt),
        },
      ],
      startedAt: new Date(wireMessage.createdAt),
      streamCursor: 3,
      isEarlierUnread: false,
    });
  });

  it("購読の開始位置をそのまま渡す", async () => {
    serveJson(MY_MESSAGES_URL, { ...wireHistory, streamCursor: 12 });

    await expect(getMyInquiryHistory()).resolves.toMatchObject({ streamCursor: 12 });
  });

  it("契約が項目ごと省いた応答も、同じ形へ写す", async () => {
    serveJson(MY_MESSAGES_URL, { messages: [], streamCursor: 0 });

    await expect(getMyInquiryHistory()).resolves.toEqual({
      inquiryId: null,
      messages: [],
      startedAt: null,
      streamCursor: 0,
      isEarlierUnread: false,
    });
  });

  it("まだ問い合わせを持たない主体には、空の履歴を返す", async () => {
    serveJson(MY_MESSAGES_URL, {
      inquiryId: null,
      messages: [],
      nextAfterSequence: null,
      streamCursor: 0,
      isEarlierUnread: false,
    });

    await expect(getMyInquiryHistory()).resolves.toEqual({
      inquiryId: null,
      messages: [],
      startedAt: null,
      streamCursor: 0,
      isEarlierUnread: false,
    });
  });

  it.each([
    { total: 49, from: 1, queries: ["?first=50"] },
    { total: 50, from: 1, queries: ["?first=50"] },
    { total: 51, from: 2, queries: ["?first=50", "?first=50&afterSequence=1"] },
    { total: 201, from: 152, queries: ["?first=50", "?first=50&afterSequence=151"] },
  ])("$total 通のうち、最新の 50 通までを読む", async ({ total, from, queries }) => {
    const searches = serveConversation(MY_MESSAGES_URL, { totals: [total] });

    const history = await getMyInquiryHistory();

    expect(history.messages.map(({ sequence }) => sequence)).toEqual(
      Array.from({ length: total - from + 1 }, (_, index) => from + index),
    );
    expect(history.startedAt).toEqual(sentAt(1));
    expect(searches).toEqual(queries);
  });

  it("読んでいる間に増えた分は含めず、読み始めの位置から購読させる", async () => {
    serveConversation(MY_MESSAGES_URL, { totals: [60, 63] });

    const history = await getMyInquiryHistory();

    expect(history.messages.at(-1)?.sequence).toBe(60);
    expect(history.streamCursor).toBe(60);
  });

  it("頼んだ件数より少なく返っても、終わりの位置まで読む", async () => {
    const searches = serveConversation(MY_MESSAGES_URL, { totals: [120], pageLimit: 30 });

    const history = await getMyInquiryHistory();

    expect(history.messages.map(({ sequence }) => sequence)).toEqual(
      Array.from({ length: 50 }, (_, index) => 71 + index),
    );
    expect(searches).toEqual([
      "?first=50",
      "?first=50&afterSequence=70",
      "?first=20&afterSequence=100",
    ]);
  });

  it("読み始めの位置があれば、そこから最新までを読む", async () => {
    const searches = serveConversation(MY_MESSAGES_URL, { totals: [320] });

    const history = await getMyInquiryHistory(11);

    expect(history.messages.map(({ sequence }) => sequence)).toEqual(
      Array.from({ length: 310 }, (_, index) => 11 + index),
    );
    expect(history.isEarlierUnread).toBe(false);
    expect(searches).toEqual([
      "?first=50",
      "?first=50&afterSequence=270",
      "?first=200&afterSequence=10",
      "?first=60&afterSequence=210",
    ]);
  });

  it.each([71, 120, 999])(
    "読み始めの位置が最新の分に入る %i なら、最新の分だけを読む",
    async (from) => {
      const searches = serveConversation(MY_MESSAGES_URL, { totals: [120] });

      const history = await getMyInquiryHistory(from);

      expect(history.messages.at(0)?.sequence).toBe(71);
      expect(searches).toHaveLength(2);
    },
  );

  // ----- 異常系 -----
  it("以前の分だけを読めなければ、最新の分を返して、読めなかったと知らせる", async () => {
    const searches = serveConversation(MY_MESSAGES_URL, { totals: [120] });
    failAfterLatest(searches, ErrorKind.UNAVAILABLE);

    const history = await getMyInquiryHistory(1);

    expect(history.messages.at(0)?.sequence).toBe(71);
    expect(history.messages).toHaveLength(50);
    expect(history.isEarlierUnread).toBe(true);
  });

  it.each([ErrorKind.UNAUTHENTICATED, ErrorKind.PERMISSION_DENIED, ErrorKind.NOT_FOUND])(
    "以前の分の取得を %s で断られたら、最新の分も返さない",
    async (kind) => {
      const searches = serveConversation(MY_MESSAGES_URL, { totals: [120] });
      failAfterLatest(searches, kind);

      await expect(
        getMyInquiryHistory(1).catch((error) => findAppError(error)?.kind),
      ).resolves.toBe(kind);
    },
  );

  it.each([
    { how: "空で返る", messages: [] },
    { how: "同じ所を返す", messages: [wireMessage] },
  ])("続きが$howなら、読み続けずに失敗とする", async ({ messages }) => {
    const requests = serveJson(MY_MESSAGES_URL, {
      ...wireHistory,
      messages,
      nextAfterSequence: 3,
      streamCursor: 60,
      isEarlierUnread: false,
    });

    await expect(getMyInquiryHistory().catch((error) => findAppError(error)?.kind)).resolves.toBe(
      ErrorKind.INTERNAL,
    );
    expect(requests).toHaveLength(2);
  });

  it("session が切れた取得を unauthenticated として返す", async () => {
    serveStatus("get", MY_MESSAGES_URL, 401);

    await expect(getMyInquiryHistory().catch((error) => findAppError(error)?.kind)).resolves.toBe(
      ErrorKind.UNAUTHENTICATED,
    );
  });
});

describe("getMyEarlierMessages", () => {
  it.each([
    { before: 71, from: 21, queries: ["?first=50&afterSequence=20"] },
    { before: 21, from: 1, queries: ["?first=20&afterSequence=0"] },
  ])("$before 通目より前の 50 通までを読む", async ({ before, from, queries }) => {
    const searches = serveConversation(MY_MESSAGES_URL, { totals: [120] });

    const messages = await getMyEarlierMessages(before);

    expect(messages.map(({ sequence }) => sequence)).toEqual(
      Array.from({ length: before - from }, (_, index) => from + index),
    );
    expect(searches).toEqual(queries);
  });
});

describe("getEarlierMessages", () => {
  it("指定した問い合わせの、以前の分を読む", async () => {
    serveConversation(DETAIL_MESSAGES_URL, { totals: [120] });

    const messages = await getEarlierMessages(INQUIRY_ID, 71);

    expect(messages.at(0)?.sequence).toBe(21);
    expect(messages.at(-1)?.sequence).toBe(70);
  });

  it("存在しない問い合わせを not-found として返す", async () => {
    serveStatus("get", DETAIL_MESSAGES_URL, 404);

    await expect(
      getEarlierMessages(INQUIRY_ID, 71).catch((error) => findAppError(error)?.kind),
    ).resolves.toBe(ErrorKind.NOT_FOUND);
  });
});

describe("postMyInquiryMessage", () => {
  // ----- 正常系 -----
  it("追加された 1 通を返す", async () => {
    serveWrite("post", MY_MESSAGES_URL, { message: wireMessage });

    await expect(
      postMyInquiryMessage(SCREEN_PERSON, "本文", "key-1", ignoreAttempts),
    ).resolves.toMatchObject({
      id: wireMessage.id,
      sequence: 3,
    });
  });

  it("対象の書き込みの行方だけを知らせる", async () => {
    const onAttempt = vi.fn();
    serveWrite("post", MY_MESSAGES_URL, { message: wireMessage });

    await postMyInquiryMessage(SCREEN_PERSON, "本文", "key-1", onAttempt);

    expect(onAttempt.mock.calls).toEqual([["sent"], ["completed"]]);
  });

  it("本文だけを送る", async () => {
    const requests = serveWrite("post", MY_MESSAGES_URL, { message: wireMessage });

    await postMyInquiryMessage(SCREEN_PERSON, "本文", "key-1", ignoreAttempts);

    await expect(requests[0]?.json()).resolves.toEqual({ body: "本文" });
  });

  it("冪等キーをヘッダへ載せる", async () => {
    const requests = serveWrite("post", MY_MESSAGES_URL, { message: wireMessage });

    await postMyInquiryMessage(SCREEN_PERSON, "本文", "key-1", ignoreAttempts);

    expect(requests[0]?.headers.get("Idempotency-Key")).toBe("key-1");
  });

  // ----- 異常系 -----
  it("契約を通らなかった送信を validation として返す", async () => {
    serveStatus("post", MY_MESSAGES_URL, 422);

    await expect(
      postMyInquiryMessage(SCREEN_PERSON, "本文", "key-1", ignoreAttempts).catch(
        (error) => findAppError(error)?.kind,
      ),
    ).resolves.toBe(ErrorKind.VALIDATION);
  });

  it("応答の無い試行のあと、同じ冪等キーで自動で再送する", async () => {
    const fresh = await loadWithFreshClient();
    const answered = serveWrite("post", MY_MESSAGES_URL, { message: wireMessage });
    const lost = serveNoResponseOnce("post", MY_MESSAGES_URL);

    await fresh.postMyInquiryMessage(SCREEN_PERSON, "本文", "key-1", ignoreAttempts);

    expect(lost).toHaveLength(1);
    expect(answered).toHaveLength(1);
    expect(lost[0]?.headers.get("Idempotency-Key")).toBe("key-1");
    expect(answered[0]?.headers.get("Idempotency-Key")).toBe("key-1");
  });
});

describe("listInquiries", () => {
  // ----- 正常系 -----
  it("契約の応答を表示用の一覧へ写す", async () => {
    serveJson(INQUIRIES_URL, {
      items: [
        {
          id: INQUIRY_ID,
          userId: "550e8400-e29b-41d4-a716-446655440000",
          createdAt: "2026-09-01T10:00:00.000Z",
          updatedAt: "2026-09-01T12:34:56.789Z",
        },
      ],
      nextCursor: "cursor-2",
    });

    await expect(listInquiries()).resolves.toEqual({
      items: [
        {
          id: INQUIRY_ID,
          userId: "550e8400-e29b-41d4-a716-446655440000",
          createdAt: new Date("2026-09-01T10:00:00.000Z"),
          updatedAt: new Date("2026-09-01T12:34:56.789Z"),
        },
      ],
      nextCursor: "cursor-2",
    });
  });

  it.each([
    ["null の", null],
    ["項目ごと無い", undefined],
  ])("続きの起点が%sページを、null で返す", async (_label, nextCursor) => {
    serveJson(INQUIRIES_URL, { items: [], nextCursor });

    await expect(listInquiries()).resolves.toMatchObject({ nextCursor: null });
  });

  it("続きを読むときは、起点を載せる", async () => {
    const requests = serveJson(INQUIRIES_URL, { items: [], nextCursor: null });

    await listInquiries("cursor-2");

    expect(new URL(requests[0]?.url ?? "").searchParams.get("after")).toBe("cursor-2");
  });

  // ----- 異常系 -----
  it("役割が足りない取得を permission-denied として返す", async () => {
    serveStatus("get", INQUIRIES_URL, 403);

    await expect(listInquiries().catch((error) => findAppError(error)?.kind)).resolves.toBe(
      ErrorKind.PERMISSION_DENIED,
    );
  });
});

describe("getInquiryHistory", () => {
  // ----- 正常系 -----
  it("指定した問い合わせの履歴を取る", async () => {
    const requests = serveJson(DETAIL_MESSAGES_URL, wireHistory);

    await expect(getInquiryHistory(INQUIRY_ID)).resolves.toMatchObject({ streamCursor: 3 });
    expect(requests[0]?.url).toContain(`/v1/inquiries/${INQUIRY_ID}/messages`);
  });

  it("50 通を超えていれば、最新の 50 通を読む", async () => {
    serveConversation(DETAIL_MESSAGES_URL, { totals: [51] });

    const history = await getInquiryHistory(INQUIRY_ID);

    expect(history.messages.at(0)?.sequence).toBe(2);
    expect(history.messages).toHaveLength(50);
    expect(history.startedAt).toEqual(sentAt(1));
  });

  it("読み始めの位置があれば、そこから最新までを読む", async () => {
    serveConversation(DETAIL_MESSAGES_URL, { totals: [120] });

    const history = await getInquiryHistory(INQUIRY_ID, 21);

    expect(history.messages.at(0)?.sequence).toBe(21);
    expect(history.messages).toHaveLength(100);
  });

  // ----- 異常系 -----
  it("存在しない問い合わせを not-found として返す", async () => {
    serveStatus("get", DETAIL_MESSAGES_URL, 404);

    await expect(
      getInquiryHistory(INQUIRY_ID).catch((error) => findAppError(error)?.kind),
    ).resolves.toBe(ErrorKind.NOT_FOUND);
  });
});

describe("postInquiryReply", () => {
  // ----- 正常系 -----
  it("回答を送り、追加された 1 通を返す", async () => {
    const requests = serveWrite("post", DETAIL_MESSAGES_URL, {
      message: { ...wireMessage, authorKind: "operator" },
    });

    await expect(
      postInquiryReply(SCREEN_PERSON, INQUIRY_ID, "回答", "key-2", ignoreAttempts),
    ).resolves.toMatchObject({
      authorKind: "operator",
    });
    await expect(requests[0]?.json()).resolves.toEqual({ body: "回答" });
  });

  it("対象の書き込みの行方だけを知らせる", async () => {
    const onAttempt = vi.fn();
    serveWrite("post", DETAIL_MESSAGES_URL, {
      message: { ...wireMessage, authorKind: "operator" },
    });

    await postInquiryReply(SCREEN_PERSON, INQUIRY_ID, "回答", "key-2", onAttempt);

    expect(onAttempt.mock.calls).toEqual([["sent"], ["completed"]]);
  });

  it("冪等キーをヘッダへ載せる", async () => {
    const requests = serveWrite("post", DETAIL_MESSAGES_URL, {
      message: { ...wireMessage, authorKind: "operator" },
    });

    await postInquiryReply(SCREEN_PERSON, INQUIRY_ID, "回答", "key-2", ignoreAttempts);

    expect(requests[0]?.headers.get("Idempotency-Key")).toBe("key-2");
  });

  // ----- 異常系 -----
  it("応答の無い試行のあと、同じ冪等キーで自動で再送する", async () => {
    const fresh = await loadWithFreshClient();
    const answered = serveWrite("post", DETAIL_MESSAGES_URL, { message: wireMessage });
    const lost = serveNoResponseOnce("post", DETAIL_MESSAGES_URL);

    await fresh.postInquiryReply(SCREEN_PERSON, INQUIRY_ID, "回答", "key-2", ignoreAttempts);

    expect(lost).toHaveLength(1);
    expect(answered).toHaveLength(1);
    expect(lost[0]?.headers.get("Idempotency-Key")).toBe("key-2");
    expect(answered[0]?.headers.get("Idempotency-Key")).toBe("key-2");
  });
});
