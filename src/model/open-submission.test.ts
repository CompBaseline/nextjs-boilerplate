import { describe, expect, it } from "vitest";

import { ErrorKind } from "@/errors/error-kind";

import { type ActionState, failedActionState, succeededActionState } from "./action-state";
import {
  askToCheckFirst,
  carryOpenSubmissions,
  hasOpenSubmission,
  type OpenSubmissionCarrier,
  type SubmissionAnswer,
  type SubmissionConclusion,
} from "./open-submission";
import { VIEWER_FIELD } from "./viewer";

function formOf(viewer: string | null = "person-1"): FormData {
  const form = new FormData();
  if (viewer !== null) form.append(VIEWER_FIELD, viewer);

  return form;
}

function carry(
  previous: unknown,
  answers: readonly SubmissionAnswer[],
  viewer: string | null = "person-1",
): OpenSubmissionCarrier {
  return carryOpenSubmissions(previous, {}, formOf(viewer), answers);
}

function answer(target: string | null, conclusion: SubmissionConclusion): SubmissionAnswer {
  return { target, conclusion };
}

describe("carryOpenSubmissions", () => {
  // ----- 正常系 -----
  it("結果の分からない送信の対象を、結果に載せる", () => {
    const state = carryOpenSubmissions(null, { status: "error" }, formOf(), [answer("a", "open")]);

    expect(state.status).toBe("error");
    expect(hasOpenSubmission(state, "person-1", "a")).toBe(true);
  });

  it.each(["unsent", "completed", "refused"] as const)(
    "結果の分からない送信が 1 つも無く、今回が %s なら、受け取った結果をそのまま返す",
    (conclusion) => {
      const state = { status: "error" };

      expect(carryOpenSubmissions(null, state, formOf(), [answer("a", conclusion)])).toBe(state);
    },
  );

  it.each([
    { conclusion: "unsent", isOpen: true },
    { conclusion: "refused", isOpen: true },
    { conclusion: "open", isOpen: true },
    { conclusion: "completed", isOpen: false },
  ] as const)(
    "結果の分からない対象への次の送信が $conclusion なら、分からないままかは $isOpen",
    ({ conclusion, isOpen }) => {
      const next = carry(carry(null, [answer("a", "open")]), [answer("a", conclusion)]);

      expect(hasOpenSubmission(next, "person-1", "a")).toBe(isOpen);
    },
  );

  it("操作した人の値が複数なら、先頭に付け、どの値の履歴も本人の物として扱う", () => {
    const first = carryOpenSubmissions(null, {}, ["before"], [answer("a", "open")]);
    const kept = carryOpenSubmissions(first, {}, ["now", "before"], [answer("a", "refused")]);
    const moved = carryOpenSubmissions(first, {}, ["now", "before"], [answer("a", "open")]);
    const cleared = carryOpenSubmissions(first, {}, ["now", "before"], [answer("a", "completed")]);

    expect(hasOpenSubmission(kept, "before", "a")).toBe(true);
    expect(hasOpenSubmission(moved, "now", "a")).toBe(true);
    expect(hasOpenSubmission(moved, "before", "a")).toBe(false);
    expect(cleared).toEqual({});
  });

  it("別の対象が成立しても、結果の分からない対象を残す", () => {
    const next = carry(carry(null, [answer("a", "open")]), [answer("b", "completed")]);

    expect(hasOpenSubmission(next, "person-1", "a")).toBe(true);
    expect(hasOpenSubmission(next, "person-1", "b")).toBe(false);
  });

  it("1 回で複数の対象を送ったら、対象ごとに判断する", () => {
    const next = carry(carry(null, [answer("a", "open")]), [
      answer("a", "completed"),
      answer("b", "open"),
      answer("c", "refused"),
    ]);

    expect(["a", "b", "c"].map((target) => hasOpenSubmission(next, "person-1", target))).toEqual([
      false,
      true,
      false,
    ]);
  });

  it("50 件を超えたら、最後に分からなくなったのが古い対象から落とす", () => {
    let state: OpenSubmissionCarrier = {};
    for (let index = 0; index < 50; index += 1) {
      state = carry(state, [answer(`t-${index}`, "open")]);
    }

    state = carry(carry(state, [answer("t-0", "open")]), [answer("t-50", "open")]);

    expect(state.openSubmissions).toHaveLength(50);
    expect(hasOpenSubmission(state, "person-1", "t-0")).toBe(true);
    expect(hasOpenSubmission(state, "person-1", "t-1")).toBe(false);
    expect(hasOpenSubmission(state, "person-1", "t-2")).toBe(true);
    expect(hasOpenSubmission(state, "person-1", "t-50")).toBe(true);
  });

  // ----- 異常系 -----
  it.each([[null], ["壊れた値"], [{ openSubmissions: "a" }], [{ openSubmissions: [1] }]])(
    "前回の結果が %j でも、今回の結果を載せる",
    (previous) => {
      const next = carry(previous, [answer("a", "open")]);

      expect(next.openSubmissions).toHaveLength(1);
      expect(hasOpenSubmission(next, "person-1", "a")).toBe(true);
    },
  );

  it("前回の結果が 50 件を超える履歴を持っていたら、履歴なしとして読む", () => {
    const full = Array.from({ length: 50 }, (_, index) => `t-${index}`);

    expect(carry({ openSubmissions: full }, []).openSubmissions).toEqual(full);
    expect(carry({ openSubmissions: [...full, "t-50"] }, [])).toEqual({});
  });

  it("対象が読めない送信は数えず、前回までの分を残す", () => {
    const next = carry(carry(null, [answer("a", "open")]), [answer(null, "open")]);

    expect(next.openSubmissions).toHaveLength(1);
    expect(hasOpenSubmission(next, "person-1", "a")).toBe(true);
  });

  it("画面を開いた人の値が無い送信は数えない", () => {
    expect(carry(null, [answer("a", "open")], null)).toEqual({});
  });
});

