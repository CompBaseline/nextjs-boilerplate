// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { HeldPorts, HeldStorageReading } from "@/components/held-desk";
import { HeldPortsProvider } from "@/components/use-held-submission";

import { RegistrationHeldCleanup } from "./held-cleanup";

const PERSON = "p".repeat(22);
const HELD_KEY = `held-submission:${PERSON}:register`;

const neverSwept = () => () => undefined;

/** 保存値の読み方を決めたタブで描く。 */
function renderCleanup(heldKey: string, reading: HeldStorageReading) {
  const readItem = vi.fn<HeldPorts["readItem"]>(() => reading);
  const removeItem = vi.fn<HeldPorts["removeItem"]>(() => true);
  const open = vi.fn<HeldPorts["open"]>(() => Promise.reject(new Error("開けてもらいません")));
  const ports: HeldPorts = {
    readPair: () => "pair",
    readItem,
    writeItem: () => true,
    removeItem,
    seal: () => Promise.reject(new Error("封を頼みません")),
    open,
  };
  const view = render(
    <HeldPortsProvider pair="pair" ports={ports} subscribeSwept={neverSwept}>
      <RegistrationHeldCleanup seat={{ person: PERSON, heldKey }} />
    </HeldPortsProvider>,
  );

  return { ...view, open, readItem, removeItem };
}

describe("RegistrationHeldCleanup", () => {
  // ----- 控えが残っているとき -----
  it("登録の控えを、開けてもらわずに、描いたその場で消す。画面には何も出さない", () => {
    const { container, open, removeItem } = renderCleanup(HELD_KEY, {
      kind: "read",
      value: "kept",
    });

    expect(removeItem).toHaveBeenCalledExactlyOnceWith(HELD_KEY, "kept");
    expect(open).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  // ----- 消す控えが無いとき -----
  it.each<[string, HeldStorageReading]>([
    ["控えが無ければ", { kind: "read", value: null }],
    ["タブの保存を読めなければ", { kind: "failed" }],
  ])("%s、何も消さない", (_name, reading) => {
    const { removeItem } = renderCleanup(HELD_KEY, reading);

    expect(removeItem).not.toHaveBeenCalled();
  });

  it("預けた場所を言い切れなければ、タブの保存に触らない", () => {
    const { readItem, removeItem } = renderCleanup("", { kind: "read", value: "kept" });

    expect(readItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
  });
});
