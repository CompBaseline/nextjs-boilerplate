import { beforeEach, describe, expect, it, vi } from "vitest";
import { attempting } from "@/adapters/server/http/submission-tally.fixture";
import { createAppError } from "@/errors/app-error";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { idleActionState } from "@/model/action-state";
import { hasOpenSubmission } from "@/model/open-submission";
import { VIEWER_FIELD } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { cancelMyPurchase, payMyPurchase, redirect, refresh } = vi.hoisted(() => ({
  cancelMyPurchase: vi.fn(),
  payMyPurchase: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  refresh: vi.fn(),
}));

vi.mock("next/cache", () => ({ refresh }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/adapters/server/api/purchases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/server/api/purchases")>()),
  cancelMyPurchase,
  payMyPurchase,
}));

import { cancelPurchaseAction, payPurchaseAction } from "./actions";
import {
  CANCEL_CONFLICT_MESSAGE,
  PAY_CONFLICT_MESSAGE,
  TRANSITION_TARGET_LOST_MESSAGE,
} from "./form-state";

const PURCHASE_CODE = "0195f0c2-0000-7000-9000-000000000001";

/**
 * 形の上で通る最小の入力。
 *
 * @param purchaseCode - 対象の購入コード。空文字を渡すと未指定を模す。
 * @returns 遷移の送信に使う FormData。
 */
function transitionForm(purchaseCode: string = PURCHASE_CODE): FormData {
  const form = new FormData();
  form.append(VIEWER_FIELD, SCREEN_PERSON.reference);

  if (purchaseCode !== "") form.append("purchaseCode", purchaseCode);

  return form;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("cancelPurchaseAction", () => {
  // ----- 正常系 -----
  it("受け取った購入コードの購入を取り消す", async () => {
    await cancelPurchaseAction(idleActionState(), transitionForm());

    expect(cancelMyPurchase).toHaveBeenCalledWith(
      SCREEN_PERSON,
      PURCHASE_CODE,
      expect.any(Function),
    );
  });

  it("成立したら、その購入の詳細を取り直させる", async () => {
    const state = await cancelPurchaseAction(idleActionState(), transitionForm());

    expect(state.status).toBe("success");
    expect(refresh).toHaveBeenCalledOnce();
  });

  // ----- 異常系 -----
  it("対象が送られてこなければ、取り消しを試みない", async () => {
    const state = await cancelPurchaseAction(idleActionState(), transitionForm(""));

    expect(state).toMatchObject({ status: "error", formError: TRANSITION_TARGET_LOST_MESSAGE });
    expect(cancelMyPurchase).not.toHaveBeenCalled();
  });

  it("状況で拒まれたことを、取り消し専用の文言で伝える", async () => {
    cancelMyPurchase.mockRejectedValueOnce(createAppError(ErrorKind.CONFLICT));

    const state = await cancelPurchaseAction(idleActionState(), transitionForm());

    expect(state).toMatchObject({
      status: "error",
      formError: CANCEL_CONFLICT_MESSAGE,
      kind: ErrorKind.CONFLICT,
    });
  });

  it("それ以外の失敗は分類ごとの既定の文言で伝える", async () => {
    cancelMyPurchase.mockRejectedValueOnce(createAppError(ErrorKind.UNAVAILABLE));

    const state = await cancelPurchaseAction(idleActionState(), transitionForm());

    expect(state).toMatchObject({
      status: "error",
      kind: ErrorKind.UNAVAILABLE,
      formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
    });
  });

  it("認証が切れていたら、その購入の詳細へ戻る入り直しへ送る", async () => {
    cancelMyPurchase.mockRejectedValueOnce(createAppError(ErrorKind.UNAUTHENTICATED));

    await expect(cancelPurchaseAction(idleActionState(), transitionForm())).rejects.toThrow(
      `NEXT_REDIRECT:/login?returnUrl=%2Fpurchases%2F${PURCHASE_CODE}`,
    );
    expect(redirect).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("失敗したときは取り直させない", async () => {
    cancelMyPurchase.mockRejectedValueOnce(createAppError(ErrorKind.CONFLICT));

    await cancelPurchaseAction(idleActionState(), transitionForm());

    expect(refresh).not.toHaveBeenCalled();
  });

  it("結果の分からない送信を対象の購入に残し、次の送信が断られても残す", async () => {
    cancelMyPurchase
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(
        attempting(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
      );

    const open = await cancelPurchaseAction(idleActionState(), transitionForm());
    const state = await cancelPurchaseAction(open, transitionForm());

    expect(hasOpenSubmission(open, SCREEN_PERSON.reference, PURCHASE_CODE)).toBe(true);
    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PURCHASE_CODE)).toBe(true);
  });

  it("初めての送信が断られたら、結果の分からないものとして残さない", async () => {
    cancelMyPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    const state = await cancelPurchaseAction(idleActionState(), transitionForm());

    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PURCHASE_CODE)).toBe(false);
  });

  it("結果の分からない送信の後に成立したら、残さない", async () => {
    cancelMyPurchase
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(undefined, "sent", "completed"));

    const open = await cancelPurchaseAction(idleActionState(), transitionForm());
    const state = await cancelPurchaseAction(open, transitionForm());

    expect(state.status).toBe("success");
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PURCHASE_CODE)).toBe(false);
  });
});

