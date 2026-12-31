// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { use } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

vi.mock("../../actions", () => ({
  clearCartAction: vi.fn(),
  removeCartItemAction: vi.fn(),
  setCartItemQuantityAction: vi.fn(),
}));

const { useMediaQuery } = vi.hoisted(() => ({ useMediaQuery: vi.fn<() => boolean>() }));

const { loading } = vi.hoisted(() => {
  const held: { current: Promise<void> | null } = { current: null };

  return { loading: held };
});

// 読み込みの終わりをテストが決めるため、中身は本物のまま、描く前に待たせる。
vi.mock("../header-drawer/header-drawer", async (importOriginal) => {
  const { CartHeaderDrawer } =
    await importOriginal<typeof import("../header-drawer/header-drawer")>();

  return {
    CartHeaderDrawer: (props: CartHeaderDrawerProps) => {
      if (loading.current !== null) use(loading.current);

      return <CartHeaderDrawer {...props} />;
    },
  };
});

vi.mock("@/capabilities/use-media-query", () => ({ useMediaQuery }));

import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import { mediaBelow } from "@/model/breakpoint";
import { useCartStore } from "@/stores/cart-store";

import { CART } from "../../cart.fixture";
import type { CartHeaderDrawerProps } from "../header-drawer/header-drawer";
import { CartHeaderAction } from "./header-action";

// 被せる姿は `next/dynamic` で読まれる。先に解決しておかないと、要素を待つ時間の中に module の
// 読み込みが入る（`docs/testing-conventions.md#rendering-a-tree-that-contains-nextdynamic`）。
beforeAll(async () => {
  await import("../header-drawer/header-drawer");
});

beforeEach(() => {
  vi.clearAllMocks();
  useMediaQuery.mockReturnValue(false);
  useCartStore.setState({ isOpen: false });
  loading.current = null;
});

describe("CartHeaderAction", () => {
  it("脇に常設できる幅では、中身を被せずに要求だけを立てる", async () => {
    const user = userEvent.setup();

    render(<CartHeaderAction cart={CART} />);
    await user.click(screen.getByRole("button", { name: `カート ${CART.lines.length} 点を開く` }));

    expect(
      screen.getByRole("button", { name: `カート ${CART.lines.length} 点を閉じる` }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("脇に常設できない幅では、読み込むあいだも入口を出し続け、押せば本文へ中身を被せる", async () => {
    const user = userEvent.setup();

    useMediaQuery.mockReturnValue(true);

    render(<CartHeaderAction cart={CART} />);
    await user.click(screen.getByRole("button", { name: /カート.*開く/ }));

    expect(await screen.findByRole("dialog")).toBeVisible();
  });

  it("押し下げた後に読み込みが終わっても、離せば開く", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<void>();

    loading.current = pending.promise;
    useMediaQuery.mockReturnValue(true);
    await act(async () => render(<CartHeaderAction cart={CART} />));
    const entrance = screen.getByRole("button", { name: /カート.*開く/ });
    expect(entrance).not.toHaveAttribute("aria-haspopup");

    await user.pointer({ keys: "[MouseLeft>]", target: entrance });
    await act(async () => pending.resolve());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /カート.*開く/ })).toHaveAttribute(
        "aria-haspopup",
        "dialog",
      ),
    );
    await user.pointer({
      keys: "[/MouseLeft]",
      target: screen.getByRole("button", { name: /カート.*開く/ }),
    });

    expect(await screen.findByRole("dialog")).toBeVisible();
  });

  it("押し下げている間に幅が変わっても、離せば開く", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<CartHeaderAction cart={CART} />);

    await user.pointer({
      keys: "[MouseLeft>]",
      target: screen.getByRole("button", { name: /カート.*開く/ }),
    });
    useMediaQuery.mockReturnValue(true);
    rerender(<CartHeaderAction cart={{ ...CART }} />);
    await user.pointer({
      keys: "[/MouseLeft]",
      target: screen.getByRole("button", { name: /カート.*開く/ }),
    });

    expect(await screen.findByRole("dialog")).toBeVisible();
  });

  it("読み込むあいだに押してから別の画面へ移ると、読み終えても開かない", async () => {
    const pending = Promise.withResolvers<void>();

    loading.current = pending.promise;
    useMediaQuery.mockReturnValue(true);
    overlayHistoryStore.sync("/products?");
    await act(async () => render(<CartHeaderAction cart={CART} />));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /カート.*開く/ })));
    expect(screen.getByRole("button", { name: /カート.*閉じる/ })).toBeVisible();

    await act(async () => overlayHistoryStore.sync("/purchases?"));
    await act(async () => pending.resolve());

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /カート.*開く/ })).toHaveAttribute(
        "aria-haspopup",
        "dialog",
      ),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("引き出しを開いたまま幅が広がっても、脇のカートは開いたままにする", async () => {
    useMediaQuery.mockReturnValue(true);
    const { rerender } = render(<CartHeaderAction cart={CART} />);
    await userEvent.click(screen.getByRole("button", { name: /カート.*開く/ }));
    await screen.findByRole("dialog");

    useMediaQuery.mockReturnValue(false);
    rerender(<CartHeaderAction cart={{ ...CART }} />);

    expect(await screen.findByRole("button", { name: /カート.*閉じる/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    { name: "引き出しは閉じる", isNarrow: true, isOpen: false },
    { name: "脇のカートは開いたままにする", isNarrow: false, isOpen: true },
  ])("検索条件だけが変わると、$name", async ({ isNarrow, isOpen }) => {
    useMediaQuery.mockReturnValue(isNarrow);
    overlayHistoryStore.sync("/products?");
    render(<CartHeaderAction cart={CART} />);
    await userEvent.click(screen.getByRole("button", { name: /カート.*開く/ }));
    await waitFor(() => expect(screen.queryAllByRole("dialog")).toHaveLength(isNarrow ? 1 : 0));

    act(() => overlayHistoryStore.sync("/products?keyword=lamp"));

    expect(useCartStore.getState().isOpen).toBe(isOpen);
  });

  it("どちらの姿でも点数は 1 か所だけに出す", () => {
    render(<CartHeaderAction cart={CART} />);

    expect(screen.getAllByText(String(CART.lines.length))).toHaveLength(1);
  });

  it("帯の判定は脇に置ける幅の境界で行う", () => {
    render(<CartHeaderAction cart={CART} />);

    expect(useMediaQuery).toHaveBeenCalledWith(mediaBelow("lg"));
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<CartHeaderAction cart={CART} />);

    expect((await axe(container)).violations).toEqual([]);
  });
});
