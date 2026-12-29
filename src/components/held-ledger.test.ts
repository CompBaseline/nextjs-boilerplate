import { describe, expect, it } from "vitest";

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
