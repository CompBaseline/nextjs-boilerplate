import { describe, expect, it, vi } from "vitest";

import { heldLedger } from "./held-ledger";

describe("heldLedger", () => {
  // ----- 正常系 -----
  it("成立した封を覚える", () => {
    expect(heldLedger.isSettled("ledger-settled")).toBe(false);

    heldLedger.settle("ledger-settled");

    expect(heldLedger.isSettled("ledger-settled")).toBe(true);
  });

  it("成立を知らせたかは、成立したかと別に覚える", () => {
    heldLedger.settle("ledger-told");

    expect(heldLedger.isTold("ledger-told")).toBe(false);

    heldLedger.tell("ledger-told");

    expect(heldLedger.isTold("ledger-told")).toBe(true);
  });

  it("成立は、同じ保存キーで受けている、渡した側のほかへだけ渡す", () => {
    const [sender, same, other, stopped] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    heldLedger.startReceiving("ledger-key", sender);
    heldLedger.startReceiving("ledger-key", same);
    heldLedger.startReceiving("ledger-key-2", other);
    heldLedger.startReceiving("ledger-key", stopped);
    heldLedger.stopReceiving(stopped);
    const completion = { seal: "ledger-passed", round: 1, pair: "pair" };

    heldLedger.passOn("ledger-key", completion, sender);

    expect(same).toHaveBeenCalledExactlyOnceWith(completion);
    for (const receive of [sender, other, stopped]) expect(receive).not.toHaveBeenCalled();
  });

  it("成立は、どこかが本人に知らせたら、残りへは渡さない", () => {
    const completion = { seal: "ledger-passed-once", round: 1, pair: "pair" };
    const first = vi.fn(() => heldLedger.tell(completion.seal));
    const second = vi.fn();
    heldLedger.startReceiving("ledger-once", first);
    heldLedger.startReceiving("ledger-once", second);

    heldLedger.passOn("ledger-once", completion, vi.fn());

    expect(first).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
  });

  it("順番は、取られた保存キーだけ空きが無くなり、返すと空く", () => {
    heldLedger.takeTurn("ledger-d");

    expect(heldLedger.isTurnFree("ledger-d")).toBe(false);
    expect(heldLedger.isTurnFree("ledger-e")).toBe(true);

    heldLedger.returnTurn("ledger-d");

    expect(heldLedger.isTurnFree("ledger-d")).toBe(true);
  });

  it("答えを待っているあいだだけ、待ち終えると解決する Promise を返す", async () => {
    expect(heldLedger.answerOf("ledger-waiting")).toBeNull();

    heldLedger.startWaiting("ledger-waiting");
    const answered = heldLedger.answerOf("ledger-waiting");

    expect(answered).toBeInstanceOf(Promise);
    expect(heldLedger.answerOf("ledger-other")).toBeNull();

    heldLedger.stopWaiting("ledger-waiting");

    await expect(answered).resolves.toBeUndefined();
    expect(heldLedger.answerOf("ledger-waiting")).toBeNull();
  });
});
