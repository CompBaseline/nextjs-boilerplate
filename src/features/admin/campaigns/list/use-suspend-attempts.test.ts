// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";
import { type CampaignId, toCampaignId } from "@/model/campaign/campaign";

import type { RowActionAnswer } from "../../use-row-action-state";
import type { SuspendCampaignState } from "./form-state";
import { useSuspendAttempts } from "./use-suspend-attempts";

const FIRST = toCampaignId("0195f0c2-0000-7000-8000-0000000000c1");
const SECOND = toCampaignId("0195f0c2-0000-7000-8000-0000000000c2");

const NOTHING_SENT: RowActionAnswer<SuspendCampaignState> = {
  row: null,
  result: idleActionState(),
  outcomeOpen: false,
  label: null,
  order: 0,
};

type Answer = RowActionAnswer<SuspendCampaignState>;

function answerOf(row: CampaignId, result: SuspendCampaignState, order = 1): Answer {
  return { row, result, outcomeOpen: false, label: null, order };
}

function renderAttempts() {
  return renderHook(({ answers }) => useSuspendAttempts(answers), {
    initialProps: { answers: [NOTHING_SENT] as [Answer, ...Answer[]] },
  });
}

function keyOf(result: { current: (id: CampaignId) => string }, id: CampaignId): string {
  let key = "";

  act(() => {
    key = result.current(id);
  });

  return key;
}

describe("useSuspendAttempts", () => {
  // ----- 正常系 -----
  it("同じ行を送る前に選び直しても、同じキーを使う", () => {
    const { result } = renderAttempts();

    expect(keyOf(result, FIRST)).toBe(keyOf(result, FIRST));
  });

  it("別の行には別のキーを使う", () => {
    const { result } = renderAttempts();

    expect(keyOf(result, FIRST)).not.toBe(keyOf(result, SECOND));
  });

  it("結果が定まらない失敗の後に同じ行を選び直すと、同じキーで送り直す", () => {
    const { result, rerender } = renderAttempts();
    const sent = keyOf(result, FIRST);

    rerender({ answers: [answerOf(FIRST, failedActionState({ kind: ErrorKind.UNAVAILABLE }))] });

    expect(keyOf(result, FIRST)).toBe(sent);
  });

  it("停止が成立したら、同じ行の次の送信は新しいキーにする", () => {
    const { result, rerender } = renderAttempts();
    const sent = keyOf(result, FIRST);

    rerender({ answers: [answerOf(FIRST, succeededActionState({ code: "SPRING2026" }))] });

    expect(keyOf(result, FIRST)).not.toBe(sent);
  });

  it("結果が定まった拒否の後は、同じ行の次の送信は新しいキーにする", () => {
    const { result, rerender } = renderAttempts();
    const sent = keyOf(result, FIRST);

    rerender({ answers: [answerOf(FIRST, failedActionState({ kind: ErrorKind.NOT_FOUND }))] });

    expect(keyOf(result, FIRST)).not.toBe(sent);
  });

  it("競合で断られた後は、前の停止が処理中かもしれないので、同じキーで送り直す", () => {
    const { result, rerender } = renderAttempts();
    const sent = keyOf(result, FIRST);

    rerender({ answers: [answerOf(FIRST, failedActionState({ kind: ErrorKind.CONFLICT }))] });

    expect(keyOf(result, FIRST)).toBe(sent);
  });

  it("人が変わって断られても、同じ行の次の送信は同じキーで送る", () => {
    const { result, rerender } = renderAttempts();
    const sent = keyOf(result, FIRST);

    rerender({ answers: [answerOf(FIRST, failedActionState({ kind: ErrorKind.VIEWER_CHANGED }))] });

    expect(keyOf(result, FIRST)).toBe(sent);
  });

  it("別の行に答えた結果では、この行のキーを手放さない", () => {
    const { result, rerender } = renderAttempts();
    const pending = keyOf(result, FIRST);

    keyOf(result, SECOND);
    rerender({ answers: [answerOf(SECOND, succeededActionState({ code: "SUMMER2026" }))] });

    expect(keyOf(result, FIRST)).toBe(pending);
  });

  it("2 行の結果がまとめて届いたら、成立したどちらの行も、次の送信を新しいキーにする", () => {
    const { result, rerender } = renderAttempts();
    const first = keyOf(result, FIRST);
    const second = keyOf(result, SECOND);

    rerender({
      answers: [
        answerOf(SECOND, succeededActionState({ code: "SUMMER2026" }), 2),
        answerOf(FIRST, succeededActionState({ code: "SPRING2026" }), 1),
      ],
    });

    expect(keyOf(result, FIRST)).not.toBe(first);
    expect(keyOf(result, SECOND)).not.toBe(second);
  });

  it("前に見た成立が残っていても、その後に選び直した行のキーは手放さない", () => {
    const { result, rerender } = renderAttempts();
    const succeeded = answerOf(FIRST, succeededActionState({ code: "SPRING2026" }), 1);

    keyOf(result, FIRST);
    rerender({ answers: [succeeded] });
    const chosenAgain = keyOf(result, FIRST);
    rerender({
      answers: [answerOf(SECOND, succeededActionState({ code: "SUMMER2026" }), 2), succeeded],
    });

    expect(keyOf(result, FIRST)).toBe(chosenAgain);
  });
});
