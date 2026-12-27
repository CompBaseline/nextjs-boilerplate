// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { startTransition, useCallback } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FILTER_KEY,
  type ProductListSelection,
  toProductListHref,
} from "../facade/list-url/list-url";

const { push, replace } = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace }) }));

import { ProductFilterDraftProvider, useProductFilterDraft } from "./filter-draft";

/** 下書きの中身と操作だけを出す部品。 */
function Probe() {
  const { draft, requested, pending, change, commit, amend, clear, apply, applyInPlace } =
    useProductFilterDraft();
  const select = useCallback(() => {
    change({ ...draft, [FILTER_KEY.CATEGORY]: ["10"] });
  }, [change, draft]);
  const selectNow = useCallback(() => {
    commit({ ...draft, [FILTER_KEY.CATEGORY]: ["20"] });
  }, [commit, draft]);
  const sortNow = useCallback(() => {
    amend((current) => ({ ...current, [FILTER_KEY.SORT]: "publishedAt" }));
  }, [amend]);

  return (
    <>
      <p>{JSON.stringify(draft)}</p>
      <p>{`pending: ${String(pending)}`}</p>
      <p>{`requested: ${toProductListHref(requested)}`}</p>
      <button onClick={select} type="button">
        分類を選ぶ
      </button>
      <button onClick={selectNow} type="button">
        分類を選んで反映
      </button>
      <button onClick={sortNow} type="button">
        並び替える
      </button>
      <button onClick={clear} type="button">
        外す
      </button>
      <button onClick={apply} type="button">
        反映
      </button>
      <button onClick={applyInPlace} type="button">
        積まずに反映
      </button>
    </>
  );
}

function renderProbe(selection: ProductListSelection = {}) {
  return render(
    <ProductFilterDraftProvider selection={selection}>
      <Probe />
    </ProductFilterDraftProvider>,
  );
}