describe("payPurchaseAction", () => {
  // ----- 正常系 -----
  it("受け取った購入コードの購入を支払う", async () => {
    await payPurchaseAction(idleActionState(), transitionForm());

    expect(payMyPurchase).toHaveBeenCalledWith(SCREEN_PERSON, PURCHASE_CODE, expect.any(Function));
  });

  it("成立したら、その購入の詳細を取り直させる", async () => {
    const state = await payPurchaseAction(idleActionState(), transitionForm());

    expect(state.status).toBe("success");
    expect(refresh).toHaveBeenCalledOnce();
  });

  // ----- 異常系 -----
  it("対象が送られてこなければ、支払いを試みない", async () => {
    const state = await payPurchaseAction(idleActionState(), transitionForm(""));

    expect(state).toMatchObject({ status: "error", formError: TRANSITION_TARGET_LOST_MESSAGE });
    expect(payMyPurchase).not.toHaveBeenCalled();
  });

  it("状況で拒まれたことを、支払い専用の文言で伝える", async () => {
    payMyPurchase.mockRejectedValueOnce(createAppError(ErrorKind.CONFLICT));

    const state = await payPurchaseAction(idleActionState(), transitionForm());

    expect(state).toMatchObject({
      status: "error",
      formError: PAY_CONFLICT_MESSAGE,
      kind: ErrorKind.CONFLICT,
    });
  });

  it("それ以外の失敗は分類ごとの既定の文言で伝える", async () => {
    payMyPurchase.mockRejectedValueOnce(createAppError(ErrorKind.INTERNAL));

    const state = await payPurchaseAction(idleActionState(), transitionForm());

    expect(state).toMatchObject({
      status: "error",
      kind: ErrorKind.INTERNAL,
      formError: getDefaultErrorMeta(ErrorKind.INTERNAL).message,
    });
  });

  it("認証が切れていたら、その購入の詳細へ戻る入り直しへ送る", async () => {
    payMyPurchase.mockRejectedValueOnce(createAppError(ErrorKind.UNAUTHENTICATED));

    await expect(payPurchaseAction(idleActionState(), transitionForm())).rejects.toThrow(
      `NEXT_REDIRECT:/login?returnUrl=%2Fpurchases%2F${PURCHASE_CODE}`,
    );
    expect(redirect).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("結果の分からない送信を対象の購入に残し、次の送信が断られても残す", async () => {
    payMyPurchase
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(
        attempting(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
      );

    const open = await payPurchaseAction(idleActionState(), transitionForm());
    const state = await payPurchaseAction(open, transitionForm());

    expect(hasOpenSubmission(open, SCREEN_PERSON.reference, PURCHASE_CODE)).toBe(true);
    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PURCHASE_CODE)).toBe(true);
  });

  it("初めての送信が断られたら、結果の分からないものとして残さない", async () => {
    payMyPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    const state = await payPurchaseAction(idleActionState(), transitionForm());

    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PURCHASE_CODE)).toBe(false);
  });

  it("結果の分からない送信の後に成立したら、残さない", async () => {
    payMyPurchase
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(undefined, "sent", "completed"));

    const open = await payPurchaseAction(idleActionState(), transitionForm());
    const state = await payPurchaseAction(open, transitionForm());

    expect(state.status).toBe("success");
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PURCHASE_CODE)).toBe(false);
  });
});
