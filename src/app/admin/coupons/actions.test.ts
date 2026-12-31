import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAppError } from "@/errors/app-error";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { withErrorDetails } from "@/errors/error-meta";
import { ADMIN_BULK_ISSUE_PATH } from "@/features/admin/paths";
import { loginPath } from "@/features/auth/facade/paths";
import { SESSION_ROLE, type Session } from "@/model/session";
import type { SubmissionSource } from "@/model/submission-record";
import { OTHER_PERSON } from "@/model/viewer.fixture";

const { bulkIssueCoupons, identifyPerson, redirect, unstable_rethrow, verifySession } = vi.hoisted(
  () => ({
    bulkIssueCoupons: vi.fn(),
    identifyPerson: vi.fn(),
    redirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
    unstable_rethrow: vi.fn((error: unknown) => {
      if (error instanceof Error && error.message.startsWith("NEXT_REDIRECT:")) throw error;
    }),
    verifySession: vi.fn<() => Promise<Session | null>>(),
  }),
);

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));

vi.mock("@/logging/logging.server", () => ({
  getLogger: () => ({ warn }),
  reportQuietly: (task: () => void) => task(),
}));
vi.mock("next/navigation", () => ({ redirect, unstable_rethrow }));
vi.mock("@/adapters/server/auth/session", () => ({ identifyPerson, verifySession }));
vi.mock("@/adapters/server/submission-record/completion-proof", () => ({
  sealProof: () => Promise.resolve("proof"),
}));
vi.mock("@/adapters/server/submission-record/record-cookie", async () => {
  const { recordsInMemory } = await import(
    "@/adapters/server/submission-record/recorded-send.fixture"
  );

  return recordsInMemory();
});
vi.mock("@/adapters/server/api/coupons", () => ({ bulkIssueCoupons }));

import {
  answering,
  forgetRecords,
  recordedReply,
  SCREEN,
  SIGNED_IN,
} from "@/adapters/server/submission-record/recorded-send.fixture";
import { readView, reserve } from "@/adapters/server/submission-record/submission-record";
import { COUPON_BULK_ISSUE } from "@/app/recorded-submission";

import { endBulkIssueAction, reserveBulkIssueAction, sendBulkIssueAction } from "./actions";

const KEY = "0195f0c2-0000-7000-9000-0000000000f1";
const OTHER_KEY = "0195f0c2-0000-7000-9000-0000000000f2";
const USER_SESSION = {
  userId: "0195f0c2-0000-7000-9000-0000000000a1",
  role: SESSION_ROLE.user,
  expiresAt: new Date("2099-01-01T00:00:00Z"),
};
const ADMIN_SESSION = { ...USER_SESSION, role: SESSION_ROLE.admin };

const CATEGORY = {
  scopeKind: "category",
  scopeCategoryId: "0195f0c2-0000-7000-9000-0000000000c1",
  scopeName: "食品",
};

const result = {
  issuedAt: "2026-12-07T03:00:00Z",
  expiresAt: "2030-12-31T23:00:00Z",
  recipientCount: 1204,
  issuedCouponCount: 1204,
};

function form(overrides: Record<string, string | null> = {}) {
  const data = new FormData();
  const values = {
    discountKind: "flat",
    discountValue: "5.00",
    scopeKind: "all",
    expiresAt: "2030-12-31T23:00:00Z",
    confirmed: "bulk-issue-confirmed",
    idempotencyKey: KEY,
    ...overrides,
  };
  for (const [name, value] of Object.entries(values)) if (value !== null) data.set(name, value);
  return data;
}

/** 画面と同じ順に、記録してから送った返事。 */
const reply = (source: SubmissionSource, beforeSend?: () => void) =>
  recordedReply({ reserve: reserveBulkIssueAction, send: sendBulkIssueAction }, source, {
    beforeSend,
  });

/** 記録してから送った結果。止まったなら、その返事。 */
async function issue(source: SubmissionSource) {
  const replied = await reply(source);

  return replied.status === "stopped" ? replied : replied.state;
}

