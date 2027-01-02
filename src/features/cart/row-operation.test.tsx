// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactFormState } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.edge";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRefusalRegion, REFUSED_FOR_VIEWER } from "@/components/personal-content.fixture";

const { setCartItemQuantityAction, removeCartItemAction } = vi.hoisted(() => ({
  setCartItemQuantityAction: vi.fn(),
  /** 画面がつながる前の送信の結果を受け取れる Server Action の代わり。 */
  removeCartItemAction: Object.assign(vi.fn(), {
    $$FORM_ACTION: () => ({ name: "remove", method: "POST", encType: "", data: null }),
    $$IS_SIGNATURE_EQUAL: (answered: string) => answered === "remove",
  }),
}));

vi.mock("./actions", () => ({ setCartItemQuantityAction, removeCartItemAction }));

import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { failedActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";

import { CART_ROW_OPERATION, CartRowResultsContext, useCartRowOperation } from "./row-operation";

function Row({ productId }: { productId: string }) {
  const [state, formAction, isOutcomeOpen] = useCartRowOperation(
    CART_ROW_OPERATION.remove,
    productId,
  );

  return (
    <form action={formAction}>
      <button type="submit">送る</button>
      <p data-testid="status">{state.status}</p>
      <p data-testid="open">{String(isOutcomeOpen)}</p>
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
      const markup = await new Response(stream).text();
      document.body.replaceChildren(
        ...new DOMParser().parseFromString(markup, "text/html").body.childNodes,
      );

      expect(screen.getByTestId("status")).toHaveTextContent(status);
    },
  );
});

describe("useCartRowOperation", () => {
  it("ログインの理由で断られたら、いまの人を 1 度だけ確かめさせる", async () => {
    const { wrapper, countRefusals } = createRefusalRegion();
    removeCartItemAction.mockResolvedValue({ ...REFUSED_FOR_VIEWER, productId: "p-1" });
    render(<Row productId="p-1" />, { wrapper });

    await userEvent.click(screen.getByRole("button", { name: "送る" }));

    await waitFor(() => expect(countRefusals()).toBe(1));
  });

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

  it.each([
    { name: "この行の", target: "p-1", isOpen: true },
    { name: "別の行の", target: "p-2", isOpen: false },
  ])("$name結果の分からない送信が残っていれば $isOpen を返す", async ({ target, isOpen }) => {
    removeCartItemAction.mockResolvedValue(
      withOpenSubmission({ ...failedActionState(), productId: "p-1" }, target),
    );
    render(<Row productId="p-1" />, { wrapper: ScreenPersonBoundary });

    await userEvent.click(screen.getByRole("button"));

    await vi.waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("error"));
    expect(screen.getByTestId("open")).toHaveTextContent(String(isOpen));
  });
});
