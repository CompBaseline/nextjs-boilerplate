// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { hydrateRoot, type ReactFormState } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.edge";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { serverAction } = vi.hoisted(() => ({
  /** 画面がつながる前の送信の結果を受け取れる Server Action の代わり。 */
  serverAction: (id: string) =>
    Object.assign(async () => ({ status: "idle" }), {
      $$FORM_ACTION: () => ({ name: id, method: "POST", encType: "", data: null }),
      $$IS_SIGNATURE_EQUAL: (answered: string) => answered === id,
    }),
}));

vi.mock("../../actions", () => ({
  setCartItemQuantityAction: serverAction("set-quantity"),
  removeCartItemAction: serverAction("remove"),
}));

import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { failedActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";

import type { CartActionState } from "../../actions";
import { CART_ROW_OPERATION, useCartRowOperation } from "../../row-operation";
import { CartActionError } from "../action-error/action-error";
import { CartMissingRowError, CartRowResults } from "./row-results";

const REASON = "ログインしている人が変わりました。";
const REFUSED: CartActionState = { ...failedActionState({ formError: REASON }), productId: "p-1" };

function Row({ productId }: { productId: string }) {
  const [state, , isOutcomeOpen] = useCartRowOperation(CART_ROW_OPERATION.setQuantity, productId);

  return (
    <section aria-label={productId}>
      <CartActionError
        isOutcomeOpen={isOutcomeOpen}
        state={state}
        title={CART_ROW_OPERATION.setQuantity.failureTitle}
      />
    </section>
  );
}

/** 画面がつながる前の送信への応答として描き、つなぐ先の要素と、つなぐときに渡す結果を返す。 */
async function answer(
  element: ReactElement,
  state: CartActionState,
  resultPath: string,
  actionId: string,
) {
  const formState: ReactFormState = JSON.parse(
    JSON.stringify([state, `p${resultPath}`, actionId, 0]),
  );
  const stream = await renderToReadableStream(<main>{element}</main>, { formState });
  const markup = await new Response(stream).text();
  document.body.replaceChildren(
    ...new DOMParser().parseFromString(markup, "text/html").body.childNodes,
  );

  return { container: screen.getByRole("main"), formState };
}

describe("CartMissingRowError", () => {
  it("操作した行が無ければ、理由を出す", async () => {
    const { container } = render(
      <CartMissingRowError
        presentProductIds={["p-2"]}
        state={REFUSED}
        title="削除できませんでした"
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(`削除できませんでした${REASON}`);
    expect((await axe(container)).violations).toEqual([]);
  });

  it.each<{ name: string; state: CartActionState }>([
    { name: "まだ送っていない", state: { status: "idle" } },
    { name: "操作した行がある", state: { ...REFUSED, productId: "p-2" } },
    { name: "どの行の操作か分からない", state: failedActionState({ formError: REASON }) },
  ])("$nameなら、何も出さない", ({ state }) => {
    const { container } = render(
      <CartMissingRowError
        presentProductIds={["p-2"]}
        state={state}
        title="削除できませんでした"
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("操作した行が無く、その結果が分からないなら、できなかったとは言い切らない", () => {
    render(
      <CartMissingRowError
        presentProductIds={[]}
        state={withOpenSubmission(REFUSED, "p-1")}
        title="削除できませんでした"
      />,
      { wrapper: ScreenPersonBoundary },
    );

    expect(screen.getByRole("alert")).toHaveTextContent(`結果を確認できませんでした${REASON}`);
  });
});

describe("CartRowResults", () => {
  it("届いたときに行があれば、その行が後で消えても、本文の上には出さない", async () => {
    const withRow = (
      <CartRowResults presentProductIds={["p-1"]}>
        <Row productId="p-1" />
      </CartRowResults>
    );
    const { container, formState } = await answer(
      withRow,
      REFUSED,
      CART_ROW_OPERATION.setQuantity.resultPath,
      "set-quantity",
    );
    const root = await act(async () => hydrateRoot(container, withRow, { formState }));
    expect(screen.getByRole("region", { name: "p-1" })).toHaveTextContent(REASON);

    await act(async () =>
      root.render(<CartRowResults presentProductIds={[]}>{null}</CartRowResults>),
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => root.unmount());
  });

  it("つながる前に操作した行が残っていれば、その行にだけ理由を出す", async () => {
    await answer(
      <CartRowResults presentProductIds={["p-1", "p-2"]}>
        <Row productId="p-1" />
        <Row productId="p-2" />
      </CartRowResults>,
      REFUSED,
      CART_ROW_OPERATION.setQuantity.resultPath,
      "set-quantity",
    );

    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("region", { name: "p-1" })).toHaveTextContent(REASON);
  });

  it.each([
    [CART_ROW_OPERATION.setQuantity.failureTitle, CART_ROW_OPERATION.setQuantity, "set-quantity"],
    [CART_ROW_OPERATION.matchStock.failureTitle, CART_ROW_OPERATION.matchStock, "set-quantity"],
    [CART_ROW_OPERATION.remove.failureTitle, CART_ROW_OPERATION.remove, "remove"],
  ])(
    "つながる前に操作した行が無くなっていれば、本文の上に「%s」と理由を出す",
    async (title, operation, actionId) => {
      await answer(
        <CartRowResults presentProductIds={["p-2"]}>
          <Row productId="p-2" />
        </CartRowResults>,
        REFUSED,
        operation.resultPath,
        actionId,
      );

      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(screen.getByRole("alert")).toHaveTextContent(`${title}${REASON}`);
      expect(screen.getByRole("region", { name: "p-2" })).toBeEmptyDOMElement();
    },
  );
});
