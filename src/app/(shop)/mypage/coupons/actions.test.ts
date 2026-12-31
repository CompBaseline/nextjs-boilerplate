import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAppError } from "@/errors/app-error";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { actionStateFromError } from "@/model/action-state";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";

const { claimCampaignCoupon, identifyPerson, redirect, refresh, unstable_rethrow } = vi.hoisted(
  () => ({
    claimCampaignCoupon: vi.fn(),
    identifyPerson: vi.fn(),
    redirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
    refresh: vi.fn(),
    unstable_rethrow: vi.fn((error: unknown) => {
      if (error instanceof Error && error.message.startsWith("NEXT_REDIRECT:")) throw error;
    }),
  }),
);

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));

vi.mock("@/logging/logging.server", () => ({
  getLogger: () => ({ warn }),
  reportQuietly: (task: () => void) => task(),
}));
vi.mock("next/cache", () => ({ refresh }));
vi.mock("next/navigation", () => ({ redirect, unstable_rethrow }));
vi.mock("@/adapters/server/api/campaigns", () => ({ claimCampaignCoupon }));
vi.mock("@/adapters/server/auth/session", () => ({ identifyPerson }));
vi.mock("@/adapters/server/submission-record/completion-proof", () => ({
  sealProof: () => Promise.resolve("proof"),
}));
vi.mock("@/config/auth/auth.server", () => ({
  getAuthConfig: () => ({ sessionSecret: "secret" }),
}));
vi.mock("@/adapters/server/submission-record/record-cookie", async (importOriginal) => {
  const { recordsInMemory } = await import(
    "@/adapters/server/submission-record/recorded-send.fixture"
  );
  const { sizeOf } =
    await importOriginal<typeof import("@/adapters/server/submission-record/record-cookie")>();

  return { ...recordsInMemory(), sizeOf };
});

import {
  answering,
  forgetRecords,
  recordedReply,
  SCREEN,
  SIGNED_IN,
} from "@/adapters/server/submission-record/recorded-send.fixture";
import { readView } from "@/adapters/server/submission-record/submission-record";
import { COUPON_CLAIM } from "@/app/recorded-submission";
import { CLAIM_CODE_FIELD } from "@/features/coupons/form-names";
import { LONG_CODE_MESSAGE } from "@/features/coupons/form-state";
import type { SubmissionSource } from "@/model/submission-record";
import { endClaimAction, reserveClaimAction, sendClaimAction } from "./actions";

const KEY = "00000000-0000-4000-8000-000000000001";

const MALFORMED_MESSAGE = "受け取りを受け付けられませんでした。画面を読み込み直してください。";

function formOf(code: string, key = KEY): FormData {
  const formData = new FormData();

  formData.set(CLAIM_CODE_FIELD, code);
  formData.set(IDEMPOTENCY_KEY_FIELD, key);

  return formData;
}

/** 実物と同じ長さの、人の照合値。記録の大きさに効く。 */
const PERSON = "p".repeat(22);

const OTHER_KEY = "00000000-0000-4000-8000-000000000002";

/** 記録してから送った返事。 */
const claim = (source: SubmissionSource) =>
  recordedReply({ reserve: reserveClaimAction, send: sendClaimAction }, source);

/** 応答の届かない受け取りを 1 つ送り、画面が見せる照合値を返す。 */
async function leaveOpen(kind: ErrorKind = ErrorKind.UNAVAILABLE): Promise<string> {
  claimCampaignCoupon.mockImplementationOnce(answering(createAppError(kind), "sent"));
  const reply = await claim(formOf(" SPRING "));
  if (reply.status !== "failed" || reply.view?.state !== "sent") {
    throw new Error("結果の分からない受け取りが残っていません");
  }

  return reply.view.ref;
}

beforeEach(() => {
  vi.clearAllMocks();
  forgetRecords();
  identifyPerson.mockResolvedValue(SIGNED_IN);
  claimCampaignCoupon.mockReset().mockImplementation(answering(undefined, "sent", "completed"));
});

