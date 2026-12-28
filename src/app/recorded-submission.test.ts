import { beforeEach, describe, expect, it, vi } from "vitest";

import { ErrorKind } from "@/errors/error-kind";
import { loginPath } from "@/features/auth/facade/paths";
import {
  actionStateFromError,
  failedActionState,
  succeededActionState,
} from "@/model/action-state";

const { endRecord, redirect, reserveResend } = vi.hoisted(() => ({
  endRecord: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  reserveResend: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/adapters/server/submission-record/submission-record", () => ({
  endRecord,
  reserveResend,
}));

import {
  endSubmission,
  readContext,
  readTicket,
  reserveAgain,
  toReserveReply,
  toSendReply,
  UNREADABLE,
} from "./recorded-submission";

const OPERATION = { name: "operation", stopsOutdated: false };
const SCREEN = { person: "person", known: ["a"] };
const TICKET = { ...SCREEN, ref: "ref", attempt: "attempt" };
const RETURN_TO = "/somewhere";
const TO_LOGIN = `NEXT_REDIRECT:${loginPath(RETURN_TO)}`;
const VIEW = { state: "none", marks: [] } as const;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("readContext", () => {
  // ----- 正常系 -----
  it("画面の前提だけを読む", () => {
    expect(readContext({ ...SCREEN, extra: 1 })).toEqual(SCREEN);
  });

  // ----- 異常系 -----
  it.each([[null], [{ person: "person" }], [{ person: "person", known: [1] }]])(
    "%j は読めない",
    (value) => {
      expect(readContext(value)).toBeNull();
    },
  );
});

describe("readTicket", () => {
  // ----- 正常系 -----
  it("記録した送信を指す値を読む", () => {
    expect(readTicket(TICKET)).toEqual(TICKET);
  });

  // ----- 異常系 -----
  it.each([[SCREEN], [{ ...TICKET, attempt: 1 }]])("%j は読めない", (value) => {
    expect(readTicket(value)).toBeNull();
  });
});

describe("toReserveReply", () => {
  // ----- 正常系 -----
  it("記録できた結果を、そのまま返す", () => {
    const reserved = { status: "reserved", ref: "ref", attempt: "attempt" } as const;

    expect(toReserveReply(reserved, RETURN_TO)).toBe(reserved);
  });

  // ----- 異常系 -----
  it("ログインしていなければ、渡した画面へ戻る入り直しへ送る", () => {
    expect(() => toReserveReply({ status: "signed-out" }, RETURN_TO)).toThrow(TO_LOGIN);
  });
});

describe("toSendReply", () => {
  const conflict = failedActionState({ formError: "競合", kind: ErrorKind.CONFLICT });
  const failed = {
    status: "failed",
    value: conflict,
    isOpen: true,
    isResent: false,
    view: VIEW,
  } as const;

  // ----- 正常系 -----
  it("成立した結果を、照合値と証拠を付けて返す", () => {
    const state = succeededActionState("値");

    expect(
      toSendReply(
        { status: "completed", value: state, ref: "ref", proof: "proof" },
        "state-conflict",
        RETURN_TO,
      ),
    ).toEqual({ status: "completed", state, ref: "ref", proof: "proof" });
  });

  it("止めた結果を、そのまま返す", () => {
    expect(toSendReply(UNREADABLE, "state-conflict", RETURN_TO)).toBe(UNREADABLE);
  });

  // ----- 異常系 -----
  it("ログインしていなければ、渡した画面へ戻る入り直しへ送る", () => {
    expect(() => toSendReply({ status: "signed-out" }, "state-conflict", RETURN_TO)).toThrow(
      TO_LOGIN,
    );
  });

  it("成立しなかったと分かっていれば、拒まれた理由を返す", () => {
    expect(toSendReply({ ...failed, isOpen: false }, "state-conflict", RETURN_TO)).toEqual({
      status: "failed",
      state: conflict,
      view: VIEW,
    });
  });

  it("結果の分からない記録が残っていれば、最後の拒否を理由として返さない", () => {
    expect(toSendReply(failed, "state-conflict", RETURN_TO)).toMatchObject({
      state: actionStateFromError(null),
    });
  });

  it("送り直しが入力の誤りで断られても、項目の誤りを返さず、結果が分からないまま記録を残す", () => {
    const refused = failedActionState({
      formError: "入力の誤り",
      fieldErrors: { code: ["使えないコードです"] },
      kind: ErrorKind.VALIDATION,
    });

    expect(
      toSendReply(
        { ...failed, value: refused, isResent: true },
        "in-progress-on-resend",
        RETURN_TO,
      ),
    ).toEqual({ status: "failed", state: actionStateFromError(null), view: VIEW });
  });

  it.each([
    ["処理中の意味しか持たない競合", "in-progress", false],
    ["送り直しで処理中の意味を持つ競合", "in-progress-on-resend", true],
  ] as const)("%sなら、記録が残っていても、その文言を返す", (_, meaning, isResent) => {
    expect(toSendReply({ ...failed, isResent }, meaning, RETURN_TO)).toMatchObject({
      state: conflict,
    });
  });
});

describe("endSubmission", () => {
  // ----- 正常系 -----
  it("画面が見せていた操作を終わらせ、その後の状態を返す", async () => {
    const ended = { status: "ended", view: VIEW };
    endRecord.mockResolvedValue(ended);

    expect(await endSubmission(OPERATION, "person", ["ref"], RETURN_TO)).toBe(ended);
    expect(endRecord).toHaveBeenCalledExactlyOnceWith(OPERATION, "person", ["ref"]);
  });

  // ----- 異常系 -----
  it.each([
    [1, ["ref"]],
    ["person", "ref"],
  ])("人が %j、照合値が %j なら、読めないとして止める", async (person, refs) => {
    expect(await endSubmission(OPERATION, person, refs, RETURN_TO)).toBe(UNREADABLE);
    expect(endRecord).not.toHaveBeenCalled();
  });

  it("ログインしていなければ、渡した画面へ戻る入り直しへ送る", async () => {
    endRecord.mockResolvedValue({ status: "signed-out" });

    await expect(endSubmission(OPERATION, "person", [], RETURN_TO)).rejects.toThrow(TO_LOGIN);
  });
});

describe("reserveAgain", () => {
  // ----- 正常系 -----
  it("画面が見せていた操作を、送り直すために記録する", async () => {
    const reserved = { status: "reserved", ref: "ref", attempt: "attempt" };
    reserveResend.mockResolvedValue(reserved);

    expect(await reserveAgain(OPERATION, SCREEN, { ref: "ref" }, RETURN_TO)).toBe(reserved);
    expect(reserveResend).toHaveBeenCalledExactlyOnceWith(OPERATION, { ...SCREEN, ref: "ref" });
  });

  // ----- 異常系 -----
  it("送り直す操作を読めなければ止める", async () => {
    expect(await reserveAgain(OPERATION, SCREEN, { ref: 1 }, RETURN_TO)).toBe(UNREADABLE);
    expect(reserveResend).not.toHaveBeenCalled();
  });

  it("ログインしていなければ、渡した画面へ戻る入り直しへ送る", async () => {
    reserveResend.mockResolvedValue({ status: "signed-out" });

    await expect(reserveAgain(OPERATION, SCREEN, { ref: "ref" }, RETURN_TO)).rejects.toThrow(
      TO_LOGIN,
    );
  });
});
