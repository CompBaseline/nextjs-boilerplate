// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { useCallback } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { placeOrderAction } = vi.hoisted(() => ({ placeOrderAction: vi.fn() }));

vi.mock("@/features/checkout/actions", () => ({ placeOrderAction }));

import { ErrorKind } from "@/errors/error-kind";
import {
  PlaceOrderSubmission,
  usePlaceOrderSubmission,
} from "@/features/checkout/confirm/ui/place-order-submission/place-order-submission";
import { failedActionState } from "@/model/action-state";

import { CheckoutContentBoundary } from "./content-boundary";

let failure: unknown;

const refresh = vi.fn(() => {
  failure = undefined;
});

const ROUTER: AppRouterInstance = {
  back: vi.fn(),
  bfcacheId: "0",
  experimental_gesturePush: vi.fn(),
  forward: vi.fn(),
  prefetch: vi.fn(),
  push: vi.fn(),
  refresh,
  replace: vi.fn(),
};

/** 確定を送れる中身。`failure` があるあいだは、取り直しの失敗として投げる。 */
function Content() {
  const { submit, idempotencyKey } = usePlaceOrderSubmission();
  const send = useCallback((formData: FormData) => submit(formData, []), [submit]);

  if (failure !== undefined) throw failure;

  return (
    <form action={send}>
      <output aria-label="キー">{idempotencyKey}</output>
      <button type="submit">確定</button>
    </form>
  );
}

function tree() {
  return (
    <AppRouterContext value={ROUTER}>
      <PlaceOrderSubmission>
        <CheckoutContentBoundary>
          <Content />
        </CheckoutContentBoundary>
      </PlaceOrderSubmission>
    </AppRouterContext>
  );
}

beforeEach(() => {
  failure = undefined;
  refresh.mockClear();
  placeOrderAction.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CheckoutContentBoundary", () => {
  it("中身を読めていれば、そのまま出す", () => {
    render(tree());

    expect(screen.getByRole("button", { name: "確定" })).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("確定の前に中身を読めなければ、生の本文を出さずに失敗と問い合わせ番号だけを出す", () => {
    failure = Object.assign(new Error("connect ECONNREFUSED"), { digest: "2741564515" });
    render(tree());

    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByText(/問題が発生しました/)).toBeVisible();
    expect(screen.getByText(/2741564515/)).toBeVisible();
    expect(screen.queryByText(/ECONNREFUSED/)).not.toBeInTheDocument();
  });

  it("Error ではない値が投げられても、同じ失敗を出す", () => {
    failure = "connect ECONNREFUSED";
    render(tree());

    expect(screen.getByText(/問題が発生しました/)).toBeVisible();
    expect(screen.queryByText(/ECONNREFUSED/)).not.toBeInTheDocument();
  });

  it("違いで止まった後の取り直しに失敗しても結果を残し、再試行で取り直した中身は同じキーを持つ", async () => {
    placeOrderAction
      .mockResolvedValueOnce(failedActionState({ formError: "不明", kind: ErrorKind.UNAVAILABLE }))
      .mockResolvedValueOnce({ status: "error", formError: "変わりました", contentChanged: true });
    const { rerender } = render(tree());
    const key = screen.getByRole("status", { name: "キー" }).textContent;
    await userEvent.click(screen.getByRole("button", { name: "確定" }));
    await userEvent.click(screen.getByRole("button", { name: "確定" }));
    failure = new Error("取り直せません");
    rerender(tree());

    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.getByText(/問題が発生しました/)).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "再試行" }));

    expect(refresh).toHaveBeenCalledOnce();
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.getByRole("status", { name: "キー" })).toHaveTextContent(key);
  });

  it("a11y 自動検査に違反しない", async () => {
    failure = new Error("取り直せません");
    const { container } = render(tree());

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
