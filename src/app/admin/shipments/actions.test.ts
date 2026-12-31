import { beforeEach, describe, expect, it, vi } from "vitest";
import { attempting } from "@/adapters/server/http/submission-tally.fixture";
import { createAppError } from "@/errors/app-error";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import {
  DELIVERY_CONFLICT_MESSAGE,
  SHIPMENT_CONFLICT_MESSAGE,
  SHIPMENT_TARGET_LOST_MESSAGE,
  type ShipmentState,
  shipmentSummary,
} from "@/features/admin/shipments/form-state";
import { shipmentCounts } from "@/features/admin/shipments/shipments.fixture";
import { loginPath } from "@/features/auth/facade/paths";
import { idleActionState } from "@/model/action-state";
import { hasOpenSubmission } from "@/model/open-submission";
import { SESSION_ROLE, type Session, type SessionRole } from "@/model/session";
import { type ScreenViewer, VIEWER_FIELD } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const {
  assertViewer,
  deliverPurchase,
  redirect,
  refresh,
  shipPurchase,
  unstable_rethrow,
  verifySession,
} = vi.hoisted(() => ({
  assertViewer: vi.fn<(viewer: ScreenViewer) => Promise<void>>(),
  deliverPurchase: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  refresh: vi.fn(),
  shipPurchase: vi.fn(),
  unstable_rethrow: vi.fn((error: unknown) => {
    if (error instanceof Error && error.message.startsWith("NEXT_REDIRECT:")) {
      throw error;
    }
  }),
  verifySession: vi.fn<() => Promise<Session | null>>(),
}));

vi.mock("next/navigation", () => ({ redirect, unstable_rethrow }));
vi.mock("next/cache", () => ({ refresh }));
vi.mock("@/adapters/server/auth/session", () => ({ verifySession }));
vi.mock("@/adapters/server/auth/viewer", () => ({ assertViewer }));
vi.mock("@/adapters/server/api/purchases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/server/api/purchases")>()),
  deliverPurchase,
  shipPurchase,
}));

import { deliverPurchaseAction, shipPurchasesAction } from "./actions";

const CODES = [
  "0195f0c2-0000-7000-9000-000000000001",
  "0195f0c2-0000-7000-9000-000000000002",
  "0195f0c2-0000-7000-9000-000000000003",
];

const [FIRST_CODE = "", SECOND_CODE = "", THIRD_CODE = ""] = CODES;

/** 役割だけを変えた session。型を通すことで、実フィールドとずれた形が緑にならない。 */
function session(role: SessionRole): Session {
  return {
    userId: "0195f0c2-0000-7000-9000-0000000000a1",
    role,
    expiresAt: new Date("2099-01-01T00:00:00.000Z"),
  };
}

/** 発送する注文を並べた送信。 */
function shipmentForm(purchaseCodes: readonly string[] = CODES): FormData {
  const form = new FormData();
  form.append(VIEWER_FIELD, SCREEN_PERSON.reference);

  for (const purchaseCode of purchaseCodes) {
    form.append("purchaseCode", purchaseCode);
  }

  return form;
}

/**
 * 結果に載った件数を読む。
 *
 * @param state - 発送の結果
 * @returns 成功なら値、失敗なら添えられた件数。注文を扱う前に止まっていれば undefined
 */
function countsOf(state: ShipmentState) {
  return state.status === "success" ? state.value : state.counts;
}

beforeEach(() => {
  vi.clearAllMocks();
  shipPurchase.mockReset();
  shipPurchase.mockImplementation(attempting(undefined, "sent", "completed"));
  deliverPurchase.mockReset();
  assertViewer.mockResolvedValue();
  verifySession.mockResolvedValue(session(SESSION_ROLE.admin));
});

