// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactFormState } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.edge";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { setCartItemQuantityAction, removeCartItemAction } = vi.hoisted(() => ({
  setCartItemQuantityAction: vi.fn(),
  /** 画面がつながる前の送信の結果を受け取れる Server Action の代わり。 */
  removeCartItemAction: Object.assign(vi.fn(), {
    $$FORM_ACTION: () => ({ name: "remove", method: "POST", encType: "", data: null }),
    $$IS_SIGNATURE_EQUAL: (answered: string) => answered === "remove",
  }),
}));

vi.mock("./actions", () => ({ setCartItemQuantityAction, removeCartItemAction }));

import { failedActionState } from "@/model/action-state";

import { CART_ROW_OPERATION, CartRowResultsContext, useCartRowOperation } from "./row-operation";

function Row({ productId }: { productId: string }) {
  const [state, formAction] = useCartRowOperation(CART_ROW_OPERATION.remove, productId);

  return (
    <form action={formAction}>
      <button type="submit">送る</button>
      <p data-testid="status">{state.status}</p>
    </form>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  document.body.replaceChildren();
});

describe("CartRowResultsContext", () => {
  it.each([
    { isShared: true, status: "error" },
    { isShared: false, status: "idle" },
  ])(
    "値が $isShared のとき、操作ごとの場所に届いた結果の状態は $status になる",
    async ({ isShared, status }) => {
      const formState: ReactFormState = JSON.parse(
        JSON.stringify([
          { ...failedActionState(), productId: "p-1" },
          `p${CART_ROW_OPERATION.remove.resultPath}`,
          "remove",
          0,
        ]),
      );

      const stream = await renderToReadableStream(
        <CartRowResultsContext value={isShared}>
          <Row productId="p-1" />
        </CartRowResultsContext>,
        { formState },
      );
      const markup = `<body>${await new Response(stream).text()}`;
      document.body.replaceChildren(
        ...new DOMParser().parseFromString(markup, "text/html").body.childNodes,
      );

      expect(screen.getByTestId("status")).toHaveTextContent(status);
    },
  );
});

describe("useCartRowOperation", () => {
  it.each([
    { name: "この行への結果", answered: "p-1", status: "error" },
    { name: "どの行への結果か分からない失敗", answered: undefined, status: "error" },
    { name: "別の行への結果", answered: "p-2", status: "idle" },
  ])("$name を受けたら $status にする", async ({ answered, status }) => {
    removeCartItemAction.mockResolvedValue({ ...failedActionState(), productId: answered });
    render(<Row productId="p-1" />);

    await userEvent.click(screen.getByRole("button"));

    await vi.waitFor(() => expect(removeCartItemAction).toHaveBeenCalledOnce());
    expect(await screen.findByTestId("status")).toHaveTextContent(status);
  });
});