describe("askToCheckFirst", () => {
  const MESSAGE = "先に確かめてください。";

  type AskOptions = {
    readonly isOpen?: boolean;
    readonly target?: string | null;
    readonly viewer?: string | null;
  };

  function ask(
    failure: ActionState<void>,
    { isOpen = true, target = "a", viewer = "person-1" }: AskOptions = {},
  ): ActionState<void> {
    const previous = isOpen ? carry(null, [answer("a", "open")]) : null;
    const state = carryOpenSubmissions(previous, failure, formOf(), []);

    return askToCheckFirst(state, formOf(viewer), target, MESSAGE);
  }

  // ----- 正常系 -----
  it.each([
    ErrorKind.UNAVAILABLE,
    ErrorKind.CANCELED,
    ErrorKind.INTERNAL,
    ErrorKind.TOO_MANY_REQUESTS,
  ])("結果の分からない送信が残る間の %s は、先に確かめる文に替え、分類を残す", (kind) => {
    expect(ask(failedActionState({ formError: "元の文", kind }))).toMatchObject({
      status: "error",
      formError: MESSAGE,
      kind,
    });
  });

  // ----- 異常系 -----
  it.each([ErrorKind.VALIDATION, ErrorKind.UNAVAILABLE, undefined])(
    "分類が %s で項目の誤りだけの失敗には、文を足さない",
    (kind) => {
      const fieldErrors = { name: ["必須です。"] };

      expect(ask(failedActionState({ fieldErrors, kind }))).toMatchObject({
        formError: null,
        fieldErrors,
      });
    },
  );

  it.each([ErrorKind.PERMISSION_DENIED, ErrorKind.NOT_FOUND, undefined])(
    "分類が %s の失敗は、受け取った文を残す",
    (kind) => {
      expect(ask(failedActionState({ formError: "元の文", kind }))).toMatchObject({
        formError: "元の文",
      });
    },
  );

  it.each([
    { label: "結果の分からない送信が残っていなければ", options: { isOpen: false } },
    { label: "対象が読めなければ", options: { target: null } },
    { label: "別の対象なら", options: { target: "b" } },
    { label: "画面を開いた人の値が無ければ", options: { viewer: null } },
    { label: "画面を開いた人が違えば", options: { viewer: "person-2" } },
  ])("$label、文を替えない", ({ options }) => {
    const failure = failedActionState<void>({ formError: "元の文", kind: ErrorKind.UNAVAILABLE });

    expect(ask(failure, options)).toMatchObject({ formError: "元の文" });
  });

  it("失敗でない結果は、そのまま返す", () => {
    const state = succeededActionState<void>(undefined);

    expect(askToCheckFirst(state, formOf(), "a", MESSAGE)).toBe(state);
  });
});

describe("hasOpenSubmission", () => {
  it("載っていない結果では、分からない送信は無い", () => {
    expect(hasOpenSubmission({}, "person-1", "a")).toBe(false);
  });

  it("人が替わったら、前の人の送信では替わらない", () => {
    const state = carry(null, [answer("a", "open")], "person-1");

    expect(hasOpenSubmission(state, "person-2", "a")).toBe(false);
  });

  it("人と対象の区切りをまたいで取り違えない", () => {
    const state = carry(null, [answer('b","c', "open")], "a");

    expect(hasOpenSubmission(state, 'a","b', "c")).toBe(false);
    expect(hasOpenSubmission(state, "a", 'b","c')).toBe(true);
  });
});
