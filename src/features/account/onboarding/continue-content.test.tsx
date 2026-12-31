// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import type { HeldPorts } from "@/components/held-desk";
import { HeldPortsProvider } from "@/components/use-held-submission";
import { REGISTRATION_ATTEMPT_FIELD } from "@/model/user/registration";

const { findHeldSeat } = vi.hoisted(() => ({ findHeldSeat: vi.fn() }));

vi.mock("@/adapters/server/held-submission/held-submission", () => ({ findHeldSeat }));

import { RegistrationContinueContent } from "./continue-content";

const PERSON = "p".repeat(22);
const HELD_KEY = `held-submission:${PERSON}:register`;

const neverSwept = () => () => undefined;

beforeEach(() => {
  findHeldSeat.mockReset().mockResolvedValue({ person: PERSON, heldKey: HELD_KEY });
});

describe("RegistrationContinueContent", () => {
  // ----- 登録が済んでいるとき -----
  it("その人の登録の控えを消し、受け取った試行でログインを続けさせる", async () => {
    const removeItem = vi.fn<HeldPorts["removeItem"]>(() => true);
    const ports: HeldPorts = {
      readPair: () => "pair",
      readItem: () => ({ kind: "read", value: "kept" }),
      writeItem: () => true,
      removeItem,
      seal: () => Promise.reject(new Error("封を頼みません")),
      open: () => Promise.reject(new Error("開けてもらいません")),
    };
    const content = await RegistrationContinueContent({ attempt: "test-attempt", retry: true });
    const { container } = render(
      <HeldPortsProvider pair="pair" ports={ports} subscribeSwept={neverSwept}>
        {content}
      </HeldPortsProvider>,
    );

    expect(findHeldSeat).toHaveBeenCalledExactlyOnceWith("register");
    expect(removeItem).toHaveBeenCalledExactlyOnceWith(HELD_KEY, "kept");
    expect(container.querySelector(`input[name="${REGISTRATION_ATTEMPT_FIELD}"]`)).toHaveValue(
      "test-attempt",
    );
    expect(screen.getByText(/ログインを完了できませんでした/)).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });
});
