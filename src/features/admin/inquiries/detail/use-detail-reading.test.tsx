// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import type { InquiryHistory, InquiryMessage } from "@/model/inquiry/inquiry";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { fetchEarlierMessages, refresh } = vi.hoisted(() => ({
  fetchEarlierMessages: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/adapters/client/api/inquiries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/client/api/inquiries")>()),
  fetchEarlierMessages,
}));

import { ADMIN_INQUIRY_HISTORY, ADMIN_INQUIRY_ID } from "../inquiries.fixture";
import { useDetailReading } from "./use-detail-reading";

const FRAME = { current: null };

const WHOLE = ADMIN_INQUIRY_HISTORY;

/** 最後の 1 通だけを持つ正本。 */
const LATEST: InquiryHistory = { ...WHOLE, messages: WHOLE.messages.slice(-1) };

const FIRST = WHOLE.messages.length;

function open(history: InquiryHistory) {
  return renderHook((given: InquiryHistory) => useDetailReading(ADMIN_INQUIRY_ID, given, FRAME), {
    initialProps: history,
    wrapper: ScreenPersonBoundary,
  });
}

type Opened = ReturnType<typeof open>["result"];

/** 以前の分を読む操作を押し、答えまで待つ。 */
async function load(result: Opened): Promise<void> {
  const { state } = result.current.earlier;
  if (!("onLoad" in state)) throw new Error("以前の分を読む操作がありません。");

  await act(async () => state.onLoad());
}

beforeEach(() => {
  fetchEarlierMessages.mockReset();
  refresh.mockReset();
});

describe("useDetailReading", () => {
  it("先頭より前を、画面を開いた人として読み、最初の 1 通まで届いたら操作を無くす", async () => {
    fetchEarlierMessages.mockResolvedValue(WHOLE.messages.slice(0, -1));
    const { result } = open(LATEST);

    await load(result);

    expect(fetchEarlierMessages).toHaveBeenCalledExactlyOnceWith(
      `/api/inquiries/${ADMIN_INQUIRY_ID}/messages`,
      FIRST,
      SCREEN_PERSON.reference,
      expect.any(AbortSignal),
    );
    expect(result.current.kept.messages).toEqual(WHOLE.messages);
    expect(result.current.readFrom).toBe(1);
    expect(result.current.earlier.state).toEqual({ status: "exhausted" });
  });

  it("続けて押すと、広げた先頭の前を読む", async () => {
    fetchEarlierMessages.mockResolvedValueOnce(WHOLE.messages.slice(-2, -1));
    fetchEarlierMessages.mockResolvedValueOnce(WHOLE.messages.slice(0, -2));
    const { result } = open(LATEST);

    await load(result);
    expect(result.current.earlier.state.status).toBe("idle");
    await load(result);

    expect(fetchEarlierMessages.mock.calls.map(([, before]) => before)).toEqual([FIRST, FIRST - 1]);
    expect(result.current.kept.messages).toEqual(WHOLE.messages);
  });

  it("失敗しても読めた位置を動かさず、同じ所から読み直す", async () => {
    fetchEarlierMessages.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE));
    const { result } = open(LATEST);

    await load(result);
    expect(result.current.earlier.state.status).toBe("failed");
    expect(result.current.readFrom).toBeNull();
    await load(result);

    expect(fetchEarlierMessages.mock.calls.map(([, before]) => before)).toEqual([FIRST, FIRST]);
  });

  it("サーバーが以前の分だけを読めなかったときは、失敗から始める", () => {
    const { result } = open({ ...LATEST, isEarlierUnread: true });

    expect(result.current.earlier.state.status).toBe("failed");
  });

  it("取り直しで以前の分を読めなければ失敗を伝え、次に読めたら消す", () => {
    const { rerender, result } = open(LATEST);

    rerender({ ...LATEST, isEarlierUnread: true });
    expect(result.current.earlier.state.status).toBe("failed");
    rerender({ ...LATEST });

    expect(result.current.earlier.state.status).toBe("idle");
  });

  it("読んでいる間に範囲が離れたら、届いた分を足さず、操作を残す", async () => {
    let answer = (_: readonly InquiryMessage[]) => {};
    fetchEarlierMessages.mockReturnValue(
      new Promise<readonly InquiryMessage[]>((resolve) => {
        answer = resolve;
      }),
    );
    const { rerender, result } = open(LATEST);
    await load(result);
    const apart: InquiryHistory = {
      ...LATEST,
      messages: LATEST.messages.map((message) => ({
        ...message,
        id: "apart",
        sequence: message.sequence + 60,
      })),
      streamCursor: LATEST.streamCursor + 60,
    };

    rerender(apart);
    await act(async () => answer(WHOLE.messages.slice(0, -1)));

    expect(result.current.kept.messages).toEqual(apart.messages);
    expect(result.current.earlier.state.status).toBe("idle");
  });

  it("取り直した正本に替わっても、読み足した分を残す", async () => {
    fetchEarlierMessages.mockResolvedValue(WHOLE.messages.slice(0, -1));
    const { rerender, result } = open(LATEST);
    await load(result);
    const next = { ...LATEST };

    rerender(next);

    expect(result.current.given).toBe(next);
    expect(result.current.kept.messages).toEqual(WHOLE.messages);
  });

  it("ログインが切れていたら、画面を取り直す", async () => {
    fetchEarlierMessages.mockRejectedValue(createAppError(ErrorKind.UNAUTHENTICATED));
    const { result } = open(LATEST);

    await load(result);

    expect(refresh).toHaveBeenCalledOnce();
  });
});
