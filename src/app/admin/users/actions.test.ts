import { beforeEach, describe, expect, it, vi } from "vitest";
import { attempting } from "@/adapters/server/http/submission-tally.fixture";
import { createAppError } from "@/errors/app-error";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { withErrorDetails } from "@/errors/error-meta";
import { ADMIN_USER_LIST_PATH, adminUserCouponNewPath } from "@/features/admin/paths";
import {
  ISSUE_RECIPIENT_LOST_MESSAGE,
  ISSUE_RESEND_CONFLICT_MESSAGE,
  ISSUE_SCOPE_CATEGORY_LOST_MESSAGE,
  ISSUE_SCOPE_PRODUCT_LOST_MESSAGE,
  ISSUE_TARGET_LOST_MESSAGE,
  ISSUE_TARGET_UNKNOWN_MESSAGE,
} from "@/features/admin/users/coupon-new/form-state";
import { ISSUE_EXPIRES_AT_MISSING_MESSAGE } from "@/features/admin/users/coupon-new/issue-rules";
import { WITHDRAW_CONFLICT_MESSAGE } from "@/features/admin/users/list/form-state";
import { loginPath } from "@/features/auth/facade/paths";
import { idleActionState } from "@/model/action-state";
import { hasOpenSubmission } from "@/model/open-submission";
import { SESSION_ROLE } from "@/model/session";
import type { SubmissionSource } from "@/model/submission-record";
import { toUserId } from "@/model/user/user";
import { type ScreenViewer, VIEWER_FIELD } from "@/model/viewer";
import { OTHER_PERSON, SCREEN_PERSON } from "@/model/viewer.fixture";

const {
  assertViewer,
  getManagedUser,
  identifyPerson,
  issueCoupon,
  redirect,
  unstable_rethrow,
  verifySession,
  withdrawUser,
} = vi.hoisted(() => ({
  assertViewer: vi.fn<(viewer: ScreenViewer) => Promise<void>>(),
  getManagedUser: vi.fn(),
  identifyPerson: vi.fn(),
  issueCoupon: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  unstable_rethrow: vi.fn((error: unknown) => {
    if (error instanceof Error && error.message.startsWith("NEXT_REDIRECT:")) {
      throw error;
    }
  }),
  verifySession: vi.fn(),
  withdrawUser: vi.fn(),
}));

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));

vi.mock("@/logging/logging.server", () => ({
  getLogger: () => ({ warn }),
  reportQuietly: (task: () => void) => task(),
}));
vi.mock("next/navigation", () => ({ redirect, unstable_rethrow }));
vi.mock("@/adapters/server/auth/session", () => ({ identifyPerson, verifySession }));
vi.mock("@/adapters/server/auth/viewer", () => ({ assertViewer }));
vi.mock("@/adapters/server/submission-record/completion-proof", () => ({
  sealProof: () => Promise.resolve("proof"),
}));
vi.mock("@/adapters/server/submission-record/record-cookie", async () => {
  const { recordsInMemory } = await import(
    "@/adapters/server/submission-record/recorded-send.fixture"
  );

  return recordsInMemory();
});
vi.mock("@/adapters/server/api/users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/server/api/users")>()),
  getManagedUser,
  withdrawUser,
}));
vi.mock("@/adapters/server/api/coupons", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/server/api/coupons")>()),
  issueCoupon,
}));

import {
  answering,
  forgetRecords,
  recordedReply,
  SCREEN,
  SIGNED_IN,
} from "@/adapters/server/submission-record/recorded-send.fixture";
import { readView, reserve } from "@/adapters/server/submission-record/submission-record";
import { COUPON_ISSUE } from "@/app/recorded-submission";

import { endIssueAction, reserveIssueAction, sendIssueAction, withdrawUserAction } from "./actions";

const USER_SESSION = {
  userId: "0195f0c2-0000-7000-9000-0000000000a1",
  role: SESSION_ROLE.user,
  expiresAt: new Date("2099-01-01T00:00:00Z"),
};
const ADMIN_SESSION = { ...USER_SESSION, role: SESSION_ROLE.admin };

const USER_ID = "0195f0c2-0000-7000-8000-000000000001";
const USER_NAME = "山田 太郎";
const IDEMPOTENCY_KEY = "0195f0c2-0000-7000-8000-0000000000f1";
const OTHER_KEY = "0195f0c2-0000-7000-8000-0000000000f2";
const CATEGORY_ID = "0195f0c2-0000-7000-8000-0000000000c1";
const PRODUCT_ID = "0195f0c2-0000-7000-8000-0000000000d1";
const ISSUE_SCREEN_PATH = adminUserCouponNewPath(toUserId(USER_ID));
const INVALID_INPUT_MESSAGE =
  "入力内容を受け付けられませんでした。値引き・対象・期限の組み合わせを確認してください。";

