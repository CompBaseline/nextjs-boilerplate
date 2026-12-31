// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

vi.mock("../../actions", () => ({
  clearCartAction: vi.fn(),
  removeCartItemAction: vi.fn(),
  setCartItemQuantityAction: vi.fn(),
}));

import { hideableArea } from "@/components/personal-layer.fixture";
import type { Cart } from "@/model/cart/cart";
import { useCartStore } from "@/stores/cart-store";

import { CART, CART_WITHOUT_PURCHASABLE, EMPTY_CART } from "../../cart.fixture";
import { CartHeaderToggle } from "../header-toggle/header-toggle";
import { CartHeaderDrawer } from "./header-drawer";

function openFromProduct() {
  useCartStore.setState({ isOpen: true });
}

/** 入口と並べて描く。 */
function renderDrawer(cart: Cart) {
  return render(
    <>
      <CartHeaderToggle count={cart.lines.length} />
      <CartHeaderDrawer cart={cart} onReady={vi.fn()} />
    </>,
  );
}

/** カートの入口のボタン。 */
function entrance(): HTMLElement {
  return screen.getByRole("button", { name: /カート.*開く/ });
}

beforeEach(() => {
  useCartStore.setState({ isOpen: false });
});

describe("CartHeaderDrawer", () => {
  it("閉じているとき、何も出さない", () => {
    renderDrawer(CART);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button")).toEqual([entrance()]);
  });

  it("描かれたら、開けるようになったことを伝える", () => {
    const onReady = vi.fn();

    render(<CartHeaderDrawer cart={CART} onReady={onReady} />);

    expect(onReady).toHaveBeenCalledOnce();
  });

  it("入口を押すと中身を開く", async () => {
    const user = userEvent.setup();

    renderDrawer(CART);
    await user.click(entrance());

    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByText("カート")).toBeVisible();
  });

  it("開くと中身の面へ focus を移し、次の Tab で「購入手続きへ」に着く", async () => {
    const user = userEvent.setup();

    renderDrawer(CART);
    await user.click(entrance());

    const dialog = await screen.findByRole("dialog", { name: "カート" });

    await waitFor(() => expect(dialog).toHaveFocus());
    await user.tab();

    expect(within(dialog).getByRole("link", { name: "購入手続きへ" })).toHaveFocus();
  });

  it("明細はあっても購入できる商品が無いときは、次の Tab で「カートを見る」に着く", async () => {
    const user = userEvent.setup();

    renderDrawer(CART_WITHOUT_PURCHASABLE);
    await user.click(entrance());

    const dialog = await screen.findByRole("dialog", { name: "カート" });

    await waitFor(() => expect(dialog).toHaveFocus());
    await user.tab();

    expect(within(dialog).getByRole("link", { name: "カートを見る" })).toHaveFocus();
  });

  it("入口の外の操作から開いたときは、閉じるとその操作へ focus を戻す", async () => {
    const user = userEvent.setup();

    render(
      <>
        <button onClick={openFromProduct} type="button">
          商品の側から開く
        </button>
        <CartHeaderToggle count={CART.lines.length} />
        <CartHeaderDrawer cart={CART} onReady={vi.fn()} />
      </>,
    );
    const focusEntrance = vi.fn();
    const entranceButton = entrance();
    await user.click(screen.getByRole("button", { name: "商品の側から開く" }));

    const dialog = await screen.findByRole("dialog", { name: "カート" });

    await waitFor(() => expect(dialog).toHaveFocus());
    entranceButton.addEventListener("focus", focusEntrance);
    await user.click(within(dialog).getByRole("button", { name: "閉じる" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "商品の側から開く" })).toHaveFocus(),
    );
    expect(focusEntrance).not.toHaveBeenCalled();
  });

  it("開いた操作が画面から消えていたら、閉じると入口へ focus を移す", async () => {
    const user = userEvent.setup();
    const screenOf = (opener: ReactNode) => (
      <>
        {opener}
        <CartHeaderToggle count={CART.lines.length} />
        <CartHeaderDrawer cart={CART} onReady={vi.fn()} />
      </>
    );
    const { rerender } = render(
      screenOf(
        <button onClick={openFromProduct} type="button">
          商品の側から開く
        </button>,
      ),
    );
    await user.click(screen.getByRole("button", { name: "商品の側から開く" }));

    const dialog = await screen.findByRole("dialog", { name: "カート" });

    await waitFor(() => expect(dialog).toHaveFocus());
    rerender(screenOf(null));
    await user.click(within(dialog).getByRole("button", { name: "閉じる" }));

    await waitFor(() => expect(entrance()).toHaveFocus());
  });

  it("隠れている間に開いたら、見えた後に、中身の面へ focus を移す", async () => {
    const { hide, show, wrapper } = hideableArea();
    render(<CartHeaderDrawer cart={CART} onReady={vi.fn()} />, { wrapper });
    act(hide);
    act(openFromProduct);
    const dialog = await screen.findByRole("dialog", { name: "カート" });
    expect(dialog).not.toHaveFocus();

    act(show);

    expect(dialog).toHaveFocus();
  });

  it("隠れている間に閉じ、開いた操作も消えていたら、見えた後に、入口へ focus を移す", async () => {
    const user = userEvent.setup();
    const { hide, show, wrapper } = hideableArea();
    const screenOf = (opener: ReactNode) => (
      <>
        {opener}
        <CartHeaderToggle count={CART.lines.length} />
        <CartHeaderDrawer cart={CART} onReady={vi.fn()} />
      </>
    );
    const { rerender } = render(
      screenOf(
        <button onClick={openFromProduct} type="button">
          商品の側から開く
        </button>,
      ),
      { wrapper },
    );
    await user.click(screen.getByRole("button", { name: "商品の側から開く" }));
    const dialog = await screen.findByRole("dialog", { name: "カート" });
    await waitFor(() => expect(dialog).toHaveFocus());
    act(hide);
    rerender(screenOf(null));
    act(() => useCartStore.setState({ isOpen: false }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    // focus の自動の復帰は、drawer が外れた後のタイマーで走る。
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    expect(entrance()).not.toHaveFocus();

    act(show);

    await waitFor(() => expect(entrance()).toHaveFocus());
  });

  it("入口から開いたときは、閉じると入口へ focus を戻す", async () => {
    const user = userEvent.setup();

    renderDrawer(CART);
    await user.click(entrance());
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "閉じる" }),
    );

    await waitFor(() => expect(entrance()).toHaveFocus());
  });

  it("開いたときに focus がどこにも無かったときは、閉じると入口へ focus を移す", async () => {
    const user = userEvent.setup();

    useCartStore.setState({ isOpen: true });
    renderDrawer(CART);
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "閉じる" }),
    );

    await waitFor(() => expect(entrance()).toHaveFocus());
  });

  it("開いた中身に何点入っているかを添える", async () => {
    useCartStore.setState({ isOpen: true });

    renderDrawer(CART);

    expect(await screen.findByText(`${CART.lines.length} 点入っています。`)).toBeVisible();
  });

  it("空のカートでは、入っていないことを添える", async () => {
    useCartStore.setState({ isOpen: true });

    renderDrawer(EMPTY_CART);

    expect(await screen.findByText("商品が入っていません。")).toBeVisible();
  });

  it("閉じる操作で中身を閉じる", async () => {
    const user = userEvent.setup();

    useCartStore.setState({ isOpen: true });
    renderDrawer(CART);

    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByRole("button", { name: "閉じる" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("a11y 自動検査に違反しない", async () => {
    useCartStore.setState({ isOpen: true });

    const { baseElement } = renderDrawer(CART);

    await screen.findByRole("dialog");

    expect((await axe(baseElement)).violations).toEqual([]);
  });
});
