// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { startTransition } from "react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import type { AdminProductListConditions } from "../../query";
import { AdminProductKeywordField } from "./keyword-field";

const NO_CONDITIONS: AdminProductListConditions = {
  keyword: "",
  categoryCodes: [],
  statusCodes: [],
  discontinued: null,
};

function renderField(conditions: AdminProductListConditions = NO_CONDITIONS) {
  return render(<AdminProductKeywordField conditions={conditions} />);
}

function input(): HTMLElement {
  return screen.getByRole("searchbox", { name: "商品名・説明で探す" });
}

function submit(): HTMLElement {
  return screen.getByRole("button", { name: "検索" });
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

/**
 * 戻る操作で、履歴の 1 件へ移る。
 *
 * @param href - 移った先の URL
 */
function traverseTo(href: string): void {
  const { href: before } = window.location;

  onTestFinished(() => window.history.replaceState(null, "", before));
  window.history.replaceState(null, "", href);
  act(() => {
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

describe("AdminProductKeywordField", () => {
  beforeEach(() => {
    push.mockReset();
  });

  afterEach(async () => {
    await act(async () => settle?.());
    settle = undefined;
  });

  it("いま効いている検索語を入力欄に出す", () => {
    renderField({ ...NO_CONDITIONS, keyword: "イヤホン" });

    expect(input()).toHaveValue("イヤホン");
  });

  it("打鍵しただけでは検索しない", async () => {
    renderField();

    await userEvent.type(input(), "イヤホン");

    expect(push).not.toHaveBeenCalled();
  });

  it("送信すると一覧の URL へ移る", async () => {
    renderField();

    await userEvent.type(input(), "イヤホン");
    await userEvent.click(submit());

    expect(push).toHaveBeenCalledWith(
      "/admin/products?keyword=%E3%82%A4%E3%83%A4%E3%83%9B%E3%83%B3",
    );
  });

  it("前後の空白を落として送る", async () => {
    renderField();

    await userEvent.type(input(), "  鞄  ");
    await userEvent.click(submit());

    expect(push).toHaveBeenCalledWith("/admin/products?keyword=%E9%9E%84");
  });

  it("いま効いている他の条件を引き継ぐ", async () => {
    renderField({ ...NO_CONDITIONS, categoryCodes: ["1"] });

    await userEvent.type(input(), "鞄");
    await userEvent.click(submit());

    expect(push).toHaveBeenCalledWith("/admin/products?keyword=%E9%9E%84&categoryCodes=1");
  });

  it("何も効いていない状態では空のまま送れない", () => {
    renderField();

    expect(submit()).toBeDisabled();
  });

  it("効いている検索語があれば空のまま送れる", () => {
    renderField({ ...NO_CONDITIONS, keyword: "鞄" });

    expect(submit()).toBeEnabled();
  });

  it("効いている検索語を消しても、外すために送れる", async () => {
    renderField({ ...NO_CONDITIONS, keyword: "鞄" });

    await userEvent.clear(input());

    expect(submit()).toBeEnabled();
  });

  it("入力を消したうえで何も効いていなければ送れない", async () => {
    renderField();

    await userEvent.type(input(), "鞄");
    await userEvent.clear(input());

    expect(submit()).toBeDisabled();
  });

  it("送信後、遷移の完了を待つ間の打鍵を巻き戻さない", async () => {
    holdResponse();
    const { rerender } = renderField();

    await userEvent.type(input(), "shoe");
    await userEvent.click(submit());
    await userEvent.type(input(), "s");
    rerender(<AdminProductKeywordField conditions={{ ...NO_CONDITIONS, keyword: "shoe" }} />);

    expect(input()).toHaveValue("shoes");
  });

  it("効いている検索語が外れたら入力欄も空になる", () => {
    const { rerender } = renderField({ ...NO_CONDITIONS, keyword: "鞄" });

    rerender(<AdminProductKeywordField conditions={NO_CONDITIONS} />);

    expect(input()).toHaveValue("");
  });

  it("いま効いている検索語を送り直した後でも、外れてから戻ったらその検索語を出す", async () => {
    const applied = { ...NO_CONDITIONS, keyword: "鞄" };
    const { rerender } = renderField(applied);

    await userEvent.click(submit());
    rerender(<AdminProductKeywordField conditions={NO_CONDITIONS} />);
    rerender(<AdminProductKeywordField conditions={applied} />);

    expect(input()).toHaveValue("鞄");
  });

  it("届かないまま待ち終わった検索語が後から効いたら、入力欄を揃える", async () => {
    const respond = holdResponse();
    const { rerender } = renderField();

    await userEvent.type(input(), "shoe");
    await userEvent.click(submit());
    await act(async () => respond());
    await userEvent.type(input(), "s");
    rerender(<AdminProductKeywordField conditions={{ ...NO_CONDITIONS, keyword: "shoe" }} />);

    expect(input()).toHaveValue("shoe");
  });

  it("送った検索語が効く前に分類だけが変わったら、打ちかけを残し、後からその検索語が効けば揃える", async () => {
    holdResponse();
    const { rerender } = renderField();

    await userEvent.type(input(), "shoe");
    await userEvent.click(submit());
    await userEvent.type(input(), "s");
    rerender(<AdminProductKeywordField conditions={{ ...NO_CONDITIONS, categoryCodes: ["10"] }} />);
    expect(input()).toHaveValue("shoes");

    rerender(<AdminProductKeywordField conditions={{ ...NO_CONDITIONS, keyword: "shoe" }} />);

    expect(input()).toHaveValue("shoe");
  });

  it("送った検索語を待つ間に、戻る操作で同じ検索語へ移ったら、入力欄を揃える", async () => {
    holdResponse();
    const { rerender } = renderField();

    await userEvent.type(input(), "shoe");
    await userEvent.click(submit());
    await userEvent.type(input(), "s");
    traverseTo("/admin/products?keyword=shoe");
    rerender(<AdminProductKeywordField conditions={{ ...NO_CONDITIONS, keyword: "shoe" }} />);

    expect(input()).toHaveValue("shoe");
  });

  it("検索語を外して待つ間に、検索語が重複した URL へ戻ったら、入力欄を空に揃える", async () => {
    holdResponse();
    const { rerender } = renderField({ ...NO_CONDITIONS, keyword: "shoe" });

    await userEvent.clear(input());
    await userEvent.click(submit());
    await userEvent.type(input(), "hat");
    traverseTo("/admin/products?keyword=shoe&keyword=bag");
    rerender(<AdminProductKeywordField conditions={NO_CONDITIONS} />);

    expect(input()).toHaveValue("");
  });

  it("送った検索語を待つ間に、検索語の変わらない履歴の移動があっても、打鍵を残す", async () => {
    holdResponse();
    const { rerender } = renderField();

    await userEvent.type(input(), "shoe");
    await userEvent.click(submit());
    await userEvent.type(input(), "s");
    traverseTo("/admin/products?categoryCodes=10");
    rerender(<AdminProductKeywordField conditions={{ ...NO_CONDITIONS, keyword: "shoe" }} />);

    expect(input()).toHaveValue("shoes");
  });

  it("送った検索語が効く前に別の条件へ移ったら、後からその検索語が効いても入力欄を揃える", async () => {
    holdResponse();
    const { rerender } = renderField();

    await userEvent.type(input(), "鞄");
    await userEvent.click(submit());
    rerender(<AdminProductKeywordField conditions={{ ...NO_CONDITIONS, keyword: "靴" }} />);
    rerender(<AdminProductKeywordField conditions={{ ...NO_CONDITIONS, keyword: "鞄" }} />);

    expect(input()).toHaveValue("鞄");
  });

  it("a11y 検査を通る", async () => {
    const { container } = renderField();

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
