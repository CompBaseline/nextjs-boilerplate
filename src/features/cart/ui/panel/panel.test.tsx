// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { addToCartAction } = vi.hoisted(() => ({ addToCartAction: vi.fn() }));

vi.mock("../../facade/add-to-cart/add-to-cart", () => ({ addToCartAction }));
vi.mock("../../actions", () => ({
  clearCartAction: vi.fn(),
  removeCartItemAction: vi.fn(),
  setCartItemQuantityAction: vi.fn(),
}));

import { useCartStore } from "@/stores/cart-store";

import { CART, EMPTY_CART } from "../../cart.fixture";
import { failedAddition } from "../../facade/add-to-cart/add-to-cart.fixture";
import { AddToCartButton } from "../../facade/add-to-cart/add-to-cart-button";
import { AddToCartMemoryProvider } from "../../facade/add-to-cart/add-to-cart-memory";
import { CartRemovalNoticeProvider, useCartRemovalNotice } from "../../removal-memory";
import { CartPanel } from "./panel";

/** 取り除きを器へ知らせる引き手。 */
function NotifyButton() {
  const notice = useCartRemovalNotice();
  const notify = useCallback(
    () => notice?.notify({ productId: "p-9", name: "イヤホン", quantity: 1, viewer: "" }, []),
    [notice],
  );

  return (
    <button type="button" onClick={notify}>
      取り除いたことにする
    </button>
  );
}

// 中身は `next/dynamic` で読まれる。先に解決しておかないと、要素を待つ時間の中に module の
// 読み込みが入る（`docs/testing-conventions.md#rendering-a-tree-that-contains-nextdynamic`）。
beforeAll(async () => {
  await import("../contents/contents");
});

beforeEach(() => {
  useCartStore.setState({ isOpen: true });
});

describe("CartPanel", () => {
  it("開いているとき、脇の領域としてカートを出す", async () => {
    render(<CartPanel cart={CART} />);

    expect(await screen.findByRole("complementary", { name: "カート" })).toBeVisible();
  });

  it("開いている間に届いた追加の失敗は、押したボタンの側にだけ出す", async () => {
    addToCartAction.mockResolvedValueOnce(failedAddition("いまは追加できません。"));
    render(
      <AddToCartMemoryProvider>
        <AddToCartButton productId="p-new" productName="編組ケーブル" stockQuantity={3} />
        <CartPanel cart={CART} />
      </AddToCartMemoryProvider>,
    );
    const panel = await screen.findByRole("complementary", { name: "カート" });

    await userEvent.click(screen.getByRole("button", { name: "カートに追加" }));

    expect(panel).not.toContainElement(await screen.findByRole("alert"));
  });

  it("閉じているとき、枠ごと出さない", () => {
    useCartStore.setState({ isOpen: false });

    const { container } = render(<CartPanel cart={CART} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("空のカートでは枠ごと出さない", () => {
    const { container } = render(<CartPanel cart={EMPTY_CART} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("閉じる操作で枠ごと閉じる", async () => {
    const user = userEvent.setup();

    render(<CartPanel cart={CART} />);
    await user.click(screen.getByRole("button", { name: "カートを閉じる" }));

    expect(screen.queryByRole("complementary", { name: "カート" })).not.toBeInTheDocument();
  });

  it("脇に置けない幅では出さない", () => {
    render(<CartPanel cart={CART} />);

    expect(screen.getByRole("complementary", { name: "カート" })).toHaveClass("hidden", "lg:block");
  });

  it("空でも、戻せる明細を抱えているあいだは枠を残す", async () => {
    const user = userEvent.setup();

    render(
      <CartRemovalNoticeProvider>
        <NotifyButton />
        <CartPanel cart={EMPTY_CART} />
      </CartRemovalNoticeProvider>,
    );
    await user.click(screen.getByRole("button", { name: "取り除いたことにする" }));

    expect(screen.getByRole("complementary", { name: "カート" })).toBeVisible();
    expect(await screen.findByRole("status")).toHaveTextContent("イヤホン を削除しました");
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<CartPanel cart={CART} />);

    expect((await axe(container)).violations).toEqual([]);
  });
});