describe("shipPurchasesAction", () => {
  // ----- 正常系 -----
  it("受け取った注文を、届いた順に 1 件ずつ発送する", async () => {
    await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(shipPurchase.mock.calls.map(([, code]) => code)).toEqual(CODES);
  });

  it("通った件数を結果に載せる", async () => {
    const state = await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(state).toMatchObject({ status: "success", value: shipmentCounts({ shipped: 3 }) });
  });

  it("成立したら発送待ちの一覧を取り直させる", async () => {
    await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(refresh).toHaveBeenCalledOnce();
  });

  it("いまの状況で通らなかった注文は数えて先へ進む", async () => {
    shipPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    const state = await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(state).toMatchObject({
      status: "success",
      value: shipmentCounts({ shipped: 2, refused: 1 }),
    });
    expect(shipPurchase).toHaveBeenCalledTimes(3);
  });

  // ----- 異常系 -----
  it("session が無ければ、発送を試みずにこの画面へ戻る入り直しへ送る", async () => {
    verifySession.mockResolvedValue(null);

    await expect(shipPurchasesAction(idleActionState(), shipmentForm())).rejects.toThrow(
      `NEXT_REDIRECT:${loginPath("/admin/shipments")}`,
    );
    expect(shipPurchase).not.toHaveBeenCalled();
  });

  it("役割が足りない主体の要求を、発送を試みる前に止める", async () => {
    verifySession.mockResolvedValue(session(SESSION_ROLE.user));

    const state = await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
    expect(shipPurchase).not.toHaveBeenCalled();
  });

  it("対象が送られてこなければ、発送を試みない", async () => {
    const state = await shipPurchasesAction(idleActionState(), shipmentForm([]));

    expect(state).toMatchObject({ status: "error", formError: SHIPMENT_TARGET_LOST_MESSAGE });
    expect(shipPurchase).not.toHaveBeenCalled();
  });

  it("注文として読めない値は、発送の対象にしない", async () => {
    const form = new FormData();
    form.append(VIEWER_FIELD, SCREEN_PERSON.reference);
    form.append("purchaseCode", "");
    form.append("purchaseCode", new File([], "note.txt"));
    form.append("purchaseCode", FIRST_CODE);

    await shipPurchasesAction(idleActionState(), form);

    expect(shipPurchase.mock.calls.map(([, code]) => code)).toEqual([FIRST_CODE]);
  });

  it("1 件も通らなければ失敗として返す", async () => {
    shipPurchase.mockImplementation(
      attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    const state = await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(state).toMatchObject({
      status: "error",
      formError: SHIPMENT_CONFLICT_MESSAGE,
      kind: ErrorKind.CONFLICT,
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("競合以外の失敗では、残りを送らずに止める", async () => {
    shipPurchase.mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    const state = await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.UNAVAILABLE });
    expect(shipPurchase).toHaveBeenCalledTimes(1);
  });

  it("途中で打ち切っても、そこまでに通った発送を一覧へ反映させる", async () => {
    shipPurchase.mockImplementationOnce(attempting(undefined, "sent", "completed"));
    shipPurchase.mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(shipPurchase).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("接続先が認証切れで拒んだら、そこまでの発送を反映させたうえで、この画面へ戻る入り直しへ送る", async () => {
    shipPurchase.mockImplementationOnce(attempting(undefined, "sent", "completed"));
    shipPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAUTHENTICATED), "sent", "refused"),
    );

    await expect(shipPurchasesAction(idleActionState(), shipmentForm())).rejects.toThrow(
      `NEXT_REDIRECT:${loginPath("/admin/shipments")}`,
    );
    expect(shipPurchase).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("途中で画面を開いた人が変わったら、そこまでの発送を反映させ、残りを送らずに変わったことを返す", async () => {
    shipPurchase.mockImplementationOnce(attempting(undefined, "sent", "completed"));
    shipPurchase.mockImplementationOnce(attempting(createAppError(ErrorKind.VIEWER_CHANGED)));

    const state = await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.VIEWER_CHANGED });
    expect(shipPurchase.mock.calls.map(([viewer]) => viewer)).toEqual([
      SCREEN_PERSON,
      SCREEN_PERSON,
    ]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("1 件も通らず、分からない注文も無く打ち切ったときは取り直させない", async () => {
    shipPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
    );

    await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(refresh).not.toHaveBeenCalled();
  });

  it("1 件も通らずに打ち切っても、分からない注文があれば取り直させる", async () => {
    shipPurchase.mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(refresh).toHaveBeenCalledOnce();
  });

  it.each([
    {
      label: "応答が届かずに止まれば、その注文を分からない、残りを送っていないに数える",
      kind: ErrorKind.UNAVAILABLE,
      reports: ["sent"] as const,
      expected: { shipped: 1, unknown: 1, unsent: 1 },
    },
    {
      label: "競合以外で断られて止まれば、その注文を通らなかったに数える",
      kind: ErrorKind.PERMISSION_DENIED,
      reports: ["sent", "refused"] as const,
      expected: { shipped: 1, refused: 1, unsent: 1 },
    },
    {
      label: "送る前に止まれば、その注文も送っていないに数える",
      kind: ErrorKind.VIEWER_CHANGED,
      reports: [] as const,
      expected: { shipped: 1, unsent: 2 },
    },
  ])("1 件通った後に、$label", async ({ kind, reports, expected }) => {
    shipPurchase
      .mockImplementationOnce(attempting(undefined, "sent", "completed"))
      .mockImplementationOnce(attempting(createAppError(kind), ...reports));

    const state = await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(state).toMatchObject({
      status: "error",
      kind,
      formError: getDefaultErrorMeta(kind).message,
      counts: shipmentCounts(expected),
    });
  });

  it("競合が返っても、同じ送信の前の試行の結果が分からなければ、分からないに数えて先へ進む", async () => {
    shipPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.CONFLICT), "sent", "sent", "refused"),
    );

    const state = await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(state).toMatchObject({
      status: "success",
      value: shipmentCounts({ shipped: 2, unknown: 1 }),
    });
  });

  it("最後まで送って 1 件も通らず、分からない注文があれば、件数を文にした失敗を返す", async () => {
    shipPurchase
      .mockImplementation(attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"))
      .mockImplementationOnce(
        attempting(createAppError(ErrorKind.CONFLICT), "sent", "sent", "refused"),
      );

    const state = await shipPurchasesAction(idleActionState(), shipmentForm());

    const counts = shipmentCounts({ refused: 2, unknown: 1 });
    expect(state).toMatchObject({ status: "error", counts, formError: shipmentSummary(counts) });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it.each([
    { label: "今回は断られても", codes: [FIRST_CODE], expected: { unknown: 1 } },
    {
      label: "今回は送る前に止まっていても",
      codes: [SECOND_CODE, FIRST_CODE],
      expected: { refused: 1, unknown: 1 },
    },
  ])(
    "前の送信で結果が分からなくなった注文は、$label、分からないに数える",
    async ({ codes, expected }) => {
      shipPurchase
        .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
        .mockImplementationOnce(
          attempting(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
        );

      const open = await shipPurchasesAction(idleActionState(), shipmentForm([FIRST_CODE]));
      refresh.mockClear();
      const state = await shipPurchasesAction(open, shipmentForm(codes));

      expect(countsOf(state)).toEqual(shipmentCounts(expected));
      expect(refresh).toHaveBeenCalledOnce();
    },
  );

  it("前の送信で結果が分からなくなった注文が、今回は送る前に止まっても、分からないに数える", async () => {
    shipPurchase
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(createAppError(ErrorKind.VIEWER_CHANGED)));

    const open = await shipPurchasesAction(idleActionState(), shipmentForm([FIRST_CODE]));
    shipPurchase.mockClear();
    const state = await shipPurchasesAction(open, shipmentForm([FIRST_CODE, SECOND_CODE]));

    expect(countsOf(state)).toEqual(shipmentCounts({ unknown: 1, unsent: 1 }));
    expect(shipPurchase).toHaveBeenCalledOnce();
  });

  it("履歴が上限まで埋まっていて新しく分からない注文が増えても、前から分からない注文を数え落とさない", async () => {
    const codes = Array.from({ length: 50 }, (_, index) => `code-${index}`);
    shipPurchase.mockImplementation(
      attempting(createAppError(ErrorKind.CONFLICT), "sent", "sent", "refused"),
    );
    const open = await shipPurchasesAction(idleActionState(), shipmentForm(codes));
    shipPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    const next = await shipPurchasesAction(open, shipmentForm(["code-0", "code-50"]));

    expect(countsOf(next)).toEqual(shipmentCounts({ unknown: 2 }));
  });

  it("同じ注文が重ねて届いても、1 回だけ送り、1 件に数える", async () => {
    const state = await shipPurchasesAction(
      idleActionState(),
      shipmentForm([FIRST_CODE, SECOND_CODE, FIRST_CODE]),
    );

    expect(shipPurchase.mock.calls.map(([, code]) => code)).toEqual([FIRST_CODE, SECOND_CODE]);
    expect(countsOf(state)).toEqual(shipmentCounts({ shipped: 2 }));
  });

  it("前の送信で結果が分からなくなった注文が今回成立したら、発送したに数える", async () => {
    shipPurchase.mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    const open = await shipPurchasesAction(idleActionState(), shipmentForm([FIRST_CODE]));
    const state = await shipPurchasesAction(open, shipmentForm());

    expect(countsOf(state)).toEqual(shipmentCounts({ shipped: 3 }));
  });

  describe("送ろうとした注文の数と、4 つの件数の合計", () => {
    const ANSWERS = {
      成立: attempting(undefined, "sent", "completed"),
      競合: attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
      応答なし: attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"),
      権限なし: attempting(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
      送信前: attempting(createAppError(ErrorKind.VIEWER_CHANGED)),
    };
    const kinds = ["成立", "競合", "応答なし", "権限なし", "送信前"] as const;
    const cases = kinds.flatMap((first) =>
      kinds.flatMap((second) =>
        kinds.flatMap((third) =>
          [false, true].map((isOpen) => ({
            answers: [first, second, third],
            isOpen,
            label: `${first}・${second}・${third}${isOpen ? "（前の送信で 3 件目が不明）" : ""}`,
          })),
        ),
      ),
    );

    it.each(cases)("$label でも一致する", async ({ answers, isOpen }) => {
      if (isOpen) shipPurchase.mockImplementationOnce(ANSWERS.応答なし);
      const previous: ShipmentState = isOpen
        ? await shipPurchasesAction(idleActionState(), shipmentForm([THIRD_CODE]))
        : idleActionState();
      for (const answer of answers) shipPurchase.mockImplementationOnce(ANSWERS[answer]);

      const codes = [...CODES, "0195f0c2-0000-7000-9000-000000000004"];

      const counts = countsOf(await shipPurchasesAction(previous, shipmentForm(codes)));

      if (counts === undefined) throw new Error("件数が載っていません");
      expect(counts.shipped + counts.refused + counts.unknown + counts.unsent).toBe(codes.length);
    });
  });

  it("画面を開いた人が変わっていたら、送らずに、変わったことを返す", async () => {
    assertViewer.mockRejectedValue(createAppError(ErrorKind.VIEWER_CHANGED));

    const state = await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(assertViewer).toHaveBeenCalledWith(SCREEN_PERSON);
    expect(state).toMatchObject({ status: "error", kind: ErrorKind.VIEWER_CHANGED });
    expect(shipPurchase).not.toHaveBeenCalled();
  });

  it("応答の届かない送信を、その対象の結果が分からないものとして返す", async () => {
    shipPurchase.mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    const state = await shipPurchasesAction(idleActionState(), shipmentForm([FIRST_CODE]));

    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, FIRST_CODE)).toBe(true);
  });

  it.each([
    { label: "断られた送信", reports: ["sent", "refused"] as const },
    { label: "送る前に止まった送信", reports: [] as const },
  ])("$labelは、結果が分からないものとして返さない", async ({ reports }) => {
    shipPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAVAILABLE), ...reports),
    );

    const state = await shipPurchasesAction(idleActionState(), shipmentForm([FIRST_CODE]));

    expect(state).toMatchObject({ status: "error" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, FIRST_CODE)).toBe(false);
  });

  it("結果の分からない送信が残る対象は、次の送信が断られても残す", async () => {
    shipPurchase
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(
        attempting(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
      );

    const open = await shipPurchasesAction(idleActionState(), shipmentForm([FIRST_CODE]));
    const state = await shipPurchasesAction(open, shipmentForm([FIRST_CODE]));

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, FIRST_CODE)).toBe(true);
  });

  it("結果の分からない送信が残る対象は、成立したら残さない", async () => {
    shipPurchase
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(undefined, "sent", "completed"));

    const open = await shipPurchasesAction(idleActionState(), shipmentForm([FIRST_CODE]));
    const state = await shipPurchasesAction(open, shipmentForm([FIRST_CODE]));

    expect(state).toMatchObject({ status: "success" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, FIRST_CODE)).toBe(false);
  });

  it("一部が通った後に応答が失われたら、その注文だけを結果が分からないものとして返す", async () => {
    shipPurchase
      .mockImplementationOnce(attempting(undefined, "sent", "completed"))
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    const state = await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(state.handledCodes).toEqual([FIRST_CODE, SECOND_CODE]);
    expect(CODES.map((code) => hasOpenSubmission(state, SCREEN_PERSON.reference, code))).toEqual([
      false,
      true,
      false,
    ]);
  });

  it("送る前に止まった注文を、結果が分からないものとして返さない", async () => {
    shipPurchase
      .mockImplementationOnce(attempting(undefined, "sent", "completed"))
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE)));

    const state = await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(state.handledCodes).toEqual([FIRST_CODE, SECOND_CODE]);
    expect(state.openSubmissions ?? []).toEqual([]);
  });

  it("前に結果が分からなかった注文が断られ、別の注文の応答が失われたら、両方を返す", async () => {
    shipPurchase
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"))
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    const open = await shipPurchasesAction(idleActionState(), shipmentForm());
    const state = await shipPurchasesAction(open, shipmentForm());

    expect(CODES.map((code) => hasOpenSubmission(state, SCREEN_PERSON.reference, code))).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("断られた注文の次も扱い、扱ったすべての注文を返す", async () => {
    shipPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    const state = await shipPurchasesAction(idleActionState(), shipmentForm());

    expect(state).toMatchObject({
      status: "success",
      handledCodes: [FIRST_CODE, SECOND_CODE, THIRD_CODE],
    });
  });
});