/** 形の上で通る最小の入力。個々のケースは、ここから 1 項目だけ崩す。 */
function withdrawForm(overrides: Readonly<Record<string, string>> = {}): FormData {
  const form = new FormData();
  form.append(VIEWER_FIELD, SCREEN_PERSON.reference);
  const values: Record<string, string> = {
    userId: USER_ID,
    userName: USER_NAME,
    ...overrides,
  };

  for (const [key, value] of Object.entries(values)) {
    if (value !== "") form.append(key, value);
  }

  return form;
}

function issueForm(overrides: Readonly<Record<string, string | null>> = {}): FormData {
  const form = new FormData();
  form.append(VIEWER_FIELD, SCREEN_PERSON.reference);
  const values: Record<string, string | null> = {
    userId: USER_ID,
    idempotencyKey: IDEMPOTENCY_KEY,
    confirmed: "true",
    expiresAt: "2026-12-31T23:59:00.000Z",
    usableFrom: "",
    minPurchaseAmount: "50",
    discountKind: "rate",
    discountValue: "15",
    discountMaxAmount: "20",
    scopeKind: "all",
    ...overrides,
  };

  for (const [key, value] of Object.entries(values)) {
    if (value !== null) form.append(key, value);
  }

  return form;
}

function rejectedWithDetails(details: readonly string[]): Error {
  return createAppError(ErrorKind.VALIDATION, {
    cause: withErrorDetails(new Error("拒否"), details),
  });
}

const CATEGORY_SCOPE = { scopeKind: "category", scopeCategoryId: CATEGORY_ID };

/** 画面と同じ順に、記録してから送った返事。 */
const reply = (source: SubmissionSource, beforeSend?: () => void) =>
  recordedReply(
    { reserve: reserveIssueAction.bind(null, USER_ID), send: sendIssueAction.bind(null, USER_ID) },
    source,
    { beforeSend },
  );

/** 記録してから送った結果。止まったなら、その返事。 */
async function issue(source: SubmissionSource) {
  const replied = await reply(source);

  return replied.status === "stopped" ? replied : replied.state;
}

/** 応答の届かない発行を 1 つ送り、画面が見せる照合値を返す。 */
async function leaveOpen(kind: ErrorKind = ErrorKind.UNAVAILABLE): Promise<string> {
  issueCoupon.mockImplementationOnce(answering(createAppError(kind), "sent"));
  const replied = await reply(issueForm());
  if (replied.status !== "failed" || replied.view?.state !== "sent") {
    throw new Error("結果の分からない発行が残っていません");
  }

  return replied.view.ref;
}

/** 画面を開いた後に、役割を持たない別の人がログインした状態にする。 */
function switchPerson(): void {
  identifyPerson.mockResolvedValue({ kind: "identified", reference: OTHER_PERSON.reference });
  verifySession.mockResolvedValue(USER_SESSION);
}

beforeEach(() => {
  vi.clearAllMocks();
  assertViewer.mockResolvedValue();
  verifySession.mockResolvedValue(ADMIN_SESSION);
  forgetRecords();
  identifyPerson.mockResolvedValue(SIGNED_IN);
  issueCoupon.mockImplementation(answering(undefined, "sent", "completed"));
});

