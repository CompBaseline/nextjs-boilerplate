// @vitest-environment jsdom

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent as User } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { HeldPortsFixture, openedHeld } from "@/components/held-ports.fixture";
import { succeededActionState } from "@/model/action-state";
import { toSafeReturnUrl } from "@/model/return-url";
import { VIEWER_FIELD } from "@/model/viewer";

const { findHeldSeat, getPrefectures, registerAction } = vi.hoisted(() => ({
  findHeldSeat: vi.fn(),
  getPrefectures: vi.fn(),
  registerAction: vi.fn(),
}));

vi.mock("@/adapters/server/api/prefectures", () => ({ getPrefectures }));
vi.mock("@/adapters/server/held-submission/held-submission", () => ({ findHeldSeat }));
vi.mock("../actions", () => ({ registerAction }));

import { PREFECTURES, PROFILE } from "../account.fixture";
import { PROFILE_FIELD_LABELS } from "../field-labels";
import { RETURN_URL_FIELD } from "./form-names";
import { OnboardingPageContent } from "./page-content";
import { registrationContentOf } from "./registration-content";

const PERSON = "p".repeat(22);
const SEAT = { person: PERSON, heldKey: `held-submission:${PERSON}:register` };

async function renderContent(returnUrl = "/mypage") {
  return render(
    await OnboardingPageContent({
      attempt: "test-attempt",
      returnUrl: toSafeReturnUrl(returnUrl),
    }),
    { wrapper: HeldPortsFixture },
  );
}

const BASICS_LABELS = [
  PROFILE_FIELD_LABELS.lastName,
  PROFILE_FIELD_LABELS.firstName,
  PROFILE_FIELD_LABELS.email,
  PROFILE_FIELD_LABELS.phone,
];

const ADDRESS_LABELS = [
  PROFILE_FIELD_LABELS.postalCode,
  PROFILE_FIELD_LABELS.prefecture,
  PROFILE_FIELD_LABELS.city,
  PROFILE_FIELD_LABELS.street,
  PROFILE_FIELD_LABELS.building,
];

/** 住所の段まで進める。名前の段が埋まるまで「次へ」は押せない。 */
async function goToAddress(user: User): Promise<void> {
  await user.type(screen.getByLabelText("名字"), "山田");
  await user.type(screen.getByLabelText("名前"), "太郎");
  await user.type(screen.getByLabelText("メールアドレス"), "taro@example.com");
  await user.type(screen.getByLabelText("電話番号"), "09012345678");

  const next = await screen.findByRole("button", { name: "次へ" });

  await waitFor(() => expect(next).toBeEnabled());
  await user.click(next);
}

beforeEach(() => {
  findHeldSeat.mockReset().mockResolvedValue(SEAT);
  getPrefectures.mockReset().mockResolvedValue(PREFECTURES);
  registerAction.mockReset().mockResolvedValue(succeededActionState(undefined));
});

describe("OnboardingPageContent", () => {
  it("都道府県マスタを取って選択肢へ配る", async () => {
    await renderContent();

    await goToAddress(userEvent.setup());

    expect(within(screen.getByLabelText("都道府県")).getAllByRole("option")).toHaveLength(
      PREFECTURES.length + 1,
    );
  });

  it("まだ登録が無いので、名前の段は空で開く", async () => {
    await renderContent();

    for (const label of BASICS_LABELS) {
      expect(screen.getByLabelText(label)).toHaveValue("");
    }
  });

  it("まだ登録が無いので、住所の段も空で開く", async () => {
    await renderContent();

    await goToAddress(userEvent.setup());

    for (const label of ADDRESS_LABELS) {
      if (label === PROFILE_FIELD_LABELS.prefecture) {
        expect(screen.getByLabelText(label)).not.toHaveValue();
        continue;
      }

      expect(screen.getByLabelText(label)).toHaveValue("");
    }
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = await renderContent();

    expect((await axe(container)).violations).toEqual([]);
  });

  it("受け取った戻り先と試行、送信を預ける場所の人を、送信へ載せる", async () => {
    const earlier = {
      heldKey: SEAT.heldKey,
      opening: openedHeld(registrationContentOf({ ...PROFILE, building: "" })),
    };
    render(
      <HeldPortsFixture earlier={earlier}>
        {
          await OnboardingPageContent({
            attempt: "test-attempt",
            returnUrl: toSafeReturnUrl("/checkout"),
          })
        }
      </HeldPortsFixture>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "登録する" }));
    await waitFor(() => expect(registerAction).toHaveBeenCalledOnce());

    const sent = registerAction.mock.calls[0]?.[0];
    expect(findHeldSeat).toHaveBeenCalledExactlyOnceWith("register");
    expect(sent.get(RETURN_URL_FIELD)).toBe("/checkout");
    expect(sent.get("attempt")).toBe("test-attempt");
    expect(sent.get(VIEWER_FIELD)).toBe(PERSON);
  });
});
