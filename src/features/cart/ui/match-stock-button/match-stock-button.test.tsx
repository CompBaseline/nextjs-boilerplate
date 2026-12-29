// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { ScreenPersonBoundary, viewersToSend } from "@/components/viewer-boundary.fixture";
import { type ActionState, failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { setCartItemQuantityAction } = vi.hoisted(() => ({
  setCartItemQuantityAction:
    vi.fn<(previous: ActionState<void>, formData: FormData) => Promise<ActionState<void>>>(),
}));

vi.mock("../../actions", () => ({ setCartItemQuantityAction, removeCartItemAction: vi.fn() }));

import { CartMatchStockButton } from "./match-stock-button";

const PRODUCT_ID = "0195f0c2-0000-7000-8000-000000000001";

/** 在庫 2 個に対して、名前つきで置いた操作。 */
function renderButton() {
  return render(
    <CartMatchStockButton availableQuantity={2} label="イヤホン" productId={PRODUCT_ID} />,
    { wrapper: ScreenPersonBoundary },
  );
}

beforeEach(() => {
  setCartItemQuantityAction.mockReset();
  setCartItemQuantityAction.mockResolvedValue(succeededActionState(undefined));
});

describe("CartMatchStockButton", () => {
  it("合わせる先の数を文言に出す", () => {
    renderButton();

    expect(
      screen.getByRole("button", { name: "イヤホン を在庫の 2 個に合わせる" }),
    ).toHaveTextContent("在庫の 2 個に合わせる");
  });

  it("押すと対象の商品と、いま買える数を送る", async () => {
    const user = userEvent.setup();

    renderButton();
    await user.click(screen.getByRole("button"));

    const formData = setCartItemQuantityAction.mock.calls.at(-1)?.[1];

    expect(formData?.get("productId")).toBe(PRODUCT_ID);
    expect(formData?.get("quantity")).toBe("2");
  });

  it("送信中は押せなくする", async () => {
    const user = userEvent.setup();
    let settle: (() => void) | undefined;

    setCartItemQuantityAction.mockReturnValue(
      new Promise((resolve) => {
        settle = () => resolve(succeededActionState(undefined));
      }),
    );

    renderButton();
    await user.click(screen.getByRole("button"));

    expect(await screen.findByRole("button")).toHaveAttribute("aria-disabled", "true");

    settle?.();
    await waitFor(() => expect(screen.getByRole("button")).not.toHaveAttribute("aria-disabled"));
  });
  it("失敗したとき、その操作の隣に理由を出す", async () => {
    const user = userEvent.setup();

    setCartItemQuantityAction.mockResolvedValue(
      failedActionState({ formError: "現在サービスを利用できません。" }),
    );

    renderButton();
    await user.click(screen.getByRole("button"));

    expect(await screen.findByText("数量を合わせられませんでした")).toBeVisible();
    expect(screen.getByText("現在サービスを利用できません。")).toBeVisible();
  });

  it("失敗した後に合わせる数が無くなっても、理由を残す", async () => {
    const user = userEvent.setup();
    setCartItemQuantityAction.mockResolvedValue(
      failedActionState({ formError: "現在サービスを利用できません。" }),
    );
    const { rerender } = renderButton();
    await user.click(screen.getByRole("button"));

    rerender(
      <CartMatchStockButton availableQuantity={null} label="イヤホン" productId={PRODUCT_ID} />,
    );

    expect(screen.getByText("現在サービスを利用できません。")).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([null, 0])("合わせる数が %s なら、何も出さない", (availableQuantity) => {
    const { container } = render(
      <CartMatchStockButton
        availableQuantity={availableQuantity}
        label="イヤホン"
        productId={PRODUCT_ID}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("送信していない間は失敗の文言を出さない", () => {
    renderButton();

    expect(screen.queryByText("数量を合わせられませんでした")).not.toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderButton();

    expect((await axe(container)).violations).toEqual([]);
  });

  it("送信に、画面を開いた人の値を載せる", () => {
    renderButton();

    expect(viewersToSend()).toEqual([SCREEN_PERSON.reference]);
  });

  it.each([
    { name: "この商品への", productId: PRODUCT_ID, title: "結果を確認できませんでした" },
    { name: "別の商品への", productId: "p-other", title: "数量を合わせられませんでした" },
  ])(
    "$name結果の分からない送信が残っていれば、見出しは「$title」",
    async ({ productId, title }) => {
      setCartItemQuantityAction.mockResolvedValue(
        withOpenSubmission(failedActionState({ formError: "応答がありません。" }), productId),
      );

      render(
        <CartMatchStockButton availableQuantity={2} label="イヤホン" productId={PRODUCT_ID} />,
        { wrapper: ScreenPersonBoundary },
      );
      await userEvent.click(
        screen.getByRole("button", { name: "イヤホン を在庫の 2 個に合わせる" }),
      );

      expect(await screen.findByText(title)).toBeVisible();
      expect(screen.getAllByRole("alert")).toHaveLength(1);
    },
  );
});
