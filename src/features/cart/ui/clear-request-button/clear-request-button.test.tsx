// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { CartClearRequestProvider, useCartClearRequest } from "../../clear-request";
import { focusCart } from "../../focus-target";
import { CartClearRequestButton } from "./clear-request-button";

/** 外枠に届いた求めを文字で出す。 */
function Requested() {
  return (
    <output>{useCartClearRequest().pending === "own" ? "求められた" : "求められていない"}</output>
  );
}

function renderButton() {
  return render(
    <CartClearRequestProvider>
      <CartClearRequestButton />
      <Requested />
    </CartClearRequestProvider>,
  );
}

describe("CartClearRequestButton", () => {
  it("押すと、確認を開くよう外枠に求める", async () => {
    renderButton();

    expect(screen.getByRole("status")).toHaveTextContent("求められていない");

    await userEvent.click(screen.getByRole("button", { name: "カートを空にする" }));

    expect(screen.getByRole("status")).toHaveTextContent(/^求められた$/);
  });

  it("確認が閉じた後の focus を受け取る", () => {
    renderButton();

    focusCart("main");

    expect(screen.getByRole("button", { name: "カートを空にする" })).toHaveFocus();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderButton();

    expect((await axe(container)).violations).toEqual([]);
  });
});