function shownDraft(): Record<string, string | readonly string[]> {
  return JSON.parse(screen.getAllByText(/^\{/)[0]?.textContent ?? "{}");
}

let settle: (() => void) | undefined;

/**
 * 一覧の応答を届かないままにする。
 *
 * @returns 応答を届かせる関数。
 */
function holdResponse(): () => void {
  const { promise, resolve } = Promise.withResolvers<void>();

  settle = resolve;
  push.mockImplementation(() => {
    startTransition(() => promise);
  });

  return resolve;
}

beforeEach(() => {
  push.mockReset();
  replace.mockReset();
});

afterEach(async () => {
  await act(async () => settle?.());
  settle = undefined;
});

describe("ProductFilterDraftProvider", () => {
  it("いま効いている条件を下書きの初期値にする", () => {
    renderProbe({ [FILTER_KEY.KEYWORD]: "鞄" });

    expect(shownDraft()).toEqual({ [FILTER_KEY.KEYWORD]: "鞄" });
  });

  it("条件を変えると下書きだけが変わり、一覧へは移らない", async () => {
    renderProbe();

    await userEvent.click(screen.getByRole("button", { name: "分類を選ぶ" }));

    expect(shownDraft()).toEqual({ [FILTER_KEY.CATEGORY]: ["10"] });
    expect(push).not.toHaveBeenCalled();
  });

  it("反映を押した時点で、組み立てた条件の URL へ移る", async () => {
    renderProbe({ [FILTER_KEY.KEYWORD]: "鞄" });

    await userEvent.click(screen.getByRole("button", { name: "分類を選ぶ" }));
    await userEvent.click(screen.getByRole("button", { name: "反映" }));

    expect(push).toHaveBeenCalledWith("/products?categoryCodes=10&keyword=%E9%9E%84");
  });

  it("差し替えと同時に反映すると、その条件の URL へ移る", async () => {
    renderProbe({ [FILTER_KEY.KEYWORD]: "鞄" });

    await userEvent.click(screen.getByRole("button", { name: "分類を選んで反映" }));

    expect(push).toHaveBeenCalledWith("/products?categoryCodes=20&keyword=%E9%9E%84");
  });

  it("差し替えと同時に反映しても、下書きは差し替えた条件を保つ", async () => {
    renderProbe();

    await userEvent.click(screen.getByRole("button", { name: "分類を選んで反映" }));

    expect(shownDraft()).toEqual({ [FILTER_KEY.CATEGORY]: ["20"] });
  });

  it("積まずに反映すると、履歴を増やさずに同じ URL へ移る", async () => {
    renderProbe({ [FILTER_KEY.KEYWORD]: "鞄" });

    await userEvent.click(screen.getByRole("button", { name: "分類を選ぶ" }));
    await userEvent.click(screen.getByRole("button", { name: "積まずに反映" }));

    expect(replace).toHaveBeenCalledWith("/products?categoryCodes=10&keyword=%E9%9E%84");
    expect(push).not.toHaveBeenCalled();
  });

  it("応答を待つあいだに条件の一部を変えると、先の変更に重ねる", async () => {
    holdResponse();
    renderProbe({ [FILTER_KEY.KEYWORD]: "bag" });

    await userEvent.click(screen.getByRole("button", { name: "分類を選んで反映" }));
    await userEvent.click(screen.getByRole("button", { name: "並び替える" }));

    expect(push).toHaveBeenLastCalledWith(
      "/products?categoryCodes=20&keyword=bag&sort=publishedAt",
    );
    expect(screen.getByText("pending: true")).toBeInTheDocument();
  });

  it("応答を待つあいだに条件を反映すると、先に変えた並びに重ねる", async () => {
    holdResponse();
    renderProbe();

    await userEvent.click(screen.getByRole("button", { name: "並び替える" }));
    await userEvent.click(screen.getByRole("button", { name: "分類を選んで反映" }));

    expect(push).toHaveBeenLastCalledWith("/products?categoryCodes=20&sort=publishedAt");
  });

  it("条件の一部を変えるとき、確定していない入力は反映しない", async () => {
    renderProbe();

    await userEvent.click(screen.getByRole("button", { name: "分類を選ぶ" }));
    await userEvent.click(screen.getByRole("button", { name: "並び替える" }));

    expect(push).toHaveBeenCalledWith("/products?sort=publishedAt");
    expect(shownDraft()).toEqual({
      [FILTER_KEY.CATEGORY]: ["10"],
      [FILTER_KEY.SORT]: "publishedAt",
    });
  });

  it("応答を待つあいだだけ、反映しようとしている条件を先に示す", async () => {
    const respond = holdResponse();
    renderProbe();

    await userEvent.click(screen.getByRole("button", { name: "並び替える" }));

    expect(screen.getByText("requested: /products?sort=publishedAt")).toBeInTheDocument();

    await act(async () => respond());

    expect(screen.getByText("requested: /products")).toBeInTheDocument();
    expect(screen.getByText("pending: false")).toBeInTheDocument();
  });

  it("応答で効いている条件が変わったら、待ち終わった後もその条件を示す", async () => {
    const respond = holdResponse();
    const { rerender } = renderProbe();

    await userEvent.click(screen.getByRole("button", { name: "並び替える" }));
    rerender(
      <ProductFilterDraftProvider selection={{ [FILTER_KEY.KEYWORD]: "bag" }}>
        <Probe />
      </ProductFilterDraftProvider>,
    );
    await act(async () => respond());

    expect(screen.getByText("pending: false")).toBeInTheDocument();
    expect(screen.getByText("requested: /products?keyword=bag")).toBeInTheDocument();
  });

  it("入力欄が受け持つ条件だけをまとめて外す", async () => {
    renderProbe({ [FILTER_KEY.KEYWORD]: "鞄", [FILTER_KEY.CATEGORY]: ["10"] });

    await userEvent.click(screen.getByRole("button", { name: "外す" }));

    expect(shownDraft()).toEqual({
      [FILTER_KEY.KEYWORD]: "鞄",
      [FILTER_KEY.CATEGORY]: "",
      [FILTER_KEY.MIN_PRICE]: "",
      [FILTER_KEY.MAX_PRICE]: "",
      [FILTER_KEY.MIN_QUANTITY]: "",
      [FILTER_KEY.MAX_QUANTITY]: "",
    });
  });

  it("効いている条件が外から変わったら、下書きを捨ててそちらへ揃える", async () => {
    const { rerender } = renderProbe();

    await userEvent.click(screen.getByRole("button", { name: "分類を選ぶ" }));
    expect(shownDraft()).toEqual({ [FILTER_KEY.CATEGORY]: ["10"] });

    rerender(
      <ProductFilterDraftProvider selection={{ [FILTER_KEY.KEYWORD]: "靴" }}>
        <Probe />
      </ProductFilterDraftProvider>,
    );

    expect(shownDraft()).toEqual({ [FILTER_KEY.KEYWORD]: "靴" });
  });
});

describe("useProductFilterDraft", () => {
  it("供給の中では下書きを返す", () => {
    renderProbe({ [FILTER_KEY.KEYWORD]: "鞄" });

    expect(shownDraft()).toEqual({ [FILTER_KEY.KEYWORD]: "鞄" });
  });

  // ----- 供給の外で読んだとき -----
  it("供給の外で呼ぶと例外を投げる", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(() => render(<Probe />)).toThrow(
      "ProductFilterDraftProvider の外で下書きを読もうとしました",
    );
  });
});
