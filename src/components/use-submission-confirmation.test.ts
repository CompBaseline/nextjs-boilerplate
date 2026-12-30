// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  type ActionState,
  failedActionState,
  idleActionState,
  succeededActionState,
} from "@/model/action-state";

import {
  type SubmissionConfirmationOptions,
  useSubmissionConfirmation,
} from "./use-submission-confirmation";

type State = ActionState<null>;

const IDLE: State = idleActionState();
const SUCCEEDED: State = succeededActionState(null);

/** 確認の中に出す失敗。 */
const failure = (): State => failedActionState({ formError: "送れませんでした" });

/** 欄の隣に出す失敗。確認は閉じる。 */
const fieldFailure = (): State => failedActionState({ fieldErrors: { code: ["使えません"] } });

const closes = (result: State) =>
  result.status === "success" ||
  (result.status === "error" && Object.keys(result.fieldErrors ?? {}).length > 0);

type Props = {
  state: State;
  result?: State;
  options?: Partial<SubmissionConfirmationOptions<State>>;
};

function renderConfirmation(initial: State = IDLE) {
  const initialProps: Props = { state: initial };

  return renderHook(
    ({ options, result, state }: Props) =>
      useSubmissionConfirmation({ state, result, closes, ...options }),
    { initialProps },
  );
}

describe("useSubmissionConfirmation", () => {
  // ----- 正常系 -----
  it("初めは閉じていて、開く操作で開き、閉じる操作で閉じる", () => {
    const { result } = renderConfirmation();

    expect(result.current.isOpen).toBe(false);

    act(() => result.current.open());
    expect(result.current.isOpen).toBe(true);

    act(() => result.current.close());
    expect(result.current.isOpen).toBe(false);
  });

  it("成立したら閉じる", () => {
    const { rerender, result } = renderConfirmation();

    act(() => result.current.open());
    rerender({ state: SUCCEEDED });

    expect(result.current.isOpen).toBe(false);
  });

  it("成立した結果は、確認を開き直すと下げる", () => {
    const { rerender, result } = renderConfirmation();

    rerender({ state: SUCCEEDED });
    expect(result.current.isResultDismissed).toBe(false);

    act(() => result.current.open());

    expect(result.current.isResultDismissed).toBe(true);
  });

  it("頼まれれば、結果だけを下げる", () => {
    const { rerender, result } = renderConfirmation();

    rerender({ state: failure() });
    act(() => result.current.dismissResult());

    expect(result.current.isResultDismissed).toBe(true);
    expect(result.current.isOpen).toBe(true);
  });

  it("開いておけない間は、開いていれば閉じる", () => {
    const { rerender, result } = renderConfirmation();

    act(() => result.current.open());
    rerender({ state: IDLE, options: { isBlocked: true } });

    expect(result.current.isOpen).toBe(false);
  });

  // ----- 異常系 -----
  it("確認の中に出す失敗では、開いたままにする", () => {
    const { rerender, result } = renderConfirmation();

    act(() => result.current.open());
    rerender({ state: failure() });

    expect(result.current.isOpen).toBe(true);
    expect(result.current.isResultDismissed).toBe(false);
  });

  it("閉じた後に失敗が届いたら、開き直す", () => {
    const { rerender, result } = renderConfirmation();

    act(() => result.current.open());
    act(() => result.current.close(true));
    rerender({ state: failure() });

    expect(result.current.isOpen).toBe(true);
  });

  it("欄の失敗では閉じ、閉じる操作でも下げず、開き直すと下げる", () => {
    const { rerender, result } = renderConfirmation();

    act(() => result.current.open());
    rerender({ state: fieldFailure() });
    expect(result.current.isOpen).toBe(false);

    act(() => result.current.close());
    expect(result.current.isResultDismissed).toBe(false);

    act(() => result.current.open());
    expect(result.current.isResultDismissed).toBe(true);
  });

  it("失敗を読んで閉じたら、次に開いた確認には出さない", () => {
    const { rerender, result } = renderConfirmation();

    act(() => result.current.open());
    rerender({ state: failure() });
    act(() => result.current.close());
    act(() => result.current.open());

    expect(result.current.isResultDismissed).toBe(true);
  });

  it("読んだ失敗は、画面を離れて閉じたときも下げる", () => {
    const { rerender, result } = renderConfirmation();

    act(() => result.current.open());
    rerender({ state: failure() });
    act(() => result.current.close(true));

    expect(result.current.isResultDismissed).toBe(true);
  });

  it("送り直した後は、前に読んだ失敗を読んだことに数えない", () => {
    const { rerender, result } = renderConfirmation();

    act(() => result.current.open());
    rerender({ state: failure() });
    act(() => result.current.markSent());
    act(() => result.current.close(true));

    expect(result.current.isResultDismissed).toBe(false);
  });

  it.each([
    { situation: "開いておけない間", options: { isBlocked: true } },
    { situation: "開かないと決めた失敗", options: { opensOnFailure: "never" } },
  ] as const)("$situationは、失敗が届いても開かない", ({ options }) => {
    const { rerender, result } = renderConfirmation();

    rerender({ state: failure(), options });

    expect(result.current.isOpen).toBe(false);
  });

  it("いま開くと決めたら、前から残っている失敗で開く。欄の失敗では開かない", () => {
    const state = failure();
    const { rerender, result } = renderConfirmation(state);
    expect(result.current.isOpen).toBe(false);

    rerender({ state, options: { opensOnFailure: "now" } });
    expect(result.current.isOpen).toBe(true);

    const other = renderConfirmation(fieldFailure());
    other.rerender({ state: fieldFailure(), options: { opensOnFailure: "now" } });
    expect(other.result.current.isOpen).toBe(false);
  });

  it("確認の外にも出す失敗は、読んで閉じても下げず、開き直すと下げる", () => {
    const options = { keepsFailure: true };
    const { rerender, result } = renderConfirmation();

    act(() => result.current.open());
    rerender({ state: failure(), options });
    act(() => result.current.close());
    expect(result.current.isResultDismissed).toBe(false);

    act(() => result.current.open());
    expect(result.current.isResultDismissed).toBe(true);
  });

  it("読み替えた結果で閉じるかを決める。欄の失敗を確認の中の失敗へ読み替えたら、閉じない", () => {
    const { rerender, result } = renderConfirmation();

    act(() => result.current.open());
    rerender({ state: fieldFailure(), result: failure() });

    expect(result.current.isOpen).toBe(true);
  });

  it("読み替えた結果だけが作り直されても、閉じた確認を開き直さない", () => {
    const state = failure();
    const { rerender, result } = renderConfirmation();

    rerender({ state, result: failure() });
    act(() => result.current.close());
    rerender({ state, result: failure() });

    expect(result.current.isOpen).toBe(false);
  });
});
