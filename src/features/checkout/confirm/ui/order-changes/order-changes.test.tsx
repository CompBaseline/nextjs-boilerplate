// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { EARPHONE_LINE, WATCH_LINE } from "../../../checkout.fixture";
import type { LineChange } from "../../../shown-lines";
import { OrderChanges } from "./order-changes";

const { productId } = EARPHONE_LINE;
const NAME = "いまの名前";
const BASE = { kind: "changed", productId, name: NAME } as const;

function renderChange(change: LineChange) {
  return render(<OrderChanges changes={[change]} />);
}

describe("OrderChanges", () => {
  it("単価だけが変わった明細は、前と今の単価だけを出す", () => {
    renderChange({
      ...BASE,
      before: { unitPrice: "19.99", quantity: 1 },
      after: { unitPrice: "99.99", quantity: 1 },
    });

    expect(screen.getByRole("listitem")).toHaveTextContent(/^いまの名前: \$19\.99 → \$99\.99$/);
  });

  it("数量だけが変わった明細は、前と今の数量だけを出す", () => {
    renderChange({
      ...BASE,
      before: { unitPrice: "19.99", quantity: 1 },
      after: { unitPrice: "19.99", quantity: 3 },
    });

    expect(screen.getByRole("listitem")).toHaveTextContent(/^いまの名前: 1 個 → 3 個$/);
  });

  it("単価と数量の両方が変わった明細は、両方を出す", () => {
    renderChange({
      ...BASE,
      before: { unitPrice: "19.99", quantity: 1 },
      after: { unitPrice: "99.99", quantity: 3 },
    });

    expect(screen.getByRole("listitem")).toHaveTextContent(
      /^いまの名前: \$19\.99 → \$99\.99、1 個 → 3 個$/,
    );
  });

  it("読めない単価は、金額不明と出す", () => {
    renderChange({
      ...BASE,
      before: { unitPrice: null, quantity: 1 },
      after: { unitPrice: "99.99", quantity: 1 },
    });

    expect(screen.getByRole("listitem")).toHaveTextContent(/^いまの名前: 金額不明 → \$99\.99$/);
  });

  it("加わった明細は、加わったことと単価と数量を出す", () => {
    renderChange({
      kind: "added",
      productId,
      name: NAME,
      after: { unitPrice: "12.00", quantity: 2 },
    });

    expect(screen.getByRole("listitem")).toHaveTextContent(
      /^いまの名前: 注文に加わりました（\$12\.00、2 個）$/,
    );
  });

  it("買えなくなった明細は、購入できなくなったことを出す", () => {
    renderChange({ kind: "unavailable", productId, name: NAME });

    expect(screen.getByRole("listitem")).toHaveTextContent(/^いまの名前: 購入できなくなりました$/);
  });

  it("無くなった明細は、カートから無くなったことを出す", () => {
    renderChange({ kind: "removed", productId, name: NAME });

    expect(screen.getByRole("listitem")).toHaveTextContent(
      /^いまの名前: カートから無くなりました$/,
    );
  });

  it("種類の違う変化を、渡された順に 1 件ずつ並べる", () => {
    render(
      <OrderChanges
        changes={[
          { kind: "removed", productId, name: "1 つ目" },
          { kind: "unavailable", productId: WATCH_LINE.productId, name: "2 つ目" },
        ]}
      />,
    );

    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "1 つ目: カートから無くなりました",
      "2 つ目: 購入できなくなりました",
    ]);
  });

  it("一覧を、キーボードで移れる名前つきの領域に置く", async () => {
    renderChange({ kind: "removed", productId, name: NAME });

    await userEvent.tab();

    expect(screen.getByRole("group", { name: "変わった内容" })).toHaveFocus();
  });

  it("名前が無ければ、名前を表示できない商品と出す", () => {
    renderChange({ kind: "removed", productId, name: null });

    expect(screen.getByRole("listitem")).toHaveTextContent(/^名前を表示できない商品: /);
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderChange({ kind: "removed", productId, name: null });

    expect((await axe(container)).violations).toEqual([]);
  });
});
