// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { PRICE_RANGE_MAX, PRICE_RANGE_MIN } from "../../price-range";
import { ProductPriceField } from "./price-field";

/**
 * 価格の下限を選ぶセレクトボックスを取得する。
 *
 * @returns 下限のセレクトボックス要素。
 */
function low(): HTMLElement {
  return screen.getByLabelText("価格の下限", { selector: "select" });
}

/**
 * 価格の上限を選ぶセレクトボックスを取得する。
 *
 * @returns 上限のセレクトボックス要素。
 */
function high(): HTMLElement {
  return screen.getByLabelText("価格の上限", { selector: "select" });
}

/**
 * スライダーの上限のつまみを押し、2 目盛り手前まで滑らせて、押したままにする。
 *
 * @param container - 描いた先の要素。
 * @returns 指を離す関数。
 */
async function dragHighThumb(container: HTMLElement): Promise<() => Promise<void>> {
  const slider = container.querySelector('[data-slot="slider"]');

  if (slider === null) throw new Error("スライダーが無い");

  slider.getBoundingClientRect = () => new DOMRect(0, 0, PRICE_RANGE_MAX * 10, 16);

  const user = userEvent.setup();
  const target = screen.getByRole("slider", { name: "価格の上限" });

  await user.pointer([
    { coords: { clientX: PRICE_RANGE_MAX * 10 }, keys: "[MouseLeft>]", target },
    { coords: { clientX: (PRICE_RANGE_MAX - 2) * 10 }, target },
  ]);

  return () => user.pointer({ keys: "[/MouseLeft]", target });
}

