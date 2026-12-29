// @vitest-environment jsdom

import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { HeldOpening, HeldPorts } from "@/components/held-desk";
import { HeldPortsProvider, useHeldSubmission } from "@/components/use-held-submission";
import { createHeldValue } from "@/model/held-submission/held-value";

import { RegistrationHeldCleanup } from "./held-cleanup";

vi.mock("@/components/use-held-submission", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/use-held-submission")>();

  return { ...actual, useHeldSubmission: vi.fn(actual.useHeldSubmission) };
});

const PERSON = "p".repeat(22);
const SEAT = { person: PERSON, heldKey: `held-submission:${PERSON}:register` };

const neverSwept = () => () => undefined;

let seals = 0;

/** 登録の控えが残ったタブで描く。 */
function renderCleanup(opening: HeldOpening) {
  seals += 1;
  const text = JSON.stringify(createHeldValue(0, `sealed-registration-${seals}`));
  const removeItem = vi.fn<HeldPorts["removeItem"]>(() => true);
  const open = vi.fn<HeldPorts["open"]>(() => Promise.resolve(opening));
  const ports: HeldPorts = {
    readPair: () => "pair",
    readItem: () => ({ kind: "read", value: text }),
    writeItem: () => true,
    removeItem,
    seal: () => Promise.reject(new Error("封を頼みません")),
    open,
  };
  const view = render(
    <HeldPortsProvider pair="pair" ports={ports} subscribeSwept={neverSwept}>
      <RegistrationHeldCleanup seat={SEAT} />
    </HeldPortsProvider>,
  );

  return { ...view, open, removeItem, text };
}

beforeEach(() => {
  vi.mocked(useHeldSubmission).mockClear();
});

describe("RegistrationHeldCleanup", () => {
  // ----- 登録が済んでいるとき -----
  it("登録の控えを確かめ、済んでいれば消す。画面には何も出さない", async () => {
    const { container, removeItem, text } = renderCleanup({ kind: "settled" });

    await waitFor(() => expect(removeItem).toHaveBeenCalledExactlyOnceWith(SEAT.heldKey, text));
    expect(container).toBeEmptyDOMElement();
  });

  // ----- 済んだと確かめられないとき -----
  it("確かめられなければ、控えを残す", async () => {
    const { open, removeItem } = renderCleanup({ kind: "withheld" });

    await waitFor(() => expect(open).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(vi.mocked(useHeldSubmission).mock.results.at(-1)?.value).toMatchObject({
        isUnverifiable: true,
      }),
    );
    expect(removeItem).not.toHaveBeenCalled();
  });

  it("送る操作には、何も送らないものを渡す", async () => {
    renderCleanup({ kind: "withheld" });
    const options = vi.mocked(useHeldSubmission).mock.calls[0]?.[0];

    await expect(options?.deliver({ key: "", content: [], seal: "" })).resolves.toEqual({
      status: "idle",
    });
  });
});
