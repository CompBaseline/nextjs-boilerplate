import { describe, expect, it } from "vitest";

import { createAppError } from "@/errors/app-error";
import { ErrorKind, errorKinds } from "@/errors/error-kind";

import {
  actionStateFromError,
  carryViewerRefusal,
  failedActionState,
  idleActionState,
  isRefusedForViewer,
  isViewerRefusal,
  succeededActionState,
  withoutFailureKind,
} from "./action-state";
import { leavesOutcomeOpen, settlesSubmission } from "./idempotency-key";

const VIEWER_REFUSALS: readonly ErrorKind[] = [
  ErrorKind.UNAUTHENTICATED,
  ErrorKind.PERMISSION_DENIED,
  ErrorKind.VIEWER_CHANGED,
];
const OTHER_KINDS = errorKinds.filter((kind) => !VIEWER_REFUSALS.includes(kind));

describe("isViewerRefusal", () => {
  it.each(VIEWER_REFUSALS)("%s は、誰がログインしているかを理由に断られたとする", (kind) => {
    expect(isViewerRefusal(kind)).toBe(true);
  });

  it.each([undefined, ...OTHER_KINDS])("%s は、そうとしない", (kind) => {
    expect(isViewerRefusal(kind)).toBe(false);
  });
});

describe("idleActionState", () => {
  // ----- 正常系 -----
  it("送信前を表す状態を返す", () => {
    expect(idleActionState()).toEqual({ status: "idle" });
  });
});

describe("succeededActionState", () => {
  // ----- 正常系 -----
  it("渡した値を成功の状態に載せる", () => {
    expect(succeededActionState({ id: "u-1" })).toEqual({
      status: "success",
      value: { id: "u-1" },
    });
  });

  it("値が undefined でも成功として扱う", () => {
    expect(succeededActionState(undefined)).toEqual({ status: "success", value: undefined });
  });
});

describe("failedActionState", () => {
  // ----- 正常系 -----
  it("引数を省略したときフォーム全体の文言を null にする", () => {
    expect(failedActionState()).toEqual({
      status: "error",
      formError: null,
      fieldErrors: undefined,
    });
  });

  it("フォーム全体の文言を渡すとそのまま載せる", () => {
    expect(failedActionState({ formError: "保存できませんでした。" })).toEqual({
      status: "error",
      formError: "保存できませんでした。",
      fieldErrors: undefined,
    });
  });

  it("フォーム全体の文言に null を渡しても null のままにする", () => {
    expect(failedActionState({ formError: null })).toMatchObject({ formError: null });
  });

  it("項目ごとの文言を渡すと項目名をキーにして保つ", () => {
    const state = failedActionState<never, "email">({
      fieldErrors: { email: ["メールアドレスの形式が正しくありません。"] },
    });

    expect(state).toEqual({
      status: "error",
      formError: null,
      fieldErrors: { email: ["メールアドレスの形式が正しくありません。"] },
    });
  });

  it("1 つの項目に複数の文言を渡してもすべて残す", () => {
    const state = failedActionState<never, "phone">({
      fieldErrors: { phone: ["電話番号を入力してください。", "10〜15 桁で入力してください。"] },
    });

    expect(state.status === "error" && state.fieldErrors?.phone).toHaveLength(2);
  });
});

describe("isRefusedForViewer", () => {
  it.each(VIEWER_REFUSALS)("%s の失敗には印が付き、分類を外しても残る", (kind) => {
    const state = failedActionState({ kind });

    expect(isRefusedForViewer(state)).toBe(true);
    expect(isRefusedForViewer(withoutFailureKind(state))).toBe(true);
  });

  it.each([
    idleActionState(),
    succeededActionState("値"),
    failedActionState(),
    ...OTHER_KINDS.map((kind) => failedActionState({ kind })),
  ])("ほかの結果 %j には印が無い", (state) => {
    expect(isRefusedForViewer(state)).toBe(false);
  });

  it("印は、断られたことのほかに何も載せない", () => {
    expect(failedActionState({ kind: ErrorKind.VIEWER_CHANGED })).toEqual({
      status: "error",
      formError: null,
      kind: ErrorKind.VIEWER_CHANGED,
      viewerRefused: true,
    });
  });
});