describe("withdrawUserAction", () => {
  // ----- 正常系 -----
  it("受け取った識別子の利用者を退会させる", async () => {
    await withdrawUserAction(idleActionState(), withdrawForm());

    expect(withdrawUser).toHaveBeenCalledWith(SCREEN_PERSON, USER_ID, expect.any(Function));
  });

  it("成立したら、結果に対象の呼び名を載せて返す", async () => {
    const state = await withdrawUserAction(idleActionState(), withdrawForm());

    expect(state).toEqual({
      status: "success",
      value: { name: USER_NAME },
      target: { id: USER_ID, name: USER_NAME },
    });
  });

  // ----- 異常系 -----
  it("session が無ければ、送らずにこの画面へ戻る入り直しへ送る", async () => {
    verifySession.mockResolvedValue(null);

    await expect(withdrawUserAction(idleActionState(), withdrawForm())).rejects.toThrow(
      `NEXT_REDIRECT:${loginPath(ADMIN_USER_LIST_PATH)}`,
    );
    expect(withdrawUser).not.toHaveBeenCalled();
  });

  it("役割が足りなければ送らずに拒む", async () => {
    verifySession.mockResolvedValue(USER_SESSION);

    const state = await withdrawUserAction(idleActionState(), withdrawForm());

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
    expect(withdrawUser).not.toHaveBeenCalled();
  });

  it("対象が届かなければ、開き直す案内を返して送らない", async () => {
    const state = await withdrawUserAction(idleActionState(), withdrawForm({ userId: "" }));

    expect(state).toMatchObject({
      status: "error",
      target: null,
      formError: "対象の利用者が判りません。画面を開き直してください。",
    });
    expect(withdrawUser).not.toHaveBeenCalled();
  });

  it("呼び名が届かなければ、結果の文言を組めないので同じく送らない", async () => {
    const state = await withdrawUserAction(idleActionState(), withdrawForm({ userName: "" }));

    expect(state).toMatchObject({
      status: "error",
      formError: "対象の利用者が判りません。画面を開き直してください。",
    });
    expect(withdrawUser).not.toHaveBeenCalled();
  });

  it("進行中の購入が残って拒まれたら、理由と、見出しに使う対象を返す", async () => {
    withdrawUser.mockImplementation(
      attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    const state = await withdrawUserAction(idleActionState(), withdrawForm());

    expect(state).toMatchObject({
      status: "error",
      kind: ErrorKind.CONFLICT,
      formError: WITHDRAW_CONFLICT_MESSAGE,
      target: { id: USER_ID, name: USER_NAME },
    });
  });

  it("接続先が認証切れで拒んだら、この画面へ戻る入り直しへ送る", async () => {
    withdrawUser.mockImplementation(
      attempting(createAppError(ErrorKind.UNAUTHENTICATED), "sent", "refused"),
    );

    await expect(withdrawUserAction(idleActionState(), withdrawForm())).rejects.toThrow(
      `NEXT_REDIRECT:${loginPath(ADMIN_USER_LIST_PATH)}`,
    );
    expect(withdrawUser).toHaveBeenCalledTimes(1);
  });

  it("競合以外の失敗は、分類ごとの既定の文言で返す", async () => {
    withdrawUser.mockImplementation(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    const state = await withdrawUserAction(idleActionState(), withdrawForm());

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.UNAVAILABLE });
    expect(state).not.toMatchObject({ formError: expect.stringContaining(USER_NAME) });
  });

  it("画面を開いた人が変わっていたら、送らずに、変わったことを返す", async () => {
    assertViewer.mockRejectedValue(createAppError(ErrorKind.VIEWER_CHANGED));

    const state = await withdrawUserAction(idleActionState(), withdrawForm());

    expect(assertViewer).toHaveBeenCalledWith(SCREEN_PERSON);
    expect(state).toMatchObject({ status: "error", kind: ErrorKind.VIEWER_CHANGED });
    expect(withdrawUser).not.toHaveBeenCalled();
  });

  it("応答の届かない送信を、その対象の結果が分からないものとして返す", async () => {
    withdrawUser.mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    const state = await withdrawUserAction(idleActionState(), withdrawForm());

    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, USER_ID)).toBe(true);
  });

  it.each([
    { label: "断られた送信", reports: ["sent", "refused"] as const },
    { label: "送る前に止まった送信", reports: [] as const },
  ])("$labelは、結果が分からないものとして返さない", async ({ reports }) => {
    withdrawUser.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAVAILABLE), ...reports),
    );

    const state = await withdrawUserAction(idleActionState(), withdrawForm());

    expect(state).toMatchObject({ status: "error" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, USER_ID)).toBe(false);
  });

  it("結果の分からない送信が残る対象は、次の送信が断られても残す", async () => {
    withdrawUser
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(
        attempting(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
      );

    const open = await withdrawUserAction(idleActionState(), withdrawForm());
    const state = await withdrawUserAction(open, withdrawForm());

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, USER_ID)).toBe(true);
  });

  it("結果の分からない送信が残る対象は、成立したら残さない", async () => {
    withdrawUser
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(undefined, "sent", "completed"));

    const open = await withdrawUserAction(idleActionState(), withdrawForm());
    const state = await withdrawUserAction(open, withdrawForm());

    expect(state).toMatchObject({ status: "success" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, USER_ID)).toBe(false);
  });
});

