// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import type { ProductId } from "@/model/product/product";
import { EARPHONE_LINE } from "../../../checkout.fixture";
import type { LineChange } from "../../../shown-lines";
import { OrderChanges } from "./order-changes";

const { productId } = EARPHONE_LINE;
const NAME = "いまの名前";
const BASE = { kind: "changed", productId, name: NAME } as const;

function renderChange(change: LineChange, shownNames: ReadonlyMap<ProductId, string> = new Map()) {
  return render(<OrderChanges changes={[change]} shownNames={shownNames} />);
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

  it("無くなった明細は、画面が見せていた名前で出す", () => {
    renderChange({ kind: "removed", productId }, new Map([[productId, "前の名前"]]));

    expect(screen.getByRole("listitem")).toHaveTextContent(/^前の名前: カートから無くなりました$/);
  });

  it("いまの名前が読めるときは、画面が見せていた名前より優先する", () => {
    renderChange(
      { kind: "unavailable", productId, name: NAME },
      new Map([[productId, "前の名前"]]),
    );

    expect(screen.getByRole("listitem")).toHaveTextContent(/^いまの名前: /);
  });

  it("いまの名前が読めなければ、画面が見せていた名前で出す", () => {
    renderChange(
      { kind: "unavailable", productId, name: null },
      new Map([[productId, "前の名前"]]),
    );

    expect(screen.getByRole("listitem")).toHaveTextContent(/^前の名前: /);
  });

  it("どちらの名前も無ければ、名前を表示できない商品と出す", () => {
    renderChange({ kind: "removed", productId });

    expect(screen.getByRole("listitem")).toHaveTextContent(/^名前を表示できない商品: /);
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderChange({ kind: "removed", productId });

    expect((await axe(container)).violations).toEqual([]);
  });
});
