// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import { APP_SHELL_MAIN_ID } from "@/components/shell/app-shell/app-shell.definition";
import { AppShellMenu } from "@/components/shell/app-shell/app-shell-menu";
import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { failedActionState, succeededActionState } from "@/model/action-state";

const { clearCartAction } = vi.hoisted(() => ({ clearCartAction: vi.fn() }));

vi.mock("../../actions", () => ({ clearCartAction }));

import type { CartActionState } from "../../actions";
import { CartClearRequestProvider } from "../../clear-request";
import { CART_FOCUS_TARGET } from "../../focus-target";
import { CartClearRequestButton } from "../clear-request-button/clear-request-button";
import { CartClearHost } from "./clear-host";

const FAILED: CartActionState = failedActionState({ formError: "応答がありません。" });

beforeAll(async () => {
  await import("../clear-dialog/clear-dialog");
});

beforeEach(() => {
  clearCartAction.mockReset();
  clearCartAction.mockResolvedValue(succeededActionState(undefined));
});

type FrameProps = {
  /** カートの中身を出しているか。 */
  readonly hasContents?: boolean;
  /** header の入口を出しているか。 */
  readonly hasEntrance?: boolean;
};

function Frame({ hasContents = true, hasEntrance = true }: FrameProps) {
  return (
    <ScreenPersonBoundary>
      <CartClearRequestProvider>
        {hasEntrance ? (
          <button data-cart-focus={CART_FOCUS_TARGET.ENTRANCE} type="button">
            カートを開く
          </button>
        ) : null}
        {hasContents ? <CartClearRequestButton /> : null}
        <main id={APP_SHELL_MAIN_ID}>本文</main>
        <CartClearHost />
      </CartClearRequestProvider>
    </ScreenPersonBoundary>
  );
}

/** カートの中から確認を開く。 */
async function open(): Promise<HTMLElement> {
  await userEvent.click(screen.getByRole("button", { name: "カートを空にする" }));

  return screen.findByRole("alertdialog");
}

/** 確認から送り、答えを保留する。 */
async function sendAndHold() {
  const { promise, resolve } = Promise.withResolvers<CartActionState>();
  onTestFinished(() => resolve(succeededActionState(undefined)));
  clearCartAction.mockReturnValue(promise);
  await userEvent.click(within(await open()).getByRole("button", { name: "カートを空にする" }));

  return (state: CartActionState) => act(async () => resolve(state));
}

describe("CartClearHost", () => {
  it("求められるまで確認を出さない", () => {
    render(<Frame />);

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("求められるたびに 1 回だけ確認を開き、閉じると求めた操作へ戻す", async () => {
    render(<Frame />);

    const dialog = await open();
    await userEvent.click(within(dialog).getByRole("button", { name: "キャンセル" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "カートを空にする" })).toHaveFocus(),
    );

    expect(await open()).toBeVisible();
    expect(clearCartAction).not.toHaveBeenCalled();
  });

  it("送った後にカートが閉じても、届いた失敗で確認を開き、閉じると header の入口へ移す", async () => {
    const { rerender } = render(<Frame />);
    const answer = await sendAndHold();

    act(() => overlayHistoryStore.dismissAll());
    rerender(<Frame hasContents={false} />);
    act(() => document.querySelector<HTMLElement>(":focus")?.blur());
    await answer(FAILED);

    const dialog = await screen.findByRole("alertdialog");

    expect(within(dialog).getByRole("alert")).toHaveTextContent("応答がありません。");
    await userEvent.click(within(dialog).getByRole("button", { name: "キャンセル" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "カートを開く" })).toHaveFocus());
  });

  it("header の入口も無ければ、閉じると本文へ移す", async () => {
    const { rerender } = render(<Frame />);
    const answer = await sendAndHold();

    act(() => overlayHistoryStore.dismissAll());
    rerender(<Frame hasContents={false} hasEntrance={false} />);
    act(() => document.querySelector<HTMLElement>(":focus")?.blur());
    await answer(FAILED);
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "キャンセル" }),
    );

    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
  });

  it("送った後にカートが閉じて成立したら、確認を開かない", async () => {
    const { rerender } = render(<Frame />);
    const answer = await sendAndHold();

    act(() => overlayHistoryStore.dismissAll());
    rerender(<Frame hasContents={false} />);
    await answer(succeededActionState(undefined));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("メニューを開いているときに失敗が届くと、その上に確認を重ね、閉じてもメニューを残す", async () => {
    const withMenu = (
      <>
        <AppShellMenu items={[{ href: "/products", label: "商品" }]} />
        <Frame />
      </>
    );
    render(withMenu);
    const answer = await sendAndHold();

    act(() => overlayHistoryStore.dismissAll());
    await userEvent.click(await screen.findByRole("button", { name: "メニューを開く" }));
    expect(await screen.findByRole("dialog", { name: "メニュー" })).toBeVisible();
    await answer(FAILED);
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "キャンセル" }),
    );

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByRole("dialog", { name: "メニュー" })).toBeVisible();
  });

  it("確認を読み込んでいる間に画面を離れたら、読み込みが終わっても開かない", async () => {
    vi.resetModules();
    const [host, request, button, history] = await Promise.all([
      import("./clear-host"),
      import("../../clear-request"),
      import("../clear-request-button/clear-request-button"),
      import("@/components/design-system/overlay/overlay-history-store"),
    ]);
    render(
      <request.CartClearRequestProvider>
        <button.CartClearRequestButton />
        <host.CartClearHost />
      </request.CartClearRequestProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "カートを空にする" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    act(() => history.overlayHistoryStore.dismissAll());
    await act(async () => {
      await import("../clear-dialog/clear-dialog");
    });

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("確認を開いた状態で a11y 自動検査に違反しない", async () => {
    render(<Frame />);
    const dialog = await open();

    expect((await axe(dialog)).violations).toEqual([]);
  });
});
