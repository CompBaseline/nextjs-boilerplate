// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { startTransition } from "react";
import { describe, expect, it } from "vitest";

import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";
import { type CampaignId, toCampaignId } from "@/model/campaign/campaign";

import { useRowActionState } from "../../use-row-action-state";
import { SUSPEND_CONFLICT, type SuspendCampaignState } from "./form-state";
import { useSuspendAttempts } from "./use-suspend-attempts";

const FIRST = toCampaignId("0195f0c2-0000-7000-8000-0000000000c1");
const SECOND = toCampaignId("0195f0c2-0000-7000-8000-0000000000c2");

/** 停止の送信 1 回分。 */
type Submission = readonly [row: CampaignId, result: SuspendCampaignState];

/**
 * 停止を送る画面と同じ組み合わせで描画する。
 *
 * @returns 試みのキーを返す関数の置き場と、送って結果を届かせる関数
 */
function renderAttempts() {
  const results: SuspendCampaignState[] = [];
  const action = (state: SuspendCampaignState) => Promise.resolve(results.shift() ?? state);
  const { result } = renderHook(() => {
    const [answers, dispatch] = useRowActionState<SuspendCampaignState>(action, idleActionState(), {
      row: "campaignId",
      conflict: SUSPEND_CONFLICT,
    });

    return { dispatch, keyFor: useSuspendAttempts(answers) };
  });

  /** まとめて送り、結果をまとめて届かせる。 */
  const settle = (...submissions: readonly Submission[]) =>
    act(async () => {
      startTransition(() => {
        for (const [row, answer] of submissions) {
          const formData = new FormData();

          formData.set("campaignId", row);
          results.push(answer);
          result.current.dispatch(formData);
        }
      });
    });

  return { result, settle };
}

function keyOf(
  result: { current: { keyFor: (id: CampaignId) => string } },
  id: CampaignId,
): string {
  let key = "";

  act(() => {
    key = result.current.keyFor(id);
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

  it("結果が定まらない失敗の後に同じ行を選び直すと、同じキーで送り直す", async () => {
    const { result, settle } = renderAttempts();
    const sent = keyOf(result, FIRST);

    await settle([FIRST, failedActionState({ kind: ErrorKind.UNAVAILABLE })]);

    expect(keyOf(result, FIRST)).toBe(sent);
  });

  it("停止が成立したら、同じ行の次の送信は新しいキーにする", async () => {
    const { result, settle } = renderAttempts();
    const sent = keyOf(result, FIRST);

    await settle([FIRST, succeededActionState({ code: "SPRING2026" })]);

    expect(keyOf(result, FIRST)).not.toBe(sent);
  });

  it("結果が定まった拒否の後は、同じ行の次の送信は新しいキーにする", async () => {
    const { result, settle } = renderAttempts();
    const sent = keyOf(result, FIRST);

    await settle([FIRST, failedActionState({ kind: ErrorKind.NOT_FOUND })]);

    expect(keyOf(result, FIRST)).not.toBe(sent);
  });

  it("競合で断られた後は、前の停止が処理中かもしれないので、同じキーで送り直す", async () => {
    const { result, settle } = renderAttempts();
    const sent = keyOf(result, FIRST);

    await settle([FIRST, failedActionState({ kind: ErrorKind.CONFLICT })]);

    expect(keyOf(result, FIRST)).toBe(sent);
  });

  it("人が変わって断られても、同じ行の次の送信は同じキーで送る", async () => {
    const { result, settle } = renderAttempts();
    const sent = keyOf(result, FIRST);

    await settle([FIRST, failedActionState({ kind: ErrorKind.VIEWER_CHANGED })]);

    expect(keyOf(result, FIRST)).toBe(sent);
  });

  it("別の行に答えた結果では、この行のキーを手放さない", async () => {
    const { result, settle } = renderAttempts();
    const pending = keyOf(result, FIRST);

    keyOf(result, SECOND);
    await settle([SECOND, succeededActionState({ code: "SUMMER2026" })]);

    expect(keyOf(result, FIRST)).toBe(pending);
  });

  it("2 行の結果がまとめて届いたら、成立したどちらの行も、次の送信を新しいキーにする", async () => {
    const { result, settle } = renderAttempts();
    const first = keyOf(result, FIRST);
    const second = keyOf(result, SECOND);

    await settle(
      [FIRST, succeededActionState({ code: "SPRING2026" })],
      [SECOND, succeededActionState({ code: "SUMMER2026" })],
    );

    expect(keyOf(result, FIRST)).not.toBe(first);
    expect(keyOf(result, SECOND)).not.toBe(second);
  });

  it("同じ行の成立と通信の失敗がまとめて届いても、次の送信は新しいキーにする", async () => {
    const { result, settle } = renderAttempts();
    const sent = keyOf(result, FIRST);

    await settle(
      [FIRST, succeededActionState({ code: "SPRING2026" })],
      [FIRST, failedActionState({ kind: ErrorKind.UNAVAILABLE })],
    );

    expect(keyOf(result, FIRST)).not.toBe(sent);
  });

  it("前に見た成立が残っていても、その後に選び直した行のキーは手放さない", async () => {
    const { result, settle } = renderAttempts();

    keyOf(result, FIRST);
    await settle([FIRST, succeededActionState({ code: "SPRING2026" })]);
    const chosenAgain = keyOf(result, FIRST);
    await settle([SECOND, succeededActionState({ code: "SUMMER2026" })]);

    expect(keyOf(result, FIRST)).toBe(chosenAgain);
  });
});
