// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState } from "@/model/action-state";

import type { CreateCampaignState } from "./form-state";
import { type HeldConfirmationOptions, useHeldConfirmation } from "./use-held-confirmation";

const IDLE: CreateCampaignState = idleActionState();
const REFUSED: CreateCampaignState = failedActionState({
  formError: "受け付けられませんでした。",
  kind: ErrorKind.VALIDATION,
});

type Scene = Partial<HeldConfirmationOptions["held"]> & Pick<HeldConfirmationOptions, "refill">;

const VISIBLE: Scene = { refill: null };
const AWAY: Scene = { isAway: true, refill: null };
const CHECKING: Scene = { isChecking: true, refill: null };
const RESTORED: Scene = { state: REFUSED, refill: "restored" };

function renderConfirmation() {
  const { rerender, result } = renderHook(
    ({ refill, ...held }: Scene) => {
      const state = held.state ?? IDLE;

      return useHeldConfirmation({
        held: { isAway: false, isChecking: false, isUnverifiable: false, ...held, state },
        result: state,
        refill,
      });
    },
    { initialProps: VISIBLE },
  );

  return {
    result,
    /** 渡した様子を順に描く。 */
    show: (...scenes: readonly Scene[]) => {
      for (const scene of scenes) rerender(scene);
    },
    open: () => act(() => result.current.open()),
    leave: () => act(() => result.current.close(true)),
  };
}

describe("useHeldConfirmation", () => {
  // ----- 正常系 -----
  it("確認を開いたまま離れて戻ると、確かめ終えてから確認を開く", () => {
    const { leave, open, result, show } = renderConfirmation();
    open();
    leave();

    show(AWAY, CHECKING);
    expect(result.current.isOpen).toBe(false);

    show(RESTORED);
    expect(result.current.isOpen).toBe(true);
    expect(result.current.isResultDismissed).toBe(false);
  });

  it("画面が隠れた後に閉じても、戻ると確認を開く", () => {
    const { leave, open, result, show } = renderConfirmation();
    open();
    show(AWAY);
    leave();

    show(CHECKING, RESTORED);

    expect(result.current.isOpen).toBe(true);
  });

  it("送っている途中で中身が隠れて確認が閉じても、確かめ終えると確認を開き、戻ったと伝える", () => {
    const { open, result, show } = renderConfirmation();
    open();

    show({ isAway: true, refill: "emptied" }, AWAY, CHECKING);
    expect(result.current.isOpen).toBe(false);
    expect(result.current.hasReturned).toBe(false);

    show(RESTORED);
    expect(result.current.isOpen).toBe(true);
    expect(result.current.hasReturned).toBe(true);
  });

  it("離れる前から残っている失敗でも、戻ると確認を開く", () => {
    const { leave, open, result, show } = renderConfirmation();
    const refused: Scene = { state: REFUSED, refill: null };
    open();
    show(refused);
    leave();
    expect(result.current.isOpen).toBe(false);

    show({ ...refused, isAway: true }, refused);

    expect(result.current.isOpen).toBe(true);
  });

  it("戻ったことは、確認を閉じて開き直しても、また閉じて離れようとしても伝え、欄が空になったら伝えない", () => {
    const { leave, open, result, show } = renderConfirmation();
    open();
    leave();
    show(AWAY, CHECKING);
    expect(result.current.hasReturned).toBe(false);

    show(RESTORED, { state: REFUSED, refill: null });
    expect(result.current.hasReturned).toBe(true);

    act(() => result.current.close());
    open();
    expect(result.current.hasReturned).toBe(true);

    leave();
    expect(result.current.hasReturned).toBe(true);

    show({ refill: "emptied" });
    expect(result.current.hasReturned).toBe(false);
  });

  it("失敗が残っていなければ、戻っても確認を開かない", () => {
    const { leave, open, result, show } = renderConfirmation();
    open();
    leave();

    show(AWAY, VISIBLE);

    expect(result.current.isOpen).toBe(false);
  });

  it("確認を開かずに離れたか、開き直した画面では、内容が戻っても確認を開かない", () => {
    const { result, show } = renderConfirmation();

    show(AWAY, CHECKING, RESTORED);

    expect(result.current.isOpen).toBe(false);
  });

  it("確認を開いていないときに中身が隠れたなら、内容が戻っても確認を開かない", () => {
    const { result, show } = renderConfirmation();

    show({ isAway: true, refill: "emptied" }, AWAY, CHECKING, RESTORED);

    expect(result.current.isOpen).toBe(false);
    expect(result.current.hasReturned).toBe(false);
  });

  it("ページごと離れて戻ったときは、確認を開かない", () => {
    const { leave, open, result, show } = renderConfirmation();
    open();
    leave();
    show(AWAY);

    act(() => void window.dispatchEvent(new Event("pageshow")));
    show(CHECKING, RESTORED);

    expect(result.current.isOpen).toBe(false);
  });

  // ----- 異常系 -----
  it("確かめられない間は開かず、確かめ直せたら開く", () => {
    const { leave, open, result, show } = renderConfirmation();
    open();
    leave();

    show(AWAY, { isUnverifiable: true, refill: null });
    expect(result.current.isOpen).toBe(false);

    show(CHECKING, RESTORED);
    expect(result.current.isOpen).toBe(true);
  });

  it("見えている間に欄が空になったら確認を閉じ、離れようとしたことも忘れる", () => {
    const { leave, open, result, show } = renderConfirmation();
    open();
    show({ refill: "emptied" });
    expect(result.current.isOpen).toBe(false);

    show(VISIBLE);
    open();
    leave();
    show({ refill: "emptied" }, AWAY, CHECKING, RESTORED);
    expect(result.current.isOpen).toBe(false);
  });
});
