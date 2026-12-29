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
  it.each([
    { name: "引き出しは閉じる", isNarrow: true, isOpen: false },
    { name: "脇のカートは開いたままにする", isNarrow: false, isOpen: true },
  ])(
    "検索条件だけが変わると、$name",
    diagnose("カート 検索条件（ファイルの先頭）", async ({ isNarrow, isOpen }) => {
      useMediaQuery.mockReturnValue(isNarrow);
      overlayHistoryStore.sync("/products?");
      render(<CartHeaderAction cart={CART} />);
      await userEvent.click(screen.getByRole("button", { name: /カート.*開く/ }));
      await waitFor(() => expect(screen.queryAllByRole("dialog")).toHaveLength(isNarrow ? 1 : 0));

      act(() => overlayHistoryStore.sync("/products?keyword=lamp"));

      expect(useCartStore.getState().isOpen).toBe(isOpen);
    }),
  );
});
