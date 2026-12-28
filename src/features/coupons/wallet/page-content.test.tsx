// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WalletViewProps } from "./view";

const { getMyCoupons } = vi.hoisted(() => ({ getMyCoupons: vi.fn() }));

vi.mock("@/adapters/server/api/coupons", () => ({ getMyCoupons }));
vi.mock("./view", () => ({
  WalletView: ({ actions, coupons, now }: WalletViewProps) => (
    <p>
      {actions === CLAIM_ACTIONS ? "渡した組" : "別の組"} {coupons.length} 枚 {now.toISOString()}
    </p>
  ),
}));

import { CLAIM_ACTIONS } from "../claim-stage.fixture";
import { FIXTURE_NOW, HELD_COUPONS } from "../coupons.fixture";
import { WalletPageContent } from "./page-content";

beforeEach(() => {
  getMyCoupons.mockReset().mockResolvedValue(HELD_COUPONS);
});

describe("WalletPageContent", () => {
  it("取得した保有クーポンと、渡された送信先と時刻を画面へ渡す", async () => {
    render(await WalletPageContent({ actions: CLAIM_ACTIONS, now: FIXTURE_NOW }));

    expect(screen.getByText(`渡した組 4 枚 ${FIXTURE_NOW.toISOString()}`)).toBeVisible();
  });

  it("取得に失敗したら握りつぶさずに投げ、route の境界へ任せる", async () => {
    const error = new Error("取得できない");

    getMyCoupons.mockRejectedValue(error);

    await expect(WalletPageContent({ actions: CLAIM_ACTIONS, now: FIXTURE_NOW })).rejects.toBe(
      error,
    );
  });
});