describe("reserveIssueAction", () => {
  // ----- 正常系 -----
  it("送らずに、記録した送信を指す値を返す", async () => {
    expect(await reserveIssueAction(USER_ID, SCREEN, issueForm())).toMatchObject({
      status: "reserved",
    });
    expect(issueCoupon).not.toHaveBeenCalled();
  });

  it("前の発行の照合値を渡すと、同じ送信を送り直すために記録する", async () => {
    const ref = await leaveOpen();

    expect(await reserveIssueAction(USER_ID, SCREEN, { ref })).toMatchObject({
      status: "reserved",
      ref,
    });
  });

  // ----- 異常系 -----
  it("画面を開いた後に別の人がログインしていたら、役割を確かめる前に止める", async () => {
    switchPerson();

    expect(await reserveIssueAction(USER_ID, SCREEN, issueForm())).toEqual({
      status: "stopped",
      stop: "person-changed",
      view: null,
    });
    expect(verifySession).not.toHaveBeenCalled();
  });

  it.each([
    ["違えば", OTHER_PERSON.reference],
    ["読めなければ", ""],
  ])("入力を描いたときの人が、記録を開いた人と%s、記録を始めずに止める", async (_, author) => {
    const form = issueForm();
    form.set(VIEWER_FIELD, author);

    expect(await reserveIssueAction(USER_ID, SCREEN, form)).toEqual({
      status: "stopped",
      stop: "person-changed",
      view: null,
    });
    expect(await reserveIssueAction(USER_ID, SCREEN, issueForm())).toMatchObject({
      status: "reserved",
    });
  });

  it("画面の前提を読めなければ、記録せずに止める", async () => {
    expect(await reserveIssueAction(USER_ID, JSON.parse("{}"), issueForm())).toMatchObject({
      stop: "record-missing",
    });
  });

  it("結果の分からない発行を押し直しても、記録が消えていれば送らずに止める", async () => {
    await leaveOpen();
    forgetRecords();
    issueCoupon.mockClear();

    expect(
      await recordedReply(
        {
          reserve: reserveIssueAction.bind(null, USER_ID),
          send: sendIssueAction.bind(null, USER_ID),
        },
        issueForm(),
        { isResend: true },
      ),
    ).toMatchObject({
      status: "stopped",
      stop: "record-missing",
    });
    expect(issueCoupon).not.toHaveBeenCalled();
  });

  it("前の発行の結果が分からないあいだは、新しい発行を記録しない", async () => {
    const ref = await leaveOpen();

    expect(
      await reserveIssueAction(USER_ID, SCREEN, issueForm({ idempotencyKey: OTHER_KEY })),
    ).toMatchObject({
      stop: "unsettled",
      view: { ref },
    });
  });

  it("管理の役割を持たない session なら、送信が崩れていても先に PERMISSION_DENIED で拒み、何も読み書きしない", async () => {
    verifySession.mockResolvedValue(USER_SESSION);

    const state = await issue(issueForm({ confirmed: null }));

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
    expect(issueCoupon).not.toHaveBeenCalled();
    expect(getManagedUser).not.toHaveBeenCalled();
  });

  it("session が無ければ、送らずにこの利用者の発行画面へ戻る入り直しへ送る", async () => {
    verifySession.mockResolvedValue(null);

    await expect(issue(issueForm())).rejects.toThrow(
      `NEXT_REDIRECT:${loginPath(ISSUE_SCREEN_PATH)}`,
    );
    expect(issueCoupon).not.toHaveBeenCalled();
  });

  it("宛先の隠し項目が UUID の形でなければ、項目ごとの文言を付けずに開き直す案内を返して送らない", async () => {
    const state = await issue(issueForm({ userId: "not-a-uuid" }));

    expect(state).toEqual({ status: "error", formError: ISSUE_TARGET_LOST_MESSAGE });
    expect(issueCoupon).not.toHaveBeenCalled();
  });

  it.each<{ name: string; overrides: Readonly<Record<string, string | null>> }>([
    { name: "冪等キーが届かない", overrides: { idempotencyKey: null } },
    { name: "冪等キーが UUID の形でない", overrides: { idempotencyKey: "not-a-uuid" } },
  ])("$name なら、開き直す案内を返して送らない", async ({ overrides }) => {
    const state = await issue(issueForm(overrides));

    expect(state).toMatchObject({ status: "error", formError: ISSUE_TARGET_LOST_MESSAGE });
    expect(issueCoupon).not.toHaveBeenCalled();
  });

  it("確認を通った合図が届かなければ、開き直す案内を返して送らない", async () => {
    const state = await issue(issueForm({ confirmed: null }));

    expect(state).toMatchObject({ status: "error", formError: ISSUE_TARGET_LOST_MESSAGE });
    expect(issueCoupon).not.toHaveBeenCalled();
  });

  it("読めない入力は、全体の文言を出さずに項目ごとに返して送らない", async () => {
    const state = await issue(issueForm({ expiresAt: null }));

    expect(state).toEqual({
      status: "error",
      formError: null,
      fieldErrors: { expiresAt: [ISSUE_EXPIRES_AT_MISSING_MESSAGE] },
    });
    expect(issueCoupon).not.toHaveBeenCalled();
  });

  it("画面の URL が受給者を指さず、session も無ければ、利用者の一覧へ戻る入り直しへ送る", async () => {
    verifySession.mockResolvedValue(null);

    await expect(reserveIssueAction("not-a-uuid", SCREEN, issueForm())).rejects.toThrow(
      `NEXT_REDIRECT:${loginPath(ADMIN_USER_LIST_PATH)}`,
    );
  });
});

