// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { SearchDialog, type SearchDialogProps } from "./search-dialog";

function show(overrides: Partial<Omit<SearchDialogProps, "onOpenChange" | "onSearch">> = {}) {
  const props = {
    failure: null,
    initialPullRequest: null,
    loading: false,
    onOpenChange: vi.fn(),
    onSearch: vi.fn(),
    open: true,
    ...overrides,
  };
  render(<SearchDialog {...props} />);

  return props;
}

function field(): HTMLElement {
  return screen.getByRole("textbox", { name: "PR の番号" });
}

describe("SearchDialog", () => {
  // ----- 正常系 -----
  it("開くと番号の欄に居て、Enter で読み込む", async () => {
    const { onSearch } = show();
    expect(field()).toHaveFocus();

    await userEvent.setup().keyboard("8{Enter}");

    expect(onSearch.mock.calls).toEqual([[8]]);
    expect((await axe(document.body)).violations).toEqual([]);
  });

  it("はじめに開いた番号は選ばれた状態で出し、打てば置き換わる", async () => {
    const { onSearch } = show({ initialPullRequest: 7 });
    expect(field()).toHaveValue("7");

    await userEvent.setup().keyboard("8{Enter}");

    expect(onSearch.mock.calls).toEqual([[8]]);
  });

  it("変換を確定する Enter では読み込まない", () => {
    show();

    expect(fireEvent.keyDown(field(), { key: "Enter", isComposing: true })).toBe(false);
    expect(fireEvent.keyDown(field(), { key: "Enter" })).toBe(true);
  });

  it("読み込む間は待っていると示し、番号を変えさせず、もう 1 度は読み込まない", () => {
    const { onSearch } = show({ initialPullRequest: 7, loading: true, failure: "前の失敗" });

    expect(field()).toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: /画像を集めています/ })).toBeInTheDocument();
    expect(screen.queryByText("前の失敗")).not.toBeInTheDocument();
    fireEvent.submit(field());
    expect(onSearch).not.toHaveBeenCalled();
  });

  it("Esc で閉じるよう伝える", async () => {
    const { onOpenChange } = show();

    await userEvent.setup().keyboard("{Escape}");

    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  // ----- 異常系 -----
  it("番号と読めなければ読み込まずに伝え、読める番号を入れたら伝えるのをやめる", async () => {
    const user = userEvent.setup();
    const { onSearch } = show();

    await user.keyboard("abc{Enter}");
    expect(screen.getByText("PR の番号を入れてください。")).toBeInTheDocument();
    expect(onSearch).not.toHaveBeenCalled();

    await user.clear(field());
    await user.keyboard("8{Enter}");
    expect(screen.queryByText("PR の番号を入れてください。")).not.toBeInTheDocument();
  });

  it("読み込めなかった理由を伝える", () => {
    show({ failure: "見つかりません" });

    expect(screen.getByText("見つかりません")).toBeInTheDocument();
  });
});
