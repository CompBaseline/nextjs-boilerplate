// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { viewersToSend } from "@/components/viewer-boundary.fixture";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname: () => "/",
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("@/features/cart/actions", () => ({
  clearCartAction: vi.fn(),
  removeCartItemAction: vi.fn(),
  setCartItemQuantityAction: vi.fn(),
}));

const { getMyCart, useMediaQuery } = vi.hoisted(() => ({
  getMyCart: vi.fn(),
  useMediaQuery: vi.fn<() => boolean>(),
}));

vi.mock("@/adapters/server/api/cart", () => ({ getMyCart }));
// 非同期の部品は、この描画の中では解けない。
vi.mock("../cart-viewer/cart-viewer", async () => {
  const { ScreenPersonBoundary } = await import("@/components/viewer-boundary.fixture");

  return {
    CartViewer: ({ children }: { readonly children: ReactNode }) => (
      <div data-testid="cart-viewer">
        <ScreenPersonBoundary>{children}</ScreenPersonBoundary>
      </div>
    ),
  };
});
vi.mock("@/logging/logging.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/logging/logging.server")>()),
  getLogger: () => ({ warn: vi.fn() }),
}));
vi.mock("@/capabilities/use-media-query", () => ({ useMediaQuery }));

import { CART, EMPTY_CART } from "@/features/cart/cart.fixture";
import { CartClearRequestProvider } from "@/features/cart/clear-request";
import { useCartStore } from "@/stores/cart-store";

import { CartClearSlot, CartHeaderSlot, CartPanelSlot } from "./shell-slots";

// カートの中身は `next/dynamic` で読まれる。先に解決しておかないと、要素を待つ時間の中に module の
// 読み込みが入る（`docs/testing-conventions.md#rendering-a-tree-that-contains-nextdynamic`）。
beforeAll(async () => {
  await Promise.all([
    import("@/features/cart/ui/contents/contents"),
    import("@/features/cart/ui/clear-dialog/clear-dialog"),
  ]);
});

beforeEach(() => {
  vi.clearAllMocks();
  getMyCart.mockResolvedValue(CART);
  useMediaQuery.mockReturnValue(false);
  useCartStore.setState({ isOpen: true });
});

describe("CartHeaderSlot", () => {
  it("カートの入口を出す", async () => {
    render(await CartHeaderSlot());

    expect(
      screen.getByRole("button", { name: `カート ${CART.lines.length} 点を閉じる` }),
    ).toBeVisible();
  });

  it("カートを読めなかったときは何も出さない", async () => {
    getMyCart.mockRejectedValue(new Error("上流が応答しません"));

    const { container } = render(await CartHeaderSlot());

    expect(container).toBeEmptyDOMElement();
  });

  it("後からカートを読めたときも、入口をカートを見ている人の中身として囲んで出す", async () => {
    getMyCart.mockRejectedValueOnce(new Error("上流が応答しません"));
    const { rerender } = render(await CartHeaderSlot());

    rerender(await CartHeaderSlot());

    expect(within(screen.getByTestId("cart-viewer")).getByRole("button")).toBeVisible();
  });

  it("a11y 違反を持たない", async () => {
    const { container } = render(await CartHeaderSlot());

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});

describe("CartPanelSlot", () => {
  // ----- 中身があるとき -----
  it("カートの中身を本文の脇へ出す", async () => {
    render(await CartPanelSlot());

    const cart = await screen.findByRole("complementary", { name: "カート" });

    expect(getMyCart).toHaveBeenCalledOnce();
    expect(await within(cart).findByText("小計")).toBeVisible();
    expect([...new Set(viewersToSend())]).toEqual([SCREEN_PERSON.reference]);
  });

  it("a11y 違反を持たない", async () => {
    const { container } = render(await CartPanelSlot());

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  // ----- 空のとき -----
  it("カートが空なら脇の領域を出さない", async () => {
    getMyCart.mockResolvedValue(EMPTY_CART);

    render(await CartPanelSlot());

    expect(screen.queryByRole("complementary", { name: "カート" })).not.toBeInTheDocument();
  });

  // ----- 読めなかったとき -----
  it("カートを読めなかったときは何も出さない", async () => {
    getMyCart.mockRejectedValue(new Error("上流が応答しません"));

    const { container } = render(await CartPanelSlot());

    expect(container).toBeEmptyDOMElement();
  });

  it("後からカートを読めたときも、中身をカートを見ている人の中身として囲んで出す", async () => {
    getMyCart.mockRejectedValueOnce(new Error("上流が応答しません"));
    const { rerender } = render(await CartPanelSlot());

    rerender(await CartPanelSlot());

    expect(
      await within(screen.getByTestId("cart-viewer")).findByRole("complementary", {
        name: "カート",
      }),
    ).toBeVisible();
  });
});

describe("CartClearSlot", () => {
  it("求められるまでは何も出さない", () => {
    render(<CartClearSlot />, { wrapper: CartClearRequestProvider });

    expect(screen.getByTestId("cart-viewer")).toBeEmptyDOMElement();
  });

  it("脇のカートから求められたら、画面を開いた人の値を載せた確認を出す", async () => {
    const panel = await CartPanelSlot();
    render(
      <CartClearRequestProvider>
        {panel}
        <CartClearSlot />
      </CartClearRequestProvider>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "カートを空にする" }));

    expect(await screen.findByRole("alertdialog")).toHaveAccessibleName("カートを空にしますか？");
    expect([...new Set(viewersToSend())]).toEqual([SCREEN_PERSON.reference]);
  });
});