describe("sendIssueAction", () => {
  // ----- 正常系 -----
  it("成立したら、値を持たない成功の状態を返し、どこへも送らない", async () => {
    const state = await issue(issueForm());

    expect(state).toEqual({ status: "success", value: undefined });
    expect(redirect).not.toHaveBeenCalled();
  });

  it("隠し項目で受け取った宛先を、そのまま宛先として渡す", async () => {
    await issue(issueForm());

    expect(issueCoupon).toHaveBeenCalledWith(
      toUserId(USER_ID),
      expect.anything(),
      expect.anything(),
    );
  });

  it("読めた発行内容を、そのまま発行内容として渡す", async () => {
    await issue(issueForm());

    expect(issueCoupon).toHaveBeenCalledWith(
      expect.anything(),
      {
        discount: { kind: "rate", value: "0.15", maxAmount: 2000 },
        scope: { kind: "all" },
        minPurchaseAmount: 5000,
        usableFrom: null,
        expiresAt: new Date("2026-12-31T23:59:00.000Z"),
      },
      expect.anything(),
    );
  });

  it("受け取った冪等キーを、そのまま冪等キーとして渡す", async () => {
    await issue(issueForm());

    expect(issueCoupon).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ idempotencyKey: IDEMPOTENCY_KEY }),
    );
  });

  it("前の発行を確かめるときは、記録した内容を同じ冪等キーで送る", async () => {
    const ref = await leaveOpen();
    const [first] = issueCoupon.mock.calls;
    issueCoupon.mockClear();

    expect(await reply({ ref })).toMatchObject({ status: "completed", ref, proof: "proof" });
    expect(issueCoupon.mock.calls.map((sent) => sent.slice(0, -1))).toEqual([first?.slice(0, -1)]);
    expect(issueCoupon.mock.lastCall?.at(-1)).toMatchObject({ idempotencyKey: IDEMPOTENCY_KEY });
  });

  // ----- 異常系 -----
  it("送る直前の照合で断られたら、送らずに止める", async () => {
    expect(await reply(issueForm(), switchPerson)).toEqual({
      status: "stopped",
      stop: "person-changed",
      view: null,
    });
    expect(issueCoupon).not.toHaveBeenCalled();
  });

  it("記録した後に管理者でなくなっていれば、送らずに拒み、記録を片付ける", async () => {
    const beforeSend = () => {
      verifySession.mockResolvedValue(USER_SESSION);
    };

    expect(await reply(issueForm(), beforeSend)).toMatchObject({
      status: "failed",
      state: { formError: getDefaultErrorMeta(ErrorKind.PERMISSION_DENIED).message },
      settled: true,
      view: null,
    });
    expect(await readView(COUPON_ISSUE)).toMatchObject({ view: { state: "none" } });
    expect(issueCoupon).not.toHaveBeenCalled();
  });

  it("結果の分からない発行を押し直したとき、記録した後に管理者でなくなっていれば、片付けた印を付けずに拒む", async () => {
    await leaveOpen();
    issueCoupon.mockClear();
    const replied = await recordedReply(
      {
        reserve: reserveIssueAction.bind(null, USER_ID),
        send: sendIssueAction.bind(null, USER_ID),
      },
      issueForm(),
      {
        beforeSend: () => {
          verifySession.mockResolvedValue(USER_SESSION);
        },
        isResend: true,
      },
    );

    expect(replied).toMatchObject({
      status: "failed",
      state: { kind: ErrorKind.PERMISSION_DENIED },
      view: null,
    });
    expect(replied).not.toHaveProperty("settled");
    expect(await readView(COUPON_ISSUE)).toMatchObject({ view: { state: "sent" } });
    expect(issueCoupon).not.toHaveBeenCalled();
  });

  it("記録した後に管理者でなくなり、記録も無くなっていれば、理由だけを返して止める", async () => {
    const beforeSend = () => {
      verifySession.mockResolvedValue(USER_SESSION);
      forgetRecords();
    };

    expect(await reply(issueForm(), beforeSend)).toEqual({
      status: "stopped",
      stop: "record-missing",
      view: null,
      viewerRefused: true,
    });
    expect(issueCoupon).not.toHaveBeenCalled();
  });

  it("記録した送信を指す値を読めなければ、送らずに止める", async () => {
    expect(await sendIssueAction(USER_ID, JSON.parse("{}"))).toMatchObject({
      stop: "record-missing",
    });
    expect(issueCoupon).not.toHaveBeenCalled();
  });

  it("記録した内容を発行の内容として読めなければ、送らずに記録を消す", async () => {
    const reserved = await reserve(
      COUPON_ISSUE,
      { ...SCREEN, key: IDEMPOTENCY_KEY },
      { content: [["discountKind", "broken"]], target: null },
    );
    if (reserved.status !== "reserved") throw new Error("記録できませんでした");

    expect(
      await sendIssueAction(USER_ID, { ...SCREEN, ref: reserved.ref, attempt: reserved.attempt }),
    ).toMatchObject({ status: "failed", view: { state: "none" } });
    expect(issueCoupon).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      operation: "issue",
      cause: "Error: 記録した内容を読めません",
    });
  });

  it("送る前に認証が切れていたら、失敗としてログに残さずに入り直しへ送る", async () => {
    issueCoupon.mockImplementation(answering(createAppError(ErrorKind.UNAUTHENTICATED)));

    await expect(issue(issueForm())).rejects.toThrow(
      `NEXT_REDIRECT:${loginPath(ISSUE_SCREEN_PATH)}`,
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it("接続先が認証切れで拒んだら、宛先を読み直さずにこの画面へ戻る入り直しへ送る", async () => {
    issueCoupon.mockImplementation(
      answering(createAppError(ErrorKind.UNAUTHENTICATED), "sent", "refused"),
    );

    await expect(issue(issueForm())).rejects.toThrow(
      `NEXT_REDIRECT:${loginPath(ISSUE_SCREEN_PATH)}`,
    );
    expect(getManagedUser).not.toHaveBeenCalled();
  });

  it("409 で拒まれたら、同じ内容で送り直す案内を競合の分類で返す", async () => {
    issueCoupon.mockImplementation(
      answering(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    const state = await issue(issueForm());

    expect(state).toEqual({
      status: "error",
      kind: ErrorKind.CONFLICT,
      formError: ISSUE_RESEND_CONFLICT_MESSAGE,
    });
  });

  it("接続先がこの画面の欄を名指しして拒んだら、その欄あてに返し、全体の文言は出さない", async () => {
    issueCoupon.mockImplementation(
      answering(rejectedWithDetails(["expiresAt"]), "sent", "refused"),
    );

    const state = await issue(issueForm());

    expect(state).toEqual({
      status: "error",
      kind: ErrorKind.VALIDATION,
      formError: null,
      fieldErrors: {
        expiresAt: ["有効期限は受け付けられませんでした。入力し直してください。"],
      },
    });
  });

  it("名指しにこの画面の欄でない名前が混ざっていたら、読める欄だけを返す", async () => {
    issueCoupon.mockImplementation(
      answering(rejectedWithDetails(["minPurchaseAmount", "discountValue"]), "sent", "refused"),
    );

    const state = await issue(issueForm());

    expect(state).toEqual({
      status: "error",
      kind: ErrorKind.VALIDATION,
      formError: null,
      fieldErrors: {
        minPurchaseAmount: ["最低購入額は受け付けられませんでした。入力し直してください。"],
      },
    });
  });

  it.each([
    { name: "欄を名指しせずに", error: createAppError(ErrorKind.VALIDATION) },
    {
      name: "この画面の欄でない名前だけを名指しして",
      error: rejectedWithDetails(["discount.value"]),
    },
  ])("接続先が$name拒んだら、組み合わせを見直す全体の文言を返す", async ({ error }) => {
    issueCoupon.mockImplementation(answering(error, "sent", "refused"));

    const state = await issue(issueForm());

    expect(state).toEqual({
      status: "error",
      kind: ErrorKind.VALIDATION,
      formError: INVALID_INPUT_MESSAGE,
    });
  });

  it("対象が全商品のまま 404 で拒まれたら、宛先を読み直さずに宛先が失われた文言を返す", async () => {
    issueCoupon.mockImplementation(
      answering(createAppError(ErrorKind.NOT_FOUND), "sent", "refused"),
    );

    const state = await issue(issueForm());

    expect(state).toEqual({
      status: "error",
      kind: ErrorKind.NOT_FOUND,
      formError: null,
      fieldErrors: { userId: [ISSUE_RECIPIENT_LOST_MESSAGE] },
    });
    expect(getManagedUser).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "カテゴリ",
      overrides: CATEGORY_SCOPE,
      fieldErrors: { scopeCategoryId: [ISSUE_SCOPE_CATEGORY_LOST_MESSAGE] },
    },
    {
      name: "商品",
      overrides: { scopeKind: "product", scopeProductId: PRODUCT_ID },
      fieldErrors: { scopeProductId: [ISSUE_SCOPE_PRODUCT_LOST_MESSAGE] },
    },
  ])(
    "対象を$nameに絞って 404 で拒まれ、宛先が残っていれば、その対象の欄へ失われた文言を返す",
    async ({ overrides, fieldErrors }) => {
      issueCoupon.mockImplementation(
        answering(createAppError(ErrorKind.NOT_FOUND), "sent", "refused"),
      );
      getManagedUser.mockResolvedValue({ deletedAt: null });

      const state = await issue(issueForm(overrides));

      expect(state).toEqual({
        status: "error",
        kind: ErrorKind.NOT_FOUND,
        formError: null,
        fieldErrors,
      });
    },
  );

  it("対象を絞って 404 で拒まれたら、送った宛先を 1 回だけ読み直す", async () => {
    issueCoupon.mockImplementation(
      answering(createAppError(ErrorKind.NOT_FOUND), "sent", "refused"),
    );
    getManagedUser.mockResolvedValue({ deletedAt: null });

    await issue(issueForm(CATEGORY_SCOPE));

    expect(getManagedUser).toHaveBeenCalledOnce();
    expect(getManagedUser).toHaveBeenCalledWith(toUserId(USER_ID));
  });

  it("対象を絞って 404 で拒まれ、読み直した宛先が退会済みなら、宛先が失われた文言を返す", async () => {
    issueCoupon.mockImplementation(
      answering(createAppError(ErrorKind.NOT_FOUND), "sent", "refused"),
    );
    getManagedUser.mockResolvedValue({ deletedAt: "2026-10-01T00:00:00.000Z" });

    const state = await issue(issueForm(CATEGORY_SCOPE));

    expect(state).toEqual({
      status: "error",
      kind: ErrorKind.NOT_FOUND,
      formError: null,
      fieldErrors: { userId: [ISSUE_RECIPIENT_LOST_MESSAGE] },
    });
  });

  it("対象を絞って 404 で拒まれ、読み直した宛先も 404 なら、宛先が失われた文言を返す", async () => {
    issueCoupon.mockImplementation(
      answering(createAppError(ErrorKind.NOT_FOUND), "sent", "refused"),
    );
    getManagedUser.mockRejectedValue(createAppError(ErrorKind.NOT_FOUND));

    const state = await issue(issueForm(CATEGORY_SCOPE));

    expect(state).toEqual({
      status: "error",
      kind: ErrorKind.NOT_FOUND,
      formError: null,
      fieldErrors: { userId: [ISSUE_RECIPIENT_LOST_MESSAGE] },
    });
  });

  it("対象を絞って 404 で拒まれ、読み直しが認証切れで拒まれたら、この画面へ戻る入り直しへ送る", async () => {
    issueCoupon.mockImplementation(
      answering(createAppError(ErrorKind.NOT_FOUND), "sent", "refused"),
    );
    getManagedUser.mockRejectedValue(createAppError(ErrorKind.UNAUTHENTICATED));

    await expect(issue(issueForm(CATEGORY_SCOPE))).rejects.toThrow(
      `NEXT_REDIRECT:${loginPath(ISSUE_SCREEN_PATH)}`,
    );
  });

  it("対象を絞って 404 で拒まれ、読み直しがほかの理由で失敗したら、どちらが失われたか判らない文言を返す", async () => {
    issueCoupon.mockImplementation(
      answering(createAppError(ErrorKind.NOT_FOUND), "sent", "refused"),
    );
    getManagedUser.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE));

    const state = await issue(issueForm(CATEGORY_SCOPE));

    expect(state).toEqual({
      status: "error",
      kind: ErrorKind.NOT_FOUND,
      formError: ISSUE_TARGET_UNKNOWN_MESSAGE,
    });
  });

  it("対象を絞って 404 で拒まれ、読み直しが権限の理由で拒まれたら、どちらが失われたか判らない文言に、ログインの理由の印を付けて返す", async () => {
    issueCoupon.mockImplementation(
      answering(createAppError(ErrorKind.NOT_FOUND), "sent", "refused"),
    );
    getManagedUser.mockRejectedValue(createAppError(ErrorKind.PERMISSION_DENIED));

    expect(await issue(issueForm(CATEGORY_SCOPE))).toMatchObject({
      kind: ErrorKind.NOT_FOUND,
      formError: ISSUE_TARGET_UNKNOWN_MESSAGE,
      viewerRefused: true,
    });
  });

  it("404・409・422 以外の分類で拒まれたら、宛先を読み直さずに分類の既定の文言を返す", async () => {
    issueCoupon.mockImplementation(answering(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    const state = await issue(issueForm());

    expect(state).toEqual({
      status: "error",
      kind: ErrorKind.UNAVAILABLE,
      formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
    });
    expect(getManagedUser).not.toHaveBeenCalled();
  });

  it("分類の無い例外で失敗したら、宛先を読み直さずに internal として返す", async () => {
    issueCoupon.mockImplementation(answering(new Error("unexpected"), "sent"));

    const state = await issue(issueForm());

    expect(state).toEqual({
      status: "error",
      kind: ErrorKind.INTERNAL,
      formError: getDefaultErrorMeta(ErrorKind.INTERNAL).message,
    });
    expect(getManagedUser).not.toHaveBeenCalled();
  });

  it("送る前に止まった最初の発行は、分類を付けずに理由を返し、記録を残さない", async () => {
    issueCoupon.mockImplementation(answering(createAppError(ErrorKind.UNAVAILABLE)));

    expect(await reply(issueForm())).toMatchObject({
      status: "failed",
      state: { formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message, kind: undefined },
      view: { state: "none" },
    });
  });

  it.each([
    { when: "送る前", reports: [], left: "none" },
    { when: "送った後", reports: ["sent"], left: "sent" },
  ] as const)(
    "発行を$whenに Next.js の制御の例外を受けたら、失敗にせずそのまま投げ、送ったものだけを記録に残す",
    async ({ reports, left }) => {
      const control = new Error("NEXT_REDIRECT:/elsewhere");
      issueCoupon.mockImplementation(answering(control, ...reports));

      await expect(reply(issueForm())).rejects.toBe(control);
      expect(warn).not.toHaveBeenCalled();
      expect(await readView(COUPON_ISSUE)).toMatchObject({ view: { state: left } });
    },
  );

  it("送る前に止まった発行は、原因をログに残す", async () => {
    const cause = new Error("接続できません");
    issueCoupon.mockImplementation(answering(createAppError(ErrorKind.UNAVAILABLE, { cause })));

    await reply(issueForm());

    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      operation: "issue",
      cause: "Error: 接続できません",
    });
  });

  it("送って断られた発行は、送る前の失敗としてログに残さない", async () => {
    issueCoupon.mockImplementation(
      answering(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
    );

    await reply(issueForm());

    expect(warn).not.toHaveBeenCalled();
  });

  it("結果の分からない発行の送り直しが送る前に止まったら、分類と記録を残す", async () => {
    const ref = await leaveOpen();
    issueCoupon.mockImplementation(answering(createAppError(ErrorKind.UNAVAILABLE)));

    expect(await reply({ ref })).toMatchObject({
      status: "failed",
      state: { kind: ErrorKind.UNAVAILABLE },
      view: { state: "sent", ref },
    });
  });
});

describe("endIssueAction", () => {
  // ----- 正常系 -----
  it.each([
    ["結果の分からない", ErrorKind.UNAVAILABLE],
    ["同じキーを別の内容に使ったと断られた", ErrorKind.INTERNAL],
  ])("%s発行を終わらせ、次の発行を記録できるようにする", async (_name, kind) => {
    const ref = await leaveOpen(kind);

    expect(await endIssueAction(USER_ID, SCREEN.person, [ref])).toMatchObject({ status: "ended" });
    expect(
      await reserveIssueAction(USER_ID, SCREEN, issueForm({ idempotencyKey: OTHER_KEY })),
    ).toMatchObject({
      status: "reserved",
    });
  });

  // ----- 異常系 -----
  it("画面を開いた後に別の人がログインしていたら、役割を確かめる前に止める", async () => {
    switchPerson();

    expect(await endIssueAction(USER_ID, SCREEN.person, [])).toEqual({
      status: "stopped",
      stop: "person-changed",
      view: null,
    });
    expect(verifySession).not.toHaveBeenCalled();
  });

  it("管理者でなければ、終わらせずに止める", async () => {
    const ref = await leaveOpen();
    verifySession.mockResolvedValue(USER_SESSION);

    expect(await endIssueAction(USER_ID, SCREEN.person, [ref])).toEqual({
      status: "stopped",
      stop: "record-missing",
      view: null,
      viewerRefused: true,
    });

    verifySession.mockResolvedValue(ADMIN_SESSION);
    expect(await reserveIssueAction(USER_ID, SCREEN, { ref })).toMatchObject({
      status: "reserved",
    });
  });
});