describe("carryViewerRefusal", () => {
  const refused = failedActionState({ kind: ErrorKind.VIEWER_CHANGED });
  const unclear = failedActionState({ formError: "不明", kind: ErrorKind.INTERNAL });

  it("印だけを移し、文言と分類は移す先のままにする", () => {
    expect(carryViewerRefusal(refused, unclear)).toEqual({ ...unclear, viewerRefused: true });
  });

  it.each([
    { title: "元に印が無ければ", from: unclear, to: unclear },
    { title: "移す先が失敗でなければ", from: refused, to: idleActionState() },
  ])("$title、移す先をそのまま返す", ({ from, to }) => {
    expect(carryViewerRefusal(from, to)).toBe(to);
  });

  it.each(
    (["state-conflict", "in-progress", "in-progress-on-resend"] as const).flatMap((conflict) =>
      [false, true].flatMap((resent) =>
        [undefined, ...errorKinds].map((kind) => ({ conflict, resent, kind })),
      ),
    ),
  )(
    "印は、鍵と結果が分からないことの判断を変えない（$kind、$conflict、送り直し: $resent）",
    ({ conflict, resent, kind }) => {
      const unmarked = { status: "error", formError: null, kind } as const;
      const marked = carryViewerRefusal(refused, unmarked);

      expect(isRefusedForViewer(marked)).toBe(true);
      expect(settlesSubmission(marked, conflict, resent)).toBe(
        settlesSubmission(unmarked, conflict, resent),
      );
      expect(leavesOutcomeOpen(marked, conflict, resent)).toBe(
        leavesOutcomeOpen(unmarked, conflict, resent),
      );
    },
  );
});

describe("actionStateFromError", () => {
  // ----- 正常系 -----
  it("分類の付いたエラーはカタログの文言を載せた失敗にする", () => {
    expect(actionStateFromError(createAppError(ErrorKind.CONFLICT))).toEqual({
      status: "error",
      formError: "現在の状態ではこの操作を実行できません。",
      fieldErrors: undefined,
      kind: ErrorKind.CONFLICT,
    });
  });

  it("何が起きたかの分類も載せる。画面が文言ではなく分類で出し分けるため", () => {
    const state = actionStateFromError(createAppError(ErrorKind.CONFLICT));

    expect(state.status === "error" && state.kind).toBe(ErrorKind.CONFLICT);
  });

  it("分類が cause の先にあっても辿って文言を決める", () => {
    const wrapped = new Error("upstream", {
      cause: createAppError(ErrorKind.PERMISSION_DENIED),
    });

    expect(actionStateFromError(wrapped)).toMatchObject({
      formError: "この操作を実行する権限がありません。",
    });
  });

  it("文言を渡したら、分類はそのままに、その文言を載せる", () => {
    expect(actionStateFromError(createAppError(ErrorKind.CONFLICT), "確かめてください")).toEqual({
      status: "error",
      formError: "確かめてください",
      fieldErrors: undefined,
      kind: ErrorKind.CONFLICT,
    });
  });

  // ----- 異常系 -----
  it("分類の付いていないエラーは internal の文言にする", () => {
    expect(actionStateFromError(new Error("boom"))).toEqual({
      status: "error",
      formError: "問題が発生しました。時間をおいて再試行してください。",
      fieldErrors: undefined,
      kind: ErrorKind.INTERNAL,
    });
  });

  it("Error ですらない値を渡しても文言のある失敗を返す", () => {
    expect(actionStateFromError("boom")).toMatchObject({
      status: "error",
      formError: "問題が発生しました。時間をおいて再試行してください。",
    });
  });
});

describe("withoutFailureKind", () => {
  it("失敗から分類だけを外し、文言と項目の誤りを残す", () => {
    const failed = failedActionState({
      formError: "失敗しました",
      fieldErrors: { name: ["空です"] },
      kind: ErrorKind.UNAVAILABLE,
    });

    expect(withoutFailureKind(failed)).toEqual({ ...failed, kind: undefined });
  });

  it.each([idleActionState(), succeededActionState("値")])(
    "失敗でない $status はそのまま返す",
    (state) => {
      expect(withoutFailureKind(state)).toBe(state);
    },
  );
});