describe("reserveClaimAction", () => {
  // ----- 正常系 -----
  it("送らずに、記録した送信を指す値を返す", async () => {
    expect(await reserveClaimAction(SCREEN, formOf("SPRING"))).toMatchObject({
      status: "reserved",
    });
    expect(claimCampaignCoupon).not.toHaveBeenCalled();
  });

  it("前の受け取りの照合値を渡すと、同じ送信を送り直すために記録する", async () => {
    const ref = await leaveOpen();

    expect(await reserveClaimAction(SCREEN, { ref })).toMatchObject({ status: "reserved", ref });
  });

  it.each([
    { width: "半角", code: "A".repeat(440) },
    { width: "全角", code: "あ".repeat(145) },
  ])("仕様が示す長さに収まるコードは、$width でも記録する", async ({ code }) => {
    identifyPerson.mockResolvedValue({ kind: "identified", reference: PERSON });

    expect(await reserveClaimAction({ ...SCREEN, person: PERSON }, formOf(code))).toMatchObject({
      status: "reserved",
    });
  });

  // ----- 異常系 -----
  it.each([
    { width: "半角", code: "A".repeat(470) },
    { width: "全角", code: "あ".repeat(160) },
  ])(
    "仕様が示す長さを超えるコードは、$width でもコードの項目の文言として返す",
    async ({ code }) => {
      identifyPerson.mockResolvedValue({ kind: "identified", reference: PERSON });

      expect(await reserveClaimAction({ ...SCREEN, person: PERSON }, formOf(code))).toMatchObject({
        status: "rejected",
        state: { fieldErrors: { [CLAIM_CODE_FIELD]: [LONG_CODE_MESSAGE] } },
      });
    },
  );

  it("画面の前提を読めなければ、記録せずに止める", async () => {
    expect(await reserveClaimAction(JSON.parse("{}"), formOf("SPRING"))).toMatchObject({
      stop: "record-missing",
    });
  });

  it("結果の分からない受け取りを押し直しても、記録が消えていれば送らずに止める", async () => {
    await leaveOpen();
    forgetRecords();
    claimCampaignCoupon.mockClear();

    expect(
      await recordedReply(
        { reserve: reserveClaimAction, send: sendClaimAction },
        formOf(" SPRING "),
        { isResend: true },
      ),
    ).toMatchObject({
      status: "stopped",
      stop: "record-missing",
    });
    expect(claimCampaignCoupon).not.toHaveBeenCalled();
  });

  it("前の受け取りの結果が分からないあいだは、新しい受け取りを記録しない", async () => {
    const ref = await leaveOpen();

    expect(await reserveClaimAction(SCREEN, formOf("SUMMER", OTHER_KEY))).toMatchObject({
      stop: "unsettled",
      view: { ref },
    });
  });

  it("記録できないほど長いコードは送らず、コードの項目の文言として返す", async () => {
    expect(await claim(formOf("A".repeat(1_000)))).toMatchObject({
      status: "rejected",
      state: { fieldErrors: { [CLAIM_CODE_FIELD]: [LONG_CODE_MESSAGE] } },
    });
    expect(claimCampaignCoupon).not.toHaveBeenCalled();
  });

  it("空のコードは送らず、コードの項目の文言として返す", async () => {
    const reply = await claim(formOf(" "));

    expect(reply).toMatchObject({
      status: "rejected",
      state: {
        status: "error",
        fieldErrors: { [CLAIM_CODE_FIELD]: ["キャンペーンコードを入力してください。"] },
      },
    });
    expect(claimCampaignCoupon).not.toHaveBeenCalled();
  });

  it("冪等キーを解けない送信は送らず、読み込み直しへ導く", async () => {
    const reply = await claim(formOf("SPRING", "broken"));

    expect(reply).toMatchObject({
      status: "rejected",
      state: {
        status: "error",
        formError: MALFORMED_MESSAGE,
        fieldErrors: undefined,
        kind: undefined,
      },
    });
    expect(claimCampaignCoupon).not.toHaveBeenCalled();
  });
});

