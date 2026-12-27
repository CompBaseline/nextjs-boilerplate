// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { startTransition } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { FILTER_KEY } from "../../../facade/list-url/list-url";
import type { FilterOption } from "../../query";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

import type { ProductListSelection } from "../../../facade/list-url/list-url";
import { ProductFilterDraftProvider } from "../../filter-draft";
import { ProductSortSelect } from "./sort-select";

const OPTIONS: readonly FilterOption[] = [
  { value: "", label: "新着順" },
  { value: "publishedAt", label: "古い順" },
];

/** 下書きの供給の中に置いた並び替え。 */
function Sort({ selection }: { selection: ProductListSelection }) {
  return (
    <ProductFilterDraftProvider selection={selection}>
      <ProductSortSelect options={OPTIONS} />
    </ProductFilterDraftProvider>
  );
}

/**
 * 並び替えのセレクトボックスを取得する。
 *
 * @returns 並び替えの要素。
 */
function field(): HTMLElement {
  return screen.getByLabelText("並び替え");
}

let settle: (() => void) | undefined;

describe("ProductSortSelect", () => {
  beforeEach(() => {
    push.mockReset();
  });

  afterEach(async () => {
    await act(async () => settle?.());
    settle = undefined;
  });

  it("選んだ時点で一覧の URL へ移る", async () => {
    render(<Sort selection={{}} />);

    await userEvent.selectOptions(field(), "publishedAt");

    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/products?sort=publishedAt");
  });

  it("いま効いている他の条件を引き継ぐ", async () => {
    render(<Sort selection={{ [FILTER_KEY.KEYWORD]: "鞄", [FILTER_KEY.CATEGORY]: "10" }} />);

    await userEvent.selectOptions(field(), "publishedAt");

    expect(push).toHaveBeenCalledWith(
      "/products?categoryCodes=10&keyword=%E9%9E%84&sort=publishedAt",
    );
  });

  it("いま効いている並びを選択状態にする", () => {
    render(<Sort selection={{ [FILTER_KEY.SORT]: "publishedAt" }} />);

    expect(field()).toHaveValue("publishedAt");
  });

  it("並びの指定が無ければ既定の並びを選択状態にする", () => {
    render(<Sort selection={{}} />);

    expect(field()).toHaveValue("");
  });

  it("読み進めた位置を持ち越さない", async () => {
    render(<Sort selection={{ after: "cursor-1", first: "48" }} />);

    await userEvent.selectOptions(field(), "publishedAt");

    expect(push).toHaveBeenCalledWith("/products?sort=publishedAt");
  });

  it("既定の並びは URL に載せない", async () => {
    render(<Sort selection={{ [FILTER_KEY.SORT]: "publishedAt" }} />);

    await userEvent.selectOptions(field(), "");

    expect(push).toHaveBeenCalledWith("/products");
  });

  it("応答を待つあいだも focus を保ち、選んだ並びを見せたまま待っていることを伝える", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    settle = resolve;
    push.mockImplementation(() => {
      startTransition(() => promise);
    });
    render(<Sort selection={{}} />);

    field().focus();
    await userEvent.selectOptions(field(), "publishedAt");

    expect(field()).toHaveFocus();
    expect(field()).toBeEnabled();
    expect(field()).toHaveAttribute("aria-busy", "true");
    expect(field()).toHaveValue("publishedAt");

    await act(async () => settle?.());

    expect(field()).toHaveAttribute("aria-busy", "false");
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<Sort selection={{}} />);

    expect((await axe(container)).violations).toEqual([]);
  });
});
