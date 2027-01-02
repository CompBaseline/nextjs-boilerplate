import { beforeEach, describe, expect, it, vi } from "vitest";
import { attempting } from "@/adapters/server/http/submission-tally.fixture";
import { createAppError } from "@/errors/app-error";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { HELD_SEAL_FIELD } from "@/model/held-submission/held-form";
import type { HeldContent } from "@/model/held-submission/held-value";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { VIEWER_FIELD } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { checkHeld, postMyInquiryMessage, redirect, refresh, unstable_rethrow, warn } = vi.hoisted(
  () => ({
    checkHeld: vi.fn(),
    postMyInquiryMessage: vi.fn(),
    redirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
    refresh: vi.fn(),
    unstable_rethrow: vi.fn(),
    warn: vi.fn(),
  }),
);

vi.mock("@/adapters/server/held-submission/held-submission", () => ({ checkHeld }));
vi.mock("@/logging/logging.server", () => ({
  getLogger: () => ({ warn }),
  reportQuietly: (task: () => void) => task(),
}));
vi.mock("next/cache", () => ({ refresh }));
vi.mock("next/navigation", () => ({ redirect, unstable_rethrow }));
vi.mock("@/adapters/server/api/inquiries", () => ({ postMyInquiryMessage }));

import { sendInquiryMessageAction } from "./actions";
import { INQUIRY_BODY_FIELD } from "./form-names";

const KEY = "00000000-0000-4000-8000-000000000001";

/** 封の中の内容。送信を組むたびに替わる。 */
let sealed: HeldContent = [];

function formOf(body: string, key = KEY): FormData {
  sealed = [[INQUIRY_BODY_FIELD, body]];
  const formData = new FormData();
  formData.append(VIEWER_FIELD, SCREEN_PERSON.reference);
  formData.set(IDEMPOTENCY_KEY_FIELD, key);
  formData.set(HELD_SEAL_FIELD, "seal");

  return formData;
}

beforeEach(() => {
  vi.resetAllMocks();
  checkHeld.mockImplementation(() => Promise.resolve({ kind: "sendable", content: sealed }));
});

describe("sendInquiryMessageAction", () => {
  // ----- 正常系 -----
  it("本文と冪等キーを送る", async () => {
    await sendInquiryMessageAction(formOf("本文"));

    expect(postMyInquiryMessage).toHaveBeenCalledWith(
      SCREEN_PERSON,
      "本文",
      KEY,
      expect.any(Function),
    );
  });

  it("成立したら、画面を取り直させる", async () => {
    const state = await sendInquiryMessageAction(formOf("本文"));

    expect(state.status).toBe("success");
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("封を、操作とキーに照らしてから送る", async () => {
    await sendInquiryMessageAction(formOf("本文"));

    expect(checkHeld).toHaveBeenCalledWith({
      operation: "inquiry-message",
      target: null,
      key: KEY,
      seal: "seal",
    });
  });

  // ----- 異常系 -----
  it("封の外で届いた本文は使わず、封の中の本文を送る", async () => {
    const formData = formOf("本文");
    formData.set(INQUIRY_BODY_FIELD, "別の本文");

    await sendInquiryMessageAction(formData);

    expect(postMyInquiryMessage).toHaveBeenCalledExactlyOnceWith(
      SCREEN_PERSON,
      "本文",
      KEY,
      expect.any(Function),
    );
  });

  it("空の本文を項目の文言として返し、送らない", async () => {
    const state = await sendInquiryMessageAction(formOf(" "));

    expect(state).toMatchObject({
      status: "error",
      fieldErrors: { [INQUIRY_BODY_FIELD]: ["本文を入力してください。"] },
    });
    expect(postMyInquiryMessage).not.toHaveBeenCalled();
  });

  it("冪等キーを解けない送信を、項目に紐づかない失敗として返す", async () => {
    const state = await sendInquiryMessageAction(formOf("本文", "broken"));

    expect(state).toMatchObject({
      status: "error",
      formError: "送信を受け付けられませんでした。画面を読み込み直してください。",
    });
  });

  it("認証が切れていたら、この画面へ戻る入り直しへ送る", async () => {
    postMyInquiryMessage.mockImplementation(
      attempting(createAppError(ErrorKind.UNAUTHENTICATED), "sent", "refused"),
    );

    await expect(sendInquiryMessageAction(formOf("本文"))).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnUrl=%2Fmypage%2Finquiry",
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("契約が本文を弾いたら、本文の項目の文言として返し、全体の文言は出さない", async () => {
    postMyInquiryMessage.mockImplementation(
      attempting(createAppError(ErrorKind.VALIDATION), "sent", "refused"),
    );

    const state = await sendInquiryMessageAction(formOf("本文"));

    expect(state).toEqual({
      status: "error",
      formError: null,
      fieldErrors: {
        [INQUIRY_BODY_FIELD]: ["本文は受け付けられませんでした。入力し直してください。"],
      },
      kind: ErrorKind.VALIDATION,
    });
  });

  it("ほかの送信の失敗は分類のまま返す", async () => {
    postMyInquiryMessage.mockImplementation(
      attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"),
    );

    const state = await sendInquiryMessageAction(formOf("本文"));

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.UNAVAILABLE });
  });

  it("通らなかった送信では、画面を取り直させない", async () => {
    postMyInquiryMessage.mockImplementation(
      attempting(createAppError(ErrorKind.VALIDATION), "sent", "refused"),
    );

    await sendInquiryMessageAction(formOf("本文"));

    expect(refresh).not.toHaveBeenCalled();
  });

  it("期限を過ぎた封なら、送らずに期限切れとして返す", async () => {
    checkHeld.mockResolvedValue({ kind: "expired" });

    expect(await sendInquiryMessageAction(formOf("本文"))).toEqual({ status: "expired" });
    expect(postMyInquiryMessage).not.toHaveBeenCalled();
  });

  it("封と照らし合わない送信は、送らずに項目に紐づかない失敗として返す", async () => {
    checkHeld.mockResolvedValue({ kind: "mismatched" });

    expect(await sendInquiryMessageAction(formOf("本文"))).toMatchObject({
      status: "error",
      formError: "送信を受け付けられませんでした。画面を読み込み直してください。",
    });
    expect(postMyInquiryMessage).not.toHaveBeenCalled();
  });

  it("封をした人といまの人が違えば、送らずに、照らし合わないときと同じ文と、ログインの理由で断られた印を返す", async () => {
    checkHeld.mockResolvedValue({ kind: "person-mismatch" });

    expect(await sendInquiryMessageAction(formOf("本文"))).toMatchObject({
      status: "error",
      formError: "送信を受け付けられませんでした。画面を読み込み直してください。",
      kind: undefined,
      viewerRefused: true,
    });
    expect(postMyInquiryMessage).not.toHaveBeenCalled();
  });

  it("送る前に止まったら、分類を付けずに返し、記録する", async () => {
    postMyInquiryMessage.mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE)));

    const state = await sendInquiryMessageAction(formOf("本文"));

    expect(state).toMatchObject({
      status: "error",
      formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
      kind: undefined,
    });
    expect(warn).toHaveBeenCalledOnce();
  });
});
