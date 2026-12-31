// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";

import type { RowActionAnswer } from "../../../../use-row-action-state";
import {
  SUSPEND_CONFLICT_MESSAGE,
  SUSPEND_RESEND_CONFLICT_MESSAGE,
  type SuspendCampaignState,
} from "../../form-state";
import { SuspendFeedback } from "./suspend-feedback";

const CODE = "SPRING2026";
const CONFLICT = `${CODE} は${SUSPEND_CONFLICT_MESSAGE}`;
const CONFLICTED: SuspendCampaignState = failedActionState({
  formError: CONFLICT,
  kind: ErrorKind.CONFLICT,
});
const SUCCEEDED: SuspendCampaignState = succeededActionState({ code: CODE });

function answer(
  result: SuspendCampaignState,
  overrides: Partial<RowActionAnswer<SuspendCampaignState>> = {},
): RowActionAnswer<SuspendCampaignState> {
  return {
    label: CODE,
    order: 1,
    outcomeOpen: false,
    result,
    row: "campaign-1",
    settledOrder: 0,
    ...overrides,
  };
}

describe("SuspendFeedback", () => {
  // ----- 出すものが無いとき -----
  it.each([
    { name: "結果が 1 つも無い", answers: [] },
    { name: "まだ送っていない", answers: [answer(idleActionState())] },
    { name: "理由の無い失敗", answers: [answer(failedActionState({}))] },
  ])("$name なら何も出さない", ({ answers }) => {
    const { container } = render(<SuspendFeedback answers={answers} />);

    expect(container).toBeEmptyDOMElement();
  });

  // ----- 成立したとき -----
  it("成立したら、対象のコードと、配ったクーポンは無効にならないことを報せる", () => {
    render(<SuspendFeedback answers={[answer(SUCCEEDED)]} />);

    const alert = within(screen.getByRole("alert"));

    expect(alert.getByText(`${CODE} の配布を停止しました`)).toBeInTheDocument();
    expect(alert.getByText(/すでに配ったクーポンは無効にならず/)).toBeInTheDocument();
  });

  it("成立の報せを、失敗の報せと同じ見た目にしない", () => {
    const { unmount } = render(<SuspendFeedback answers={[answer(SUCCEEDED)]} />);
    const succeeded = screen.getByRole("alert").className;

    unmount();
    render(<SuspendFeedback answers={[answer(CONFLICTED)]} />);

    expect(screen.getByRole("alert").className).not.toBe(succeeded);
  });

  // ----- 失敗したとき -----
  it("拒まれたら、コードを名指す見出しと、理由をそのまま出す", () => {
    render(<SuspendFeedback answers={[answer(CONFLICTED)]} />);

    const alert = within(screen.getByRole("alert"));

    expect(alert.getByText(`${CODE} の配布を停止できませんでした`)).toBeInTheDocument();
    expect(alert.getByText(CONFLICT)).toBeInTheDocument();
  });

  it("結果が分からないあいだは、停止できなかったとは言わず、理由を出す", () => {
    const unknown = failedActionState<{ readonly code: string }>({
      formError: "応答がありません",
      kind: ErrorKind.UNAVAILABLE,
    });

    render(<SuspendFeedback answers={[answer(unknown, { outcomeOpen: true })]} />);

    const alert = within(screen.getByRole("alert"));

    expect(alert.getByText(`${CODE} の停止の結果を確認できませんでした`)).toBeInTheDocument();
    expect(alert.queryByText(/停止できませんでした/)).not.toBeInTheDocument();
    expect(alert.getByText("応答がありません")).toBeInTheDocument();
  });

  it("結果が分からないまま送り直して競合したら、停止済みとは言い切らない", () => {
    render(<SuspendFeedback answers={[answer(CONFLICTED, { outcomeOpen: true })]} />);

    const alert = within(screen.getByRole("alert"));

    expect(alert.getByText(`${CODE} ${SUSPEND_RESEND_CONFLICT_MESSAGE}`)).toBeInTheDocument();
    expect(alert.queryByText(CONFLICT)).not.toBeInTheDocument();
    expect(alert.getByText(`${CODE} の停止の結果を確認できませんでした`)).toBeInTheDocument();
    expect(alert.queryByText(/停止できませんでした/)).not.toBeInTheDocument();
  });

  it("コードの分からない失敗では、名指さない見出しと、返った理由を出す", () => {
    render(<SuspendFeedback answers={[answer(CONFLICTED, { label: null, outcomeOpen: true })]} />);

    const alert = within(screen.getByRole("alert"));

    expect(alert.getByText("配布を停止できませんでした")).toBeInTheDocument();
    expect(alert.getByText(CONFLICT)).toBeInTheDocument();
  });

  // ----- 複数の結果 -----
  it("渡された順に、結果ごとの報せを並べる", () => {
    render(
      <SuspendFeedback
        answers={[answer(SUCCEEDED, { order: 2 }), answer(CONFLICTED, { label: "NEWYEAR2026" })]}
      />,
    );

    const [first, second, ...rest] = screen.getAllByRole("alert");

    expect(first).toHaveTextContent(`${CODE} の配布を停止しました`);
    expect(second).toHaveTextContent("NEWYEAR2026 の配布を停止できませんでした");
    expect(rest).toHaveLength(0);
  });

  it("成立と失敗の報せが a11y 検査を通る", async () => {
    const { container } = render(
      <SuspendFeedback answers={[answer(SUCCEEDED, { order: 2 }), answer(CONFLICTED)]} />,
    );

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
