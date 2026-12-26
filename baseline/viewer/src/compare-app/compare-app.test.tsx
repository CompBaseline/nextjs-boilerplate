// @vitest-environment jsdom

import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import type { Comparison } from "../../../lib/comparison";
import type { CompareClient } from "../client/compare-client";
import { CompareApp } from "./compare-app";

const open = vi.fn<CompareClient["open"]>();
const client: CompareClient = { open, image: () => new Promise(() => undefined) };

function comparisonOf(pullRequest: number): Comparison {
  return {
    key: `${pullRequest}:a:b`,
    pullRequest,
    title: `題 ${pullRequest}`,
    merged: false,
    before: "a",
    after: "b",
    movement: "moved",
    pointerPullRequest: null,
    images: [{ path: "story/a.png", kind: "changed", before: "a", after: "b" }],
  };
}

beforeEach(() => {
  open.mockReset().mockImplementation(async (pullRequest) => comparisonOf(pullRequest));
  window.history.replaceState(null, "", "/");
  Element.prototype.scrollIntoView = vi.fn();
});

function numberField(): HTMLElement {
  return screen.getByRole("textbox", { name: "PR の番号" });
}

function openedTitle(pullRequest: number): Promise<HTMLElement> {
  return screen.findByRole("button", { name: `#${pullRequest} 題 ${pullRequest}` });
}

describe("CompareApp", () => {
  // ----- 正常系 -----
  it("番号が無ければ、番号を入れるダイアログを出し、取りに行かない", async () => {
    render(<CompareApp client={client} initialPullRequest={null} />);

    expect(numberField()).toHaveFocus();
    expect(open).not.toHaveBeenCalled();
    await userEvent.setup().keyboard("{Escape}");
    expect(
      screen.getByText("PR を開いていません。Ctrl+F で番号を入れてください。"),
    ).toBeInTheDocument();
  });

  it("渡された番号の PR を開き、番号を URL に残す", async () => {
    const { container } = render(<CompareApp client={client} initialPullRequest={7} />);

    expect(screen.getByRole("status")).toHaveTextContent("#7 で動いた画像を集めています。");
    expect(await openedTitle(7)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(window.location.hash).toBe("#pr=7");
    expect((await axe(container)).violations).toEqual([]);
  });

  it("番号を入れて Enter を押すと、読み終えるまで待つ表示にし、読み終えたらダイアログを閉じる", async () => {
    const user = userEvent.setup();
    const loading = Promise.withResolvers<Comparison>();
    open.mockReturnValueOnce(loading.promise);
    render(<CompareApp client={client} initialPullRequest={null} />);

    await user.keyboard("8{Enter}");
    expect(screen.getByRole("button", { name: /画像を集めています/ })).toBeInTheDocument();
    loading.resolve(comparisonOf(8));

    expect(await openedTitle(8)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(window.location.hash).toBe("#pr=8");
  });

  it.each([
    { name: "Ctrl+F", search: () => userEvent.setup().keyboard("{Control>}f{/Control}") },
    {
      name: "番号と題のボタン",
      search: async () => userEvent.setup().click(await openedTitle(7)),
    },
  ])("$name で、別の PR を開くダイアログを出す", async ({ search }) => {
    render(<CompareApp client={client} initialPullRequest={7} />);
    await openedTitle(7);

    await search();
    await userEvent.setup().keyboard("8{Enter}");

    expect(await openedTitle(8)).toBeInTheDocument();
  });

  it("Ctrl を押さない F では、ダイアログを出さない", async () => {
    render(<CompareApp client={client} initialPullRequest={7} />);
    await openedTitle(7);

    await userEvent.setup().keyboard("f");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  // ----- 異常系 -----
  it.each([
    { failure: new Error("見つかりません"), message: "見つかりません" },
    { failure: "見つかりません", message: "読み込めませんでした。" },
  ])("開けなければ「$message」と伝え、番号を URL に残さない", async ({ failure, message }) => {
    open.mockRejectedValueOnce(failure);
    render(<CompareApp client={client} initialPullRequest={7} />);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(window.location.hash).toBe("");
  });

  it("ダイアログから開けなければ、ダイアログの中で伝え、番号を直して読み込める", async () => {
    const user = userEvent.setup();
    open.mockRejectedValueOnce(new Error("見つかりません"));
    render(<CompareApp client={client} initialPullRequest={null} />);

    await user.keyboard("9{Enter}");
    expect(
      await within(screen.getByRole("dialog")).findByText("見つかりません"),
    ).toBeInTheDocument();
    await user.clear(numberField());
    await user.type(numberField(), "8{Enter}");

    expect(await openedTitle(8)).toBeInTheDocument();
  });

  it.each([
    {
      name: "結果",
      settle: (first: PromiseWithResolvers<Comparison>) => first.resolve(comparisonOf(7)),
    },
    {
      name: "失敗",
      settle: (first: PromiseWithResolvers<Comparison>) => first.reject(new Error("切断")),
    },
  ])("番号を渡し直した後に届いた、前の番号の$name を使わない", async ({ settle }) => {
    const first = Promise.withResolvers<Comparison>();
    open.mockReturnValueOnce(first.promise);
    const { rerender } = render(<CompareApp client={client} initialPullRequest={7} />);

    rerender(<CompareApp client={client} initialPullRequest={8} />);
    await openedTitle(8);
    await act(async () => {
      settle(first);
      await first.promise.catch(() => undefined);
    });

    expect(await openedTitle(8)).toBeInTheDocument();
    expect(window.location.hash).toBe("#pr=8");
  });
});