/** 応答の届かない一括発行を 1 つ送り、画面が見せる照合値を返す。 */
async function leaveOpen(
  kind: ErrorKind = ErrorKind.UNAVAILABLE,
  overrides: Parameters<typeof form>[0] = {},
): Promise<string> {
  bulkIssueCoupons.mockImplementationOnce(answering(createAppError(kind), "sent"));
  const replied = await reply(form(overrides));
  if (replied.status !== "failed" || replied.view?.state !== "sent") {
    throw new Error("結果の分からない一括発行が残っていません");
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
  forgetRecords();
  identifyPerson.mockResolvedValue(SIGNED_IN);
  verifySession.mockResolvedValue(ADMIN_SESSION);
  bulkIssueCoupons.mockImplementation(answering(result, "sent", "completed"));
});

describe("reserveBulkIssueAction", () => {
  // ----- 正常系 -----
  it("送らずに、記録した送信を指す値を返す", async () => {
    expect(await reserveBulkIssueAction(SCREEN, form())).toMatchObject({ status: "reserved" });
    expect(bulkIssueCoupons).not.toHaveBeenCalled();
  });

  it("前の一括発行の照合値を渡すと、同じ送信を送り直すために記録する", async () => {
    const ref = await leaveOpen();

    expect(await reserveBulkIssueAction(SCREEN, { ref })).toMatchObject({
      status: "reserved",
      ref,
    });
  });

  it("結果の分からない一括発行を、送った条件と、送るときに出ていた名前と一緒に見せる", async () => {
    await leaveOpen(ErrorKind.UNAVAILABLE, CATEGORY);

    expect(await readView(COUPON_BULK_ISSUE)).toMatchObject({
      view: {
        state: "sent",
        disclosed: {
          content: expect.arrayContaining([["scopeCategoryId", CATEGORY.scopeCategoryId]]),
          labels: [[`category:${CATEGORY.scopeCategoryId}`, "食品"]],
        },
      },
    });
  });

  // ----- 異常系 -----
  it("前の一括発行と同じキーで、違う条件を送ろうとしたら、記録せずに止める", async () => {
    await leaveOpen();

    expect(await reserveBulkIssueAction(SCREEN, form({ discountValue: "50.00" }))).toMatchObject({
      stop: "content-changed",
      view: { state: "sent" },
    });
  });

  it("前の一括発行の条件を読めなければ、同じキーでも照合値でも送り直さない", async () => {
    const broken = await reserve(
      { name: COUPON_BULK_ISSUE.name, stopsOutdated: true },
      { ...SCREEN, key: KEY },
      { content: [["discountKind", "broken"]], target: null },
    );
    if (broken.status !== "reserved") throw new Error("記録できませんでした");

    for (const source of [form(), { ref: broken.ref }]) {
      expect(await reserveBulkIssueAction(SCREEN, source)).toMatchObject({ stop: "unsettled" });
    }
  });

  it("画面を開いた後に別の人がログインしていたら、役割を確かめる前に止める", async () => {
    switchPerson();

    expect(await reserveBulkIssueAction(SCREEN, form())).toEqual({
      status: "stopped",
      stop: "person-changed",
      view: null,
    });
    expect(verifySession).not.toHaveBeenCalled();
  });

  it("画面の前提を読めなければ、記録せずに止める", async () => {
    expect(await reserveBulkIssueAction(JSON.parse("{}"), form())).toMatchObject({
      stop: "record-missing",
    });
  });

  it("結果の分からない一括発行を押し直しても、記録が消えていれば送らずに止める", async () => {
    await leaveOpen();
    forgetRecords();
    bulkIssueCoupons.mockClear();

    expect(
      await recordedReply({ reserve: reserveBulkIssueAction, send: sendBulkIssueAction }, form(), {
        isResend: true,
      }),
    ).toMatchObject({
      status: "stopped",
      stop: "record-missing",
    });
    expect(bulkIssueCoupons).not.toHaveBeenCalled();
  });

  it("前の一括発行の結果が分からないあいだは、新しい一括発行を記録しない", async () => {
    const ref = await leaveOpen();

    expect(await reserveBulkIssueAction(SCREEN, form({ idempotencyKey: OTHER_KEY }))).toMatchObject(
      {
        stop: "unsettled",
        view: { ref },
      },
    );
  });

  it("管理者以外なら発行しない", async () => {
    verifySession.mockResolvedValue(USER_SESSION);
    expect(await issue(form())).toMatchObject({
      status: "error",
      kind: ErrorKind.PERMISSION_DENIED,
    });
    expect(bulkIssueCoupons).not.toHaveBeenCalled();
  });

  it("未認証ならログインへ移す", async () => {
    verifySession.mockResolvedValue(null);
    await expect(issue(form())).rejects.toThrow(
      `NEXT_REDIRECT:${loginPath(ADMIN_BULK_ISSUE_PATH)}`,
    );
    expect(bulkIssueCoupons).not.toHaveBeenCalled();
  });

  it("確認信号がなければ発行しない", async () => {
    expect(await issue(form({ confirmed: null }))).toMatchObject({ status: "error" });
    expect(bulkIssueCoupons).not.toHaveBeenCalled();
  });
});

