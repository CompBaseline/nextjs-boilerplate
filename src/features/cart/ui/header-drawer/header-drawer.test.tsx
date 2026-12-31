// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { addToCartAction } = vi.hoisted(() => ({ addToCartAction: vi.fn() }));

vi.mock("@/capabilities/use-media-query", () => ({ useMediaQuery: () => true }));
vi.mock("../../facade/add-to-cart/add-to-cart", () => ({ addToCartAction }));
vi.mock("../../actions", () => ({
  clearCartAction: vi.fn(),
  removeCartItemAction: vi.fn(),
  setCartItemQuantityAction: vi.fn(),
}));

import { PersonalWatch } from "@/components/personal-content";
import { hideableArea } from "@/components/personal-layer.fixture";
import type { Cart } from "@/model/cart/cart";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import type { PersonalDrawing, PersonalView } from "@/model/viewer";
import { useCartStore } from "@/stores/cart-store";

import { CART, CART_WITHOUT_PURCHASABLE, EMPTY_CART } from "../../cart.fixture";
import { failedAddition } from "../../facade/add-to-cart/add-to-cart.fixture";
import { AddToCartButton } from "../../facade/add-to-cart/add-to-cart-button";
import { AddToCartMemoryProvider } from "../../facade/add-to-cart/add-to-cart-memory";
import type { AddToCartState } from "../../facade/add-to-cart/form-state";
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

const PRODUCT = { id: "p-new", name: "編組ケーブル" };
const REASON = "いまは追加できません。";
const ADDITION_FAILED = "編組ケーブル をカートに追加できませんでした";

/** 商品のボタンと、引き出しを並べた画面。 */
function ShopScreen({ cart = CART }: { readonly cart?: Cart }) {
  return (
    <AddToCartMemoryProvider>
      <AddToCartButton productId={PRODUCT.id} productName={PRODUCT.name} stockQuantity={3} />
      <CartHeaderToggle count={cart.lines.length} />
      <CartHeaderDrawer cart={cart} onReady={ignore} />
    </AddToCartMemoryProvider>
  );
}

/** 何もしない。 */
function ignore() {}

/** 商品のボタンを押して引き出しを開き、答えを保留する。 */
async function addAndHold() {
  const { promise, resolve } = Promise.withResolvers<AddToCartState>();
  addToCartAction.mockReturnValueOnce(promise);
  const button = screen.getByRole("button", { name: "カートに追加" });
  await userEvent.click(button);
  const dialog = await screen.findByRole("dialog", { name: "カート" });

  return {
    button,
    dialog: within(dialog),
    answer: (state: AddToCartState) => act(async () => resolve(state)),
  };
}

/** カートの入口のボタン。 */
function entrance(): HTMLElement {
  return screen.getByRole("button", { name: /カート.*開く/ });
}

beforeEach(() => {
  addToCartAction.mockReset();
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

  // ----- 開いている間に届いた、追加の失敗 -----
  it("開いている間に届いた失敗を、商品名を添えて、先へ進む導線の上に出し、focus は動かさない", async () => {
    render(<ShopScreen />);
    const { dialog, answer } = await addAndHold();
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveFocus());
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();

    await answer(failedAddition(REASON));

    const alert = dialog.getByRole("alert");
    expect(alert).toHaveTextContent(ADDITION_FAILED);
    expect(alert).toHaveTextContent(REASON);
    expect(dialog.getByRole("heading", { name: "カート" }).compareDocumentPosition(alert)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(alert.compareDocumentPosition(dialog.getByRole("link", { name: "購入手続きへ" }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(screen.getByRole("dialog")).toHaveFocus();
  });

  it("結果の分からない失敗では、追加できなかったと言い切らない", async () => {
    render(<ShopScreen />);
    const { dialog, answer } = await addAndHold();

    await answer(withOpenSubmission(failedAddition(REASON), PRODUCT.id));

    expect(dialog.getByRole("alert")).toHaveTextContent(
      "編組ケーブル をカートに追加した結果を確認できませんでした",
    );
  });

  it("空のカートでも、失敗を出す", async () => {
    render(<ShopScreen cart={EMPTY_CART} />);
    const { dialog, answer } = await addAndHold();

    await answer(failedAddition(REASON));

    expect(dialog.getByRole("alert")).toHaveTextContent(ADDITION_FAILED);
  });

  it("理由の無い失敗では、見出しごと出さない", async () => {
    render(<ShopScreen />);
    const { dialog, answer } = await addAndHold();

    await answer(failedAddition(null));

    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("閉じるとボタンの下にだけ残り、次に開いたときには出さない", async () => {
    const user = userEvent.setup();
    render(<ShopScreen />);
    const { dialog, answer } = await addAndHold();
    await answer(failedAddition(REASON));

    await user.click(dialog.getByRole("button", { name: "閉じる" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent("カートに追加できませんでした");
    expect(screen.queryByText(ADDITION_FAILED)).not.toBeInTheDocument();

    await user.click(entrance());
    expect(within(await screen.findByRole("dialog")).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("失敗だけを操作した人の物として囲み、続けて失敗したら作り直し、違う人になったら中身を残して捨てる", async () => {
    const arrive = vi.fn<(id: string, drawing: PersonalDrawing, element: Element) => void>();
    const watcher = {
      arrive,
      leave: vi.fn(),
      isShown: () => true,
      reveal: () => true,
      isConfirmed: () => true,
      hear: vi.fn(),
    };
    const draw = (view: PersonalView) => (
      <PersonalWatch
        views={{ views: new Map(arrive.mock.calls.map(([id]) => [id, view])), reasons: new Set() }}
        watcher={watcher}
      >
        <ShopScreen />
      </PersonalWatch>
    );
    const arrivedIn = (panel: HTMLElement) =>
      new Set(
        arrive.mock.calls.filter(([, , element]) => panel.contains(element)).map(([id]) => id),
      );
    const { rerender } = render(draw({ kind: "shown" }));
    const { button, dialog, answer } = await addAndHold();
    await answer(failedAddition("前の理由"));
    const first = arrivedIn(screen.getByRole("dialog"));
    expect(first.size).toBe(1);

    addToCartAction.mockResolvedValueOnce(failedAddition("次の理由", { renderId: "render-2" }));
    // 開いた引き出しの後ろは押せない。続けて届く失敗を作るため、ボタンを直に動かす。
    await act(async () => button.click());
    expect(dialog.getByRole("alert")).toHaveTextContent("次の理由");
    const second = arrivedIn(screen.getByRole("dialog"));
    expect(second.size).toBe(1);
    expect(second).not.toEqual(first);

    rerender(draw({ kind: "discarded", reason: "changed" }));
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    expect(dialog.getByRole("link", { name: "購入手続きへ" })).toBeVisible();
  });

  it("失敗を出した状態で a11y 自動検査に違反しない", async () => {
    const { baseElement } = render(<ShopScreen />);
    const { answer } = await addAndHold();
    await answer(failedAddition(REASON));

    expect((await axe(baseElement)).violations).toEqual([]);
  });

  it("a11y 自動検査に違反しない", async () => {
    useCartStore.setState({ isOpen: true });

    const { baseElement } = renderDrawer(CART);

    await screen.findByRole("dialog");

    expect((await axe(baseElement)).violations).toEqual([]);
  });
});
