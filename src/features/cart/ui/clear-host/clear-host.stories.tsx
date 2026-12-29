import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { mocked, userEvent, within } from "storybook/test";

import { APP_SHELL_MAIN_ID } from "@/components/shell/app-shell/app-shell.definition";
import { AppShellMenu } from "@/components/shell/app-shell/app-shell-menu";
import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState } from "@/model/action-state";
import { useCartStore } from "@/stores/cart-store";

import { type CartActionState, clearCartAction } from "../../actions";
import { CART } from "../../cart.fixture";
import { CartClearRequestProvider } from "../../clear-request";
import { CartHeaderDrawer } from "../header-drawer/header-drawer";
import { CartClearHost } from "./clear-host";

const RESPONSE_DELAY_MS = 4_000;

const FAILED: CartActionState = failedActionState({
  formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
  kind: ErrorKind.UNAVAILABLE,
});

const meta = {
  title: "Features/Cart/ClearHost",
  component: CartClearHost,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 640 },
      description: {
        component: [
          "カートを空にする確認の持ち主です。**外枠に 1 つだけ置く**ので、drawer が閉じても、画面を移っても、送信の結果を受け取れます。",
          "ここでは header の入口と drawer を並べ、押すと確認が開く所までを見せます。",
        ].join(""),
      },
    },
  },
  globals: { viewport: { value: "mobile2", isRotated: false } },
  decorators: [
    (Story) => {
      useCartStore.setState({ isOpen: false });

      return (
        <ScreenPersonBoundary>
          <CartClearRequestProvider>
            <header className="flex items-center justify-between border-b p-2">
              <AppShellMenu items={[{ href: "/products", label: "商品" }]} />
              <CartHeaderDrawer cart={CART} />
            </header>
            <main className="p-4" id={APP_SHELL_MAIN_ID}>
              本文
            </main>
            <Story />
          </CartClearRequestProvider>
        </ScreenPersonBoundary>
      );
    },
  ],
} satisfies Meta<typeof CartClearHost>;

export default meta;
type Story = StoryObj<typeof meta>;

/** drawer の中の操作から確認を開いた状態。drawer の上に重なる。 */
export const OverDrawer: Story = {
  play: async ({ canvasElement }) => {
    const body = within(document.body);

    await userEvent.click(within(canvasElement).getByRole("button", { name: /カート .*を開く/ }));
    await userEvent.click(await body.findByRole("button", { name: "カートを空にする" }));
    await body.findByRole("alertdialog");
  },
};

/**
 * 応答が遅れて失敗する状態。手で試すときに使う。
 *
 * @remarks
 * 送ってから 4 秒後に失敗が届きます。その間に drawer を閉じるか、メニューを開いて待ちます。
 */
export const LateFailure: Story = {
  beforeEach: () => {
    mocked(clearCartAction).mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(FAILED), RESPONSE_DELAY_MS)),
    );
  },
};