describe("sendBulkIssueAction", () => {
  // ----- 正常系 -----
  it("管理者の確認後に発行して応答の件数を返す", async () => {
    expect(await issue(form())).toEqual({
      status: "success",
      value: result,
    });
    expect(bulkIssueCoupons).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: { kind: "all" },
        expiresAt: new Date("2030-12-31T23:00:00Z"),
      }),
      expect.objectContaining({ idempotencyKey: KEY }),
    );
  });

  it("前の一括発行を確かめるときは、記録した内容を同じ冪等キーで送る", async () => {
    const ref = await leaveOpen(ErrorKind.UNAVAILABLE, CATEGORY);
    const [first] = bulkIssueCoupons.mock.calls;
    bulkIssueCoupons.mockClear();

    expect(await reply({ ref })).toMatchObject({ status: "completed", ref, proof: "proof" });
    expect(bulkIssueCoupons.mock.calls.map((sent) => sent.slice(0, -1))).toEqual([
      first?.slice(0, -1),
    ]);
    expect(bulkIssueCoupons.mock.lastCall?.at(-1)).toMatchObject({ idempotencyKey: KEY });
    expect(JSON.stringify(first?.slice(0, -1))).not.toContain(CATEGORY.scopeName);
  });

  // ----- 異常系 -----
  it("送る直前の照合で断られたら、送らずに止める", async () => {
    expect(await reply(form(), switchPerson)).toEqual({
      status: "stopped",
      stop: "person-changed",
      view: null,
    });
    expect(bulkIssueCoupons).not.toHaveBeenCalled();
  });

  it("記録した後に管理者でなくなっていれば、送らずに拒み、記録を片付ける", async () => {
    const beforeSend = () => {
      verifySession.mockResolvedValue(USER_SESSION);
    };

    expect(await reply(form(), beforeSend)).toMatchObject({
      status: "failed",
      state: { formError: getDefaultErrorMeta(ErrorKind.PERMISSION_DENIED).message },
      settled: true,
      view: null,
    });
    expect(await readView(COUPON_BULK_ISSUE)).toMatchObject({ view: { state: "none" } });
    expect(bulkIssueCoupons).not.toHaveBeenCalled();
  });

  it("結果の分からない一括発行を押し直したとき、記録した後に管理者でなくなっていれば、片付けた印を付けずに拒む", async () => {
    await leaveOpen();
    bulkIssueCoupons.mockClear();
    const replied = await recordedReply(
      { reserve: reserveBulkIssueAction, send: sendBulkIssueAction },
      form(),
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
    expect(await readView(COUPON_BULK_ISSUE)).toMatchObject({ view: { state: "sent" } });
    expect(bulkIssueCoupons).not.toHaveBeenCalled();
  });

  it("記録した後に管理者でなくなり、記録も無くなっていれば、理由だけを返して止める", async () => {
    const beforeSend = () => {
      verifySession.mockResolvedValue(USER_SESSION);
      forgetRecords();
    };

    expect(await reply(form(), beforeSend)).toEqual({
      status: "stopped",
      stop: "record-missing",
      view: null,
      viewerRefused: true,
    });
    expect(bulkIssueCoupons).not.toHaveBeenCalled();
  });

  it("記録した送信を指す値を読めなければ、送らずに止める", async () => {
    expect(await sendBulkIssueAction(JSON.parse("{}"))).toMatchObject({ stop: "record-missing" });
    expect(bulkIssueCoupons).not.toHaveBeenCalled();
  });

  it("記録した内容を発行の内容として読めなければ、送らずに記録を消す", async () => {
    const reserved = await reserve(
      COUPON_BULK_ISSUE,
      { ...SCREEN, key: KEY },
      { content: [["discountKind", "broken"]], target: null },
    );
    if (reserved.status !== "reserved") throw new Error("記録できませんでした");

    expect(
      await sendBulkIssueAction({ ...SCREEN, ref: reserved.ref, attempt: reserved.attempt }),
    ).toMatchObject({ status: "failed", view: { state: "none" } });
    expect(bulkIssueCoupons).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      operation: "bulk",
      cause: "Error: 記録した内容を読めません",
    });
  });

  it("発行 API が未認証を返したときもログインへ移す", async () => {
    bulkIssueCoupons.mockImplementation(
      answering(createAppError(ErrorKind.UNAUTHENTICATED), "sent", "refused"),
    );
    await expect(issue(form())).rejects.toThrow(
      `NEXT_REDIRECT:${loginPath(ADMIN_BULK_ISSUE_PATH)}`,
    );
  });

  it("409を人数上限の確定した拒否として返す", async () => {
    bulkIssueCoupons.mockImplementation(
      answering(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );
    expect(await issue(form())).toMatchObject({
      status: "error",
      kind: ErrorKind.CONFLICT,
      formError: expect.stringContaining("上限"),
    });
  });

  it("404を対象喪失として返す", async () => {
    bulkIssueCoupons.mockImplementation(
      answering(createAppError(ErrorKind.NOT_FOUND), "sent", "refused"),
    );
    expect(
      await issue(
        form({ scopeKind: "category", scopeCategoryId: "0195f0c2-0000-7000-9000-0000000000c1" }),
      ),
    ).toMatchObject({
      status: "error",
      fieldErrors: { scopeCategoryId: [expect.stringContaining("見つかりません")] },
    });
  });

  it("商品の404は商品欄へ返す", async () => {
    bulkIssueCoupons.mockImplementation(
      answering(createAppError(ErrorKind.NOT_FOUND), "sent", "refused"),
    );
    expect(
      await issue(
        form({ scopeKind: "product", scopeProductId: "0195f0c2-0000-7000-9000-0000000000c2" }),
      ),
    ).toMatchObject({
      status: "error",
      fieldErrors: { scopeProductId: [expect.stringContaining("見つかりません")] },
    });
  });

  it("全商品の404は確認内の全体文言へ返す", async () => {
    bulkIssueCoupons.mockImplementation(
      answering(createAppError(ErrorKind.NOT_FOUND), "sent", "refused"),
    );
    expect(await issue(form())).toMatchObject({
      status: "error",
      formError: expect.stringContaining("見つかりません"),
    });
  });

  it("期限を名指しした422は期限欄へ返す", async () => {
    bulkIssueCoupons.mockImplementation(
      answering(
        createAppError(ErrorKind.VALIDATION, {
          cause: withErrorDetails(new Error("拒否"), ["expiresAt"]),
        }),
        "sent",
        "refused",
      ),
    );
    expect(await issue(form())).toMatchObject({
      status: "error",
      fieldErrors: { expiresAt: [expect.stringContaining("有効期限")] },
    });
  });

  it("欄を名指ししない422は確認内の全体文言へ返す", async () => {
    bulkIssueCoupons.mockImplementation(
      answering(createAppError(ErrorKind.VALIDATION), "sent", "refused"),
    );
    expect(await issue(form())).toMatchObject({
      status: "error",
      formError: expect.stringContaining("入力内容"),
    });
  });

  it("想定外の発行エラーを共通の送信エラーとして返す", async () => {
    bulkIssueCoupons.mockImplementation(answering(createAppError(ErrorKind.UNAVAILABLE), "sent"));
    expect(await issue(form())).toMatchObject({
      status: "error",
      kind: ErrorKind.UNAVAILABLE,
    });
  });

  it("送る前に止まった最初の一括発行は、分類を付けずに理由を返し、記録を残さない", async () => {
    bulkIssueCoupons.mockImplementation(answering(createAppError(ErrorKind.UNAVAILABLE)));

    expect(await reply(form())).toMatchObject({
      status: "failed",
      state: { formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message, kind: undefined },
      view: { state: "none" },
    });
  });

  it.each([
    { when: "送る前", reports: [], left: "none" },
    { when: "送った後", reports: ["sent"], left: "sent" },
  ] as const)(
    "一括発行を$whenに Next.js の制御の例外を受けたら、失敗にせずそのまま投げ、送ったものだけを記録に残す",
    async ({ reports, left }) => {
      const control = new Error("NEXT_REDIRECT:/elsewhere");
      bulkIssueCoupons.mockImplementation(answering(control, ...reports));

      await expect(reply(form())).rejects.toBe(control);
      expect(warn).not.toHaveBeenCalled();
      expect(await readView(COUPON_BULK_ISSUE)).toMatchObject({ view: { state: left } });
    },
  );

  it("送る前に止まった一括発行は、原因をログに残す", async () => {
    const cause = new Error("接続できません");
    bulkIssueCoupons.mockImplementation(
      answering(createAppError(ErrorKind.UNAVAILABLE, { cause })),
    );

    await reply(form());

    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      operation: "bulk",
      cause: "Error: 接続できません",
    });
  });

  it("送って断られた一括発行は、送る前の失敗としてログに残さない", async () => {
    bulkIssueCoupons.mockImplementation(
      answering(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
    );

    await reply(form());

    expect(warn).not.toHaveBeenCalled();
  });

  it("結果の分からない一括発行の送り直しが送る前に止まったら、分類と記録を残す", async () => {
    const ref = await leaveOpen();
    bulkIssueCoupons.mockImplementation(answering(createAppError(ErrorKind.UNAVAILABLE)));

    expect(await reply({ ref })).toMatchObject({
      status: "failed",
      state: { kind: ErrorKind.UNAVAILABLE },
      view: { state: "sent", ref },
    });
  });
});