describe("deliverPurchaseAction", () => {
  // ----- 正常系 -----
  it("受け取った注文 1 件を配達済みにする", async () => {
    const state = await deliverPurchaseAction(idleActionState(), shipmentForm([FIRST_CODE]));

    expect(deliverPurchase).toHaveBeenCalledExactlyOnceWith(
      SCREEN_PERSON,
      FIRST_CODE,
      expect.any(Function),
    );
    expect(state).toMatchObject({ status: "success", value: { purchaseCode: FIRST_CODE } });
  });

  it("通ったら一覧を取り直させる", async () => {
    await deliverPurchaseAction(idleActionState(), shipmentForm([FIRST_CODE]));

    expect(refresh).toHaveBeenCalledOnce();
  });

  it("複数並んでいても、先頭の 1 件だけを送る", async () => {
    await deliverPurchaseAction(idleActionState(), shipmentForm());

    expect(deliverPurchase).toHaveBeenCalledExactlyOnceWith(
      SCREEN_PERSON,
      FIRST_CODE,
      expect.any(Function),
    );
  });

  // ----- 異常系 -----
  it("session が無ければ、要求を送らずにこの画面へ戻る入り直しへ送る", async () => {
    verifySession.mockResolvedValueOnce(null);

    const pending = deliverPurchaseAction(idleActionState(), shipmentForm([FIRST_CODE]));

    await expect(pending).rejects.toThrow(`NEXT_REDIRECT:${loginPath("/admin/shipments")}`);
    expect(deliverPurchase).not.toHaveBeenCalled();
  });

  it("役割が無ければ、要求を送らずに拒む", async () => {
    verifySession.mockResolvedValueOnce(session(SESSION_ROLE.user));

    const state = await deliverPurchaseAction(idleActionState(), shipmentForm([FIRST_CODE]));

    expect(deliverPurchase).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
  });

  it("対象が載っていなければ、開き直すよう伝える", async () => {
    const state = await deliverPurchaseAction(idleActionState(), new FormData());

    expect(deliverPurchase).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error", formError: SHIPMENT_TARGET_LOST_MESSAGE });
  });

  it("いまの状況で通らなければ、この画面の言い方で伝える", async () => {
    deliverPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    const state = await deliverPurchaseAction(idleActionState(), shipmentForm([FIRST_CODE]));

    expect(state).toMatchObject({ status: "error", formError: DELIVERY_CONFLICT_MESSAGE });
  });

  it("接続先が認証切れで拒んだら、取り直させずにこの画面へ戻る入り直しへ送る", async () => {
    deliverPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAUTHENTICATED), "sent", "refused"),
    );

    const pending = deliverPurchaseAction(idleActionState(), shipmentForm([FIRST_CODE]));

    await expect(pending).rejects.toThrow(`NEXT_REDIRECT:${loginPath("/admin/shipments")}`);
    expect(deliverPurchase).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("競合以外の失敗では、一覧を取り直させない", async () => {
    deliverPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"),
    );

    const state = await deliverPurchaseAction(idleActionState(), shipmentForm([FIRST_CODE]));

    expect(refresh).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error", kind: ErrorKind.UNAVAILABLE });
  });

  it("応答の届かない送信を、その対象の結果が分からないものとして返す", async () => {
    deliverPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"),
    );

    const state = await deliverPurchaseAction(idleActionState(), shipmentForm([FIRST_CODE]));

    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, FIRST_CODE)).toBe(true);
  });

  it.each([
    { label: "断られた送信", reports: ["sent", "refused"] as const },
    { label: "送る前に止まった送信", reports: [] as const },
  ])("$labelは、結果が分からないものとして返さない", async ({ reports }) => {
    deliverPurchase.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAVAILABLE), ...reports),
    );

    const state = await deliverPurchaseAction(idleActionState(), shipmentForm([FIRST_CODE]));

    expect(state).toMatchObject({ status: "error" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, FIRST_CODE)).toBe(false);
  });

  it("結果の分からない送信が残る対象は、次の送信が断られても残す", async () => {
    deliverPurchase
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(
        attempting(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
      );

    const open = await deliverPurchaseAction(idleActionState(), shipmentForm([FIRST_CODE]));
    const state = await deliverPurchaseAction(open, shipmentForm([FIRST_CODE]));

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, FIRST_CODE)).toBe(true);
  });

  it("結果の分からない送信が残る対象は、成立したら残さない", async () => {
    deliverPurchase
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(undefined, "sent", "completed"));

    const open = await deliverPurchaseAction(idleActionState(), shipmentForm([FIRST_CODE]));
    const state = await deliverPurchaseAction(open, shipmentForm([FIRST_CODE]));

    expect(state).toMatchObject({ status: "success" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, FIRST_CODE)).toBe(false);
  });

  it("別の注文の失敗で、結果の分からない注文を取り違えない", async () => {
    deliverPurchase
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(createAppError(ErrorKind.CONFLICT), "sent", "refused"));

    const open = await deliverPurchaseAction(idleActionState(), shipmentForm([FIRST_CODE]));
    const state = await deliverPurchaseAction(open, shipmentForm([SECOND_CODE]));

    expect(state.purchaseCode).toBe(SECOND_CODE);
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, SECOND_CODE)).toBe(false);
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, FIRST_CODE)).toBe(true);
  });
});