describe("sendClaimAction", () => {
  // ----- 正常系 -----
  it("前後の空白を落としたコードと冪等キーを受け取りへ渡す", async () => {
    await claim(formOf(" spring "));

    expect(claimCampaignCoupon).toHaveBeenCalledExactlyOnceWith(
      "spring",
      expect.objectContaining({ idempotencyKey: KEY }),
    );
  });

  it("成立したら一覧を取り直させ、成立の証拠を返す", async () => {
    expect(await claim(formOf("SPRING"))).toMatchObject({
      status: "completed",
      state: { status: "success", value: undefined },
      proof: "proof",
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("前の受け取りを確かめるときは、記録したコードを同じ冪等キーで送る", async () => {
    const ref = await leaveOpen();
    claimCampaignCoupon.mockClear();

    expect(await claim({ ref })).toMatchObject({ status: "completed", ref });
    expect(claimCampaignCoupon).toHaveBeenCalledExactlyOnceWith(
      "SPRING",
      expect.objectContaining({ idempotencyKey: KEY }),
    );
  });

  // ----- 異常系 -----
  it("記録した送信を指す値を読めなければ、送らずに止める", async () => {
    expect(await sendClaimAction(JSON.parse("{}"))).toMatchObject({ stop: "record-missing" });
    expect(claimCampaignCoupon).not.toHaveBeenCalled();
  });

  it("結果の分からない受け取りを送り直してコードが弾かれても、受け取れないとは言わず、記録を残す", async () => {
    const ref = await leaveOpen();
    claimCampaignCoupon.mockImplementation(
      answering(createAppError(ErrorKind.VALIDATION), "sent", "refused"),
    );

    expect(await claim({ ref })).toMatchObject({
      status: "failed",
      state: actionStateFromError(null),
      view: { state: "sent", ref },
    });
  });

  it("認証が切れていたら、この画面へ戻る入り直しへ送る", async () => {
    claimCampaignCoupon.mockImplementation(
      answering(createAppError(ErrorKind.UNAUTHENTICATED), "sent", "refused"),
    );

    await expect(claim(formOf("SPRING"))).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnUrl=%2Fmypage%2Fcoupons",
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([
    ["存在しないコード", createAppError(ErrorKind.VALIDATION, { cause: new Error("not found") })],
    ["上限に達したコード", createAppError(ErrorKind.VALIDATION, { cause: new Error("limit") })],
    ["包まれた拒否", new Error("wrapped", { cause: createAppError(ErrorKind.VALIDATION) })],
  ])("契約がコードを弾いたら、理由（%s）によらず同じ 1 つの文言を返す", async (_label, error) => {
    claimCampaignCoupon.mockImplementation(answering(error, "sent", "refused"));

    const reply = await claim(formOf("SPRING"));

    expect(reply).toMatchObject({
      status: "failed",
      state: {
        status: "error",
        formError: null,
        fieldErrors: {
          [CLAIM_CODE_FIELD]: ["このコードでは受け取れません。コードを確かめてください。"],
        },
        kind: ErrorKind.VALIDATION,
      },
    });
  });

  it("同じ受け取りが処理中なら、待ってから送り直すよう促す", async () => {
    claimCampaignCoupon.mockImplementation(
      answering(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    const reply = await claim(formOf("SPRING"));

    expect(reply).toMatchObject({
      status: "failed",
      state: {
        status: "error",
        formError:
          "受け取りの処理が終わっていません。少し待ってから一覧を確かめ、もう一度お試しください。",
        fieldErrors: undefined,
        kind: ErrorKind.CONFLICT,
      },
    });
  });

  it("契約が要求を読めなかったら、読み込み直しへ導く", async () => {
    claimCampaignCoupon.mockImplementation(
      answering(createAppError(ErrorKind.INVALID_ARGUMENT), "sent", "refused"),
    );

    const reply = await claim(formOf("SPRING"));

    expect(reply).toMatchObject({
      status: "failed",
      state: {
        status: "error",
        formError: MALFORMED_MESSAGE,
        fieldErrors: undefined,
        kind: ErrorKind.INVALID_ARGUMENT,
      },
    });
  });

  it("ほかの失敗は分類のまま返す", async () => {
    const error = createAppError(ErrorKind.UNAVAILABLE);

    claimCampaignCoupon.mockImplementation(answering(error, "sent"));

    const reply = await claim(formOf("SPRING"));

    expect(reply).toMatchObject({ state: actionStateFromError(error) });
    expect(reply).toMatchObject({ state: { kind: ErrorKind.UNAVAILABLE } });
  });

  it("通らなかった受け取りでは、一覧を取り直させない", async () => {
    claimCampaignCoupon.mockImplementation(
      answering(createAppError(ErrorKind.VALIDATION), "sent", "refused"),
    );

    await claim(formOf("SPRING"));

    expect(refresh).not.toHaveBeenCalled();
  });

  it("送る前に止まった最初の受け取りは、分類を付けずに理由を返し、記録を残さない", async () => {
    claimCampaignCoupon.mockImplementation(answering(createAppError(ErrorKind.UNAVAILABLE)));

    expect(await claim(formOf("SPRING"))).toMatchObject({
      status: "failed",
      state: { formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message, kind: undefined },
      view: { state: "none" },
    });
  });

  it.each([
    { when: "送る前", reports: [], left: "none" },
    { when: "送った後", reports: ["sent"], left: "sent" },
  ] as const)(
    "受け取りを$whenに Next.js の制御の例外を受けたら、失敗にせずそのまま投げ、送ったものだけを記録に残す",
    async ({ reports, left }) => {
      const control = new Error("NEXT_REDIRECT:/elsewhere");
      claimCampaignCoupon.mockImplementation(answering(control, ...reports));

      await expect(claim(formOf("SPRING"))).rejects.toBe(control);
      expect(warn).not.toHaveBeenCalled();
      expect(await readView(COUPON_CLAIM)).toMatchObject({ view: { state: left } });
    },
  );

  it("送る前に止まった受け取りは、原因をログに残す", async () => {
    const cause = new Error("接続できません");
    claimCampaignCoupon.mockImplementation(
      answering(createAppError(ErrorKind.UNAVAILABLE, { cause })),
    );

    await claim(formOf("SPRING"));

    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      operation: "claim",
      cause: "Error: 接続できません",
    });
  });

  it("送って断られた受け取りは、送る前の失敗としてログに残さない", async () => {
    claimCampaignCoupon.mockImplementation(
      answering(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
    );

    await claim(formOf("SPRING"));

    expect(warn).not.toHaveBeenCalled();
  });

  it("結果の分からない受け取りの送り直しが送る前に止まったら、分類と記録を残す", async () => {
    const ref = await leaveOpen();
    claimCampaignCoupon.mockImplementation(answering(createAppError(ErrorKind.UNAVAILABLE)));

    expect(await claim({ ref })).toMatchObject({
      status: "failed",
      state: { kind: ErrorKind.UNAVAILABLE },
      view: { state: "sent", ref },
    });
  });
});

describe("endClaimAction", () => {
  // ----- 正常系 -----
  it.each([
    ["結果の分からない", ErrorKind.UNAVAILABLE],
    ["同じキーを別の内容に使ったと断られた", ErrorKind.INTERNAL],
  ])("%s受け取りを終わらせ、次の受け取りを記録できるようにする", async (_name, kind) => {
    const ref = await leaveOpen(kind);

    expect(await endClaimAction(SCREEN.person, [ref])).toMatchObject({ status: "ended" });
    expect(await reserveClaimAction(SCREEN, formOf("SUMMER", OTHER_KEY))).toMatchObject({
      status: "reserved",
    });
  });

  // ----- 異常系 -----
  it("ログインしていなければ、この画面へ戻る入り直しへ送る", async () => {
    identifyPerson.mockResolvedValue({ kind: "signed-out" });

    await expect(endClaimAction(SCREEN.person, [])).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnUrl=%2Fmypage%2Fcoupons",
    );
  });
});