describe("endBulkIssueAction", () => {
  // ----- 正常系 -----
  it.each([
    ["結果の分からない", ErrorKind.UNAVAILABLE],
    ["同じキーを別の内容に使ったと断られた", ErrorKind.INTERNAL],
  ])("%s一括発行を終わらせ、次の一括発行を記録できるようにする", async (_name, kind) => {
    const ref = await leaveOpen(kind);

    expect(await endBulkIssueAction(SCREEN.person, [ref])).toMatchObject({ status: "ended" });
    expect(await reserveBulkIssueAction(SCREEN, form({ idempotencyKey: OTHER_KEY }))).toMatchObject(
      {
        status: "reserved",
      },
    );
  });

  // ----- 異常系 -----
  it("画面を開いた後に別の人がログインしていたら、役割を確かめる前に止める", async () => {
    switchPerson();

    expect(await endBulkIssueAction(SCREEN.person, [])).toEqual({
      status: "stopped",
      stop: "person-changed",
      view: null,
    });
    expect(verifySession).not.toHaveBeenCalled();
  });

  it("管理者でなければ、終わらせずに止める", async () => {
    const ref = await leaveOpen();
    verifySession.mockResolvedValue(USER_SESSION);

    expect(await endBulkIssueAction(SCREEN.person, [ref])).toEqual({
      status: "stopped",
      stop: "record-missing",
      view: null,
      viewerRefused: true,
    });

    verifySession.mockResolvedValue(ADMIN_SESSION);
    expect(await reserveBulkIssueAction(SCREEN, { ref })).toMatchObject({ status: "reserved" });
  });
});
