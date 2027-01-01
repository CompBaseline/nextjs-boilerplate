// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { createAppError, findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

const { readCompletionNotice, readReferenceAmount, getMyPurchase, notFound } = vi.hoisted(() => ({
  readCompletionNotice: vi.fn(),
  readReferenceAmount: vi.fn(),
  getMyPurchase: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("@/adapters/server/api/purchases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/server/api/purchases")>()),
  getMyPurchase,
}));
vi.mock("@/adapters/server/api/exchange-rates", () => ({ readReferenceAmount }));
vi.mock("./completion-notice", () => ({ readCompletionNotice }));
vi.mock("next/navigation", () => ({ notFound }));

import { PURCHASE, TOTAL_REFERENCE } from "../checkout.fixture";
import { PURCHASE_PARAM } from "../paths";
import { CheckoutCompletePageContent } from "./page-content";

const heading = <h1>購入完了</h1>;
const searchParams = { [PURCHASE_PARAM]: PURCHASE.code };

beforeEach(() => {
  vi.clearAllMocks();
  readCompletionNotice.mockResolvedValue(null);
  getMyPurchase.mockResolvedValue(PURCHASE);
  readReferenceAmount.mockResolvedValue(TOTAL_REFERENCE);
});

describe("CheckoutCompletePageContent", () => {
  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(await CheckoutCompletePageContent({ heading, searchParams }));

    expect((await axe(container)).violations).toEqual([]);
  });

  it("URL が指す購入を取り直して描く", async () => {
    render(await CheckoutCompletePageContent({ heading, searchParams }));

    expect(getMyPurchase).toHaveBeenCalledWith(PURCHASE.code);
    expect(screen.getByText(PURCHASE.code)).toBeVisible();
  });

  it("見出しを、取り直した購入と一緒に描く", async () => {
    render(await CheckoutCompletePageContent({ heading, searchParams }));

    expect(screen.getByRole("heading", { level: 1, name: "購入完了" })).toBeVisible();
  });

  it("合計の参考換算額を、合計の金額から引く", async () => {
    render(await CheckoutCompletePageContent({ heading, searchParams }));

    expect(readReferenceAmount).toHaveBeenCalledWith(PURCHASE.totalAmount);
  });

  it("見せる成立を、検索条件とこの購入から読む", async () => {
    render(await CheckoutCompletePageContent({ heading, searchParams }));

    expect(readCompletionNotice).toHaveBeenCalledExactlyOnceWith(searchParams, PURCHASE.code);
  });

  it("指し先が読めなければ見つからないにする", async () => {
    await expect(CheckoutCompletePageContent({ heading, searchParams: {} })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
    expect(getMyPurchase).not.toHaveBeenCalled();
  });

  it("他人の購入と存在しない購入を、区別せず見つからないにする", async () => {
    getMyPurchase.mockRejectedValue(createAppError(ErrorKind.NOT_FOUND));

    await expect(CheckoutCompletePageContent({ heading, searchParams })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
  });

  it("それ以外の失敗は握り潰さず境界へ渡す", async () => {
    getMyPurchase.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE));

    await expect(CheckoutCompletePageContent({ heading, searchParams })).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.UNAVAILABLE,
    );
  });

  it("参考換算額を引けなくても描く", async () => {
    readReferenceAmount.mockResolvedValue(null);

    render(await CheckoutCompletePageContent({ heading, searchParams }));

    expect(screen.queryByRole("button", { name: "円で見る" })).not.toBeInTheDocument();
    expect(screen.getByText("$212.87")).toBeVisible();
  });
});
