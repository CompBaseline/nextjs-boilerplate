// @vitest-environment jsdom

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

vi.mock("../../actions", () => ({
  clearCartAction: vi.fn(),
  removeCartItemAction: vi.fn(),
  setCartItemQuantityAction: vi.fn(),
}));

import { useCartStore } from "@/stores/cart-store";

import { CART, CART_WITHOUT_PURCHASABLE, EMPTY_CART } from "../../cart.fixture";
import { focusCart } from "../../focus-target";
import { CartHeaderDrawer } from "./header-drawer";

function openFromProduct() {
  useCartStore.setState({ isOpen: true });
}

beforeEach(() => {
  useCartStore.setState({ isOpen: false });
});

describe("CartHeaderDrawer", () => {
  it("閉じているとき、引き手だけを出す", () => {
    render(<CartHeaderDrawer cart={CART} />);

    expect(screen.getByRole("button", { name: /カート.*開く/ })).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("カートの中に focus を戻す先が無いとき、引き手が受け取る", () => {
    render(<CartHeaderDrawer cart={CART} />);

    focusCart("main");

    expect(screen.getByRole("button", { name: /カート.*開く/ })).toHaveFocus();
  });

  it("引き手に点数を出す", () => {
    render(<CartHeaderDrawer cart={CART} />);

    expect(screen.getByText(String(CART.lines.length))).toBeVisible();
    expect(
      screen.getByRole("button", { name: `カート ${CART.lines.length} 点を開く` }),
    ).toBeVisible();
  });

  it("空のカートでは引き手の名前に点数を含めない", () => {
    render(<CartHeaderDrawer cart={EMPTY_CART} />);

    expect(screen.getByRole("button", { name: "カートを開く" })).toBeVisible();
  });

  it("押すと中身を開く", async () => {
    const user = userEvent.setup();

    render(<CartHeaderDrawer cart={CART} />);
    await user.click(screen.getByRole("button", { name: /カート.*開く/ }));

    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByText("カート")).toBeVisible();
  });

  it("開くと中身の面へ focus を移し、次の Tab で「購入手続きへ」に着く", async () => {
    const user = userEvent.setup();

    render(<CartHeaderDrawer cart={CART} />);
    await user.click(screen.getByRole("button", { name: /カート.*開く/ }));

    const dialog = await screen.findByRole("dialog", { name: "カート" });

    await waitFor(() => expect(dialog).toHaveFocus());
    await user.tab();

    expect(within(dialog).getByRole("link", { name: "購入手続きへ" })).toHaveFocus();
  });

  it("明細はあっても購入できる商品が無いときは、次の Tab で「カートを見る」に着く", async () => {
    const user = userEvent.setup();

    render(<CartHeaderDrawer cart={CART_WITHOUT_PURCHASABLE} />);
    await user.click(screen.getByRole("button", { name: /カート.*開く/ }));

    const dialog = await screen.findByRole("dialog", { name: "カート" });

    await waitFor(() => expect(dialog).toHaveFocus());
    await user.tab();

    expect(within(dialog).getByRole("link", { name: "カートを見る" })).toHaveFocus();
  });

  it("引き手の外の操作から開いたときは、閉じるとその操作へ focus を戻す", async () => {
    const user = userEvent.setup();

    render(
      <>
        <button onClick={openFromProduct} type="button">
          商品の側から開く
        </button>
        <CartHeaderDrawer cart={CART} />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "商品の側から開く" }));

    const dialog = await screen.findByRole("dialog", { name: "カート" });

    await waitFor(() => expect(dialog).toHaveFocus());
    await user.click(within(dialog).getByRole("button", { name: "閉じる" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "商品の側から開く" })).toHaveFocus(),
    );
  });

  it("開いた中身に何点入っているかを添える", async () => {
    useCartStore.setState({ isOpen: true });

    render(<CartHeaderDrawer cart={CART} />);

    expect(await screen.findByText(`${CART.lines.length} 点入っています。`)).toBeVisible();
  });

  it("空のカートでは、入っていないことを添える", async () => {
    useCartStore.setState({ isOpen: true });

    render(<CartHeaderDrawer cart={EMPTY_CART} />);

    expect(await screen.findByText("商品が入っていません。")).toBeVisible();
  });

  it("閉じる操作で中身を閉じる", async () => {
    const user = userEvent.setup();

    useCartStore.setState({ isOpen: true });
    render(<CartHeaderDrawer cart={CART} />);

    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByRole("button", { name: "閉じる" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("a11y 自動検査に違反しない", async () => {
    useCartStore.setState({ isOpen: true });

    const { baseElement } = render(<CartHeaderDrawer cart={CART} />);

    await screen.findByRole("dialog");

    expect((await axe(baseElement)).violations).toEqual([]);
  });
});
