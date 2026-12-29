// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { use } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../actions", () => ({
  clearCartAction: vi.fn(),
  removeCartItemAction: vi.fn(),
  setCartItemQuantityAction: vi.fn(),
}));

const { useMediaQuery } = vi.hoisted(() => ({ useMediaQuery: vi.fn<() => boolean>() }));

const { loading } = vi.hoisted(() => ({ loading: { current: Promise.resolve() } }));

// 読み込みの終わりをテストが決めるため、中身は本物のまま、描く前に待たせる。
vi.mock("../header-drawer/header-drawer", async (importOriginal) => {
  const { CartHeaderDrawer } =
    await importOriginal<typeof import("../header-drawer/header-drawer")>();

  return {
    CartHeaderDrawer: (props: CartHeaderDrawerProps) => {
      note("中身を描き始めた");
      use(loading.current);
      note("中身を描いた");

      return <CartHeaderDrawer {...props} />;
    },
  };
});

vi.mock("@/capabilities/use-media-query", () => ({ useMediaQuery }));

import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import { diagnose, note, reportTo } from "@/components/overlay-probe.fixture";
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
  loading.current = Promise.resolve();
});

useCartStore.subscribe(({ isOpen }) => {
  const callers = (new Error().stack ?? "").split("\n").filter((line) => line.includes("/src/"));
  note(
    `カートの開閉 ${isOpen} ${callers
      .slice(1, 5)
      .map((line) => line.trim().split("/").at(-1))
      .join(" < ")}`,
  );
});

reportTo((text) => process.stdout.write(text));

describe("CartHeaderAction（診断）", () => {
  it(
    "読み込むあいだに押してから別の画面へ移ると、読み終えても開かない",
    diagnose("カート 移る（ファイルの先頭）", async () => {
      const pending = Promise.withResolvers<void>();

      loading.current = pending.promise;
      useMediaQuery.mockReturnValue(true);
      overlayHistoryStore.sync("/products?");
      render(<CartHeaderAction cart={CART} />);
      await userEvent.click(await screen.findByRole("button", { name: /カート.*開く/ }));
      expect(useCartStore.getState().isOpen).toBe(true);

      act(() => overlayHistoryStore.sync("/purchases?"));
      await act(async () => pending.resolve());

      await waitFor(() =>
        expect(screen.getByRole("button", { name: /カート.*開く/ })).toHaveAttribute(
          "aria-haspopup",
          "dialog",
        ),
      );
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    }),
  );
});