describe("ProductPriceField", () => {
  it("同じ範囲を選択とスライダーの 2 つの操作面で出す", () => {
    render(<ProductPriceField onChange={vi.fn()} value={[PRICE_RANGE_MIN, PRICE_RANGE_MAX]} />);

    expect(screen.getAllByRole("combobox")).toHaveLength(2);
    expect(screen.getAllByRole("slider")).toHaveLength(2);
  });

  it("端の位置を指定なしとして見せる", () => {
    render(<ProductPriceField onChange={vi.fn()} value={[PRICE_RANGE_MIN, PRICE_RANGE_MAX]} />);

    expect(low()).toHaveValue(String(PRICE_RANGE_MIN));
    expect(screen.getByRole("option", { name: "下限なし" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "上限なし" })).toBeInTheDocument();
  });

  it("下限に上限なしの端を選ばせない", () => {
    render(<ProductPriceField onChange={vi.fn()} value={[PRICE_RANGE_MIN, PRICE_RANGE_MAX]} />);

    expect(within(low()).queryByRole("option", { name: "上限なし" })).not.toBeInTheDocument();
  });

  it("上限に下限なしの端を選ばせない", () => {
    render(<ProductPriceField onChange={vi.fn()} value={[PRICE_RANGE_MIN, PRICE_RANGE_MAX]} />);

    expect(within(high()).queryByRole("option", { name: "下限なし" })).not.toBeInTheDocument();
  });

  it("下限を選ぶと、その位置を確定として伝える", async () => {
    const onChange = vi.fn();
    render(<ProductPriceField onChange={onChange} value={[PRICE_RANGE_MIN, PRICE_RANGE_MAX]} />);

    await userEvent.selectOptions(low(), "2");

    expect(onChange).toHaveBeenCalledWith([2, PRICE_RANGE_MAX]);
  });

  it("上限より後ろの下限を選ぶと、上限もそこまで押し上げる", async () => {
    const onChange = vi.fn();
    render(<ProductPriceField onChange={onChange} value={[PRICE_RANGE_MIN, 3]} />);

    await userEvent.selectOptions(low(), "5");

    expect(onChange).toHaveBeenCalledWith([5, 5]);
  });

  it("下限より前の上限を選ぶと、下限もそこまで引き下げる", async () => {
    const onChange = vi.fn();
    render(<ProductPriceField onChange={onChange} value={[5, PRICE_RANGE_MAX]} />);

    await userEvent.selectOptions(high(), "2");

    expect(onChange).toHaveBeenCalledWith([2, 2]);
  });

  it("下限以降の上限を選んでも、下限は動かさない", async () => {
    const onChange = vi.fn();
    render(<ProductPriceField onChange={onChange} value={[2, PRICE_RANGE_MAX]} />);

    await userEvent.selectOptions(high(), "5");

    expect(onChange).toHaveBeenCalledWith([2, 5]);
  });

  it("外から来た位置を選択が映す", () => {
    render(<ProductPriceField onChange={vi.fn()} value={[2, 5]} />);

    expect(low()).toHaveValue("2");
    expect(high()).toHaveValue("5");
  });

  it("スライダーの端に、どちらの端かが判る名前を与える", () => {
    render(<ProductPriceField onChange={vi.fn()} value={[PRICE_RANGE_MIN, PRICE_RANGE_MAX]} />);

    expect(screen.getByRole("slider", { name: "価格の下限" })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "価格の上限" })).toBeInTheDocument();
  });

  it("矢印キーでスライダーを動かすと変更後の位置を伝える", async () => {
    const onChange = vi.fn();
    render(<ProductPriceField onChange={onChange} value={[PRICE_RANGE_MIN, PRICE_RANGE_MAX]} />);

    screen.getByRole("slider", { name: "価格の下限" }).focus();
    await userEvent.keyboard("{ArrowRight}");

    expect(onChange).toHaveBeenCalledWith([PRICE_RANGE_MIN + 1, PRICE_RANGE_MAX]);
  });

  it("滑らせている間は、外へ伝えずに自分の位置を映す", async () => {
    const onChange = vi.fn();
    const { container } = render(
      <ProductPriceField onChange={onChange} value={[PRICE_RANGE_MIN, PRICE_RANGE_MAX]} />,
    );

    await dragHighThumb(container);

    expect(high()).toHaveValue(String(PRICE_RANGE_MAX - 2));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("指を離すと、離した位置を 1 回だけ伝え、外から来る位置を映す", async () => {
    const onChange = vi.fn();
    const { container, rerender } = render(
      <ProductPriceField onChange={onChange} value={[PRICE_RANGE_MIN, PRICE_RANGE_MAX]} />,
    );

    const release = await dragHighThumb(container);
    await release();

    expect(onChange.mock.calls).toEqual([[[PRICE_RANGE_MIN, PRICE_RANGE_MAX - 2]]]);
    expect(high()).toHaveValue(String(PRICE_RANGE_MAX));

    rerender(
      <ProductPriceField onChange={onChange} value={[PRICE_RANGE_MIN, PRICE_RANGE_MAX - 3]} />,
    );

    expect(high()).toHaveValue(String(PRICE_RANGE_MAX - 3));
    expect(screen.getByRole("slider", { name: "価格の上限" })).toHaveAttribute(
      "aria-valuenow",
      String(PRICE_RANGE_MAX - 3),
    );
  });

  it("矢印キーで動かすと、その位置を 1 回だけ伝え、外から来る位置を映す", async () => {
    const onChange = vi.fn();
    render(<ProductPriceField onChange={onChange} value={[PRICE_RANGE_MIN, PRICE_RANGE_MAX]} />);

    screen.getByRole("slider", { name: "価格の上限" }).focus();
    await userEvent.keyboard("{ArrowLeft}");

    expect(onChange.mock.calls).toEqual([[[PRICE_RANGE_MIN, PRICE_RANGE_MAX - 1]]]);
    expect(high()).toHaveValue(String(PRICE_RANGE_MAX));
  });

  it("セレクトボックスで選び直すと、スライダーが持っていた位置を捨てる", async () => {
    const { container, rerender } = render(
      <ProductPriceField onChange={vi.fn()} value={[PRICE_RANGE_MIN, PRICE_RANGE_MAX]} />,
    );

    await dragHighThumb(container);
    await userEvent.selectOptions(low(), "2");
    rerender(<ProductPriceField onChange={vi.fn()} value={[2, PRICE_RANGE_MAX]} />);

    expect(high()).toHaveValue(String(PRICE_RANGE_MAX));
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<ProductPriceField onChange={vi.fn()} value={[2, 5]} />);

    expect((await axe(container)).violations).toEqual([]);
  });
});
