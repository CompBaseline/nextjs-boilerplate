// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { SearchDialog, type SearchDialogProps } from "./search-dialog";

function show(overrides: Partial<Omit<SearchDialogProps, "onOpenChange" | "onSearch">> = {}) {
  const props = {
    failure: null,
    initialPullRequest: null,
    loading: false,
    notice: null,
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

beforeEach(() => {
  vi.spyOn(window.history, "back").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "");
});

describe("SearchDialog", () => {
  it("開くと番号の欄に居て、Enter で読み込む", async () => {
    const { onSearch } = show();
    expect(field()).toHaveFocus();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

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

  it.each([
    { name: "変換中と伝える", init: { isComposing: true } },
    { name: "変換中と伝えず、決まった番号で送る", init: { keyCode: 229 } },
  ])("$name 確定の Enter では読み込まない", ({ init }) => {
    show({ initialPullRequest: 7 });

    expect(fireEvent.keyDown(field(), { key: "Enter", ...init })).toBe(false);
    expect(fireEvent.keyDown(field(), { key: "Enter" })).toBe(true);
  });

  it("読み込む間は待っていると示し、番号を変えさせず、もう 1 度は読み込まない", () => {
    const { onSearch } = show({ initialPullRequest: 7, loading: true, failure: "前の失敗" });

    expect(field()).toHaveAttribute("readonly");
    expect(screen.getByRole("status")).toHaveTextContent("画像を集めています。");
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

  it("投稿した後に開いたら、送ったものを伝える", async () => {
    show({ notice: { title: "送った見出し", message: "#7: コメントを 1 件送りました。" } });

    expect(screen.getByText("送った見出し")).toBeInTheDocument();
    expect(screen.getByText("#7: コメントを 1 件送りました。")).toBeInTheDocument();
    expect((await axe(document.body)).violations).toEqual([]);
  });
});
