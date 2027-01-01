import { describe, expect, it } from "vitest";

import { SCREEN_PERSON } from "@/model/viewer.fixture";

import { failedAddition } from "./add-to-cart.fixture";
import { type AddToCartState, additionOwners, isAdditionOpen } from "./form-state";

const PRODUCT_ID = "p-1";
const PERSON = { viewer: SCREEN_PERSON.reference, viewedAs: "person" } as const;

const failedWith = (openSubmissions: readonly string[]): AddToCartState => ({
  ...failedAddition("いまは追加できません。"),
  openSubmissions,
});

describe("additionOwners", () => {
  it("ログインしている人は、その人の値で分ける", () => {
    expect(additionOwners(PERSON)).toEqual([SCREEN_PERSON.reference]);
  });

  it("ログインしていない人は、カートの値で分け、カートを持つ前の値も含める", () => {
    const viewer = "guest.guest-reference-000001";

    expect(additionOwners({ viewer, viewedAs: "guest" })).toEqual([viewer, "guest"]);
  });
});

describe("isAdditionOpen", () => {
  it.each([
    { title: "操作した人の、その商品の履歴なら true", viewer: PERSON.viewer, expected: true },
    { title: "別の人の履歴なら false", viewer: "other", expected: false },
  ])("$title", ({ viewer, expected }) => {
    const state = failedWith([JSON.stringify([viewer, PRODUCT_ID])]);

    expect(isAdditionOpen(state, PRODUCT_ID)).toBe(expected);
    expect(isAdditionOpen(state, "p-2")).toBe(false);
  });

  it("失敗でなければ false", () => {
    expect(isAdditionOpen({ status: "idle" }, PRODUCT_ID)).toBe(false);
  });
});
