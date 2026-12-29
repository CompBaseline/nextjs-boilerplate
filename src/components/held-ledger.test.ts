import { describe, expect, it } from "vitest";

import { heldLedger } from "./held-ledger";

describe("heldLedger", () => {
  // ----- 正常系 -----
  it("成立した封を覚える", () => {
    expect(heldLedger.isSettled("ledger-settled")).toBe(false);

    heldLedger.settle("ledger-settled");

    expect(heldLedger.isSettled("ledger-settled")).toBe(true);
  });

  it("知らせていない成立を、保存キーごとに、同じ封を重ねずに覚える", () => {
    heldLedger.keepUntold("ledger-a", "first");
    heldLedger.keepUntold("ledger-a", "second");
    heldLedger.keepUntold("ledger-a", "first");

    expect(heldLedger.untoldOf("ledger-a")).toStrictEqual(["second", "first"]);
    expect(heldLedger.untoldOf("ledger-b")).toStrictEqual([]);
  });

  it("知らせた成立だけを忘れる", () => {
    heldLedger.keepUntold("ledger-c", "first");
    heldLedger.keepUntold("ledger-c", "second");

    heldLedger.tell("ledger-c", "first");

    expect(heldLedger.untoldOf("ledger-c")).toStrictEqual(["second"]);
  });

  it("順番は、取られた保存キーだけ空きが無くなり、返すと空く", () => {
    heldLedger.takeTurn("ledger-d");

    expect(heldLedger.isTurnFree("ledger-d")).toBe(false);
    expect(heldLedger.isTurnFree("ledger-e")).toBe(true);

    heldLedger.returnTurn("ledger-d");

    expect(heldLedger.isTurnFree("ledger-d")).toBe(true);
  });

  it("同じ封の答えを 2 つ待っていれば、1 つ届いてもまだ待っている", () => {
    heldLedger.startWaiting("ledger-waiting");
    heldLedger.startWaiting("ledger-waiting");
    heldLedger.stopWaiting("ledger-waiting");

    expect(heldLedger.isWaiting("ledger-waiting")).toBe(true);

    heldLedger.stopWaiting("ledger-waiting");

    expect(heldLedger.isWaiting("ledger-waiting")).toBe(false);
  });
});
