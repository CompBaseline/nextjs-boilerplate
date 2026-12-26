// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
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

describe("CompareApp", () => {
  it("番号が無ければ、入れるよう案内して、取りに行かない", () => {
    render(<CompareApp client={client} initialPullRequest={null} />);

    expect(screen.getByText("PR の番号を入れて、読み込んでください。")).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
  });

  it("渡された番号の PR を開き、番号を URL に残す", async () => {
    const { container } = render(<CompareApp client={client} initialPullRequest={7} />);

    expect(screen.getByRole("status")).toHaveTextContent("#7 で動いた画像を集めています。");
    expect(await screen.findByText("#7 題 7")).toBeInTheDocument();
    expect(numberField()).toHaveValue("7");
    expect(window.location.hash).toBe("#pr=7");
    expect((await axe(container)).violations).toEqual([]);
  });

  it("番号の欄で Enter を押すと読み込み、欄から出て、画像の操作へ移れる", async () => {
    const user = userEvent.setup();
    render(<CompareApp client={client} initialPullRequest={null} />);

    await user.type(numberField(), "8{Enter}");

    expect(await screen.findByText("#8 題 8")).toBeInTheDocument();
    expect(numberField()).not.toHaveFocus();
  });

  it("変換を確定する Enter では読み込まない", () => {
    render(<CompareApp client={client} initialPullRequest={null} />);

    expect(fireEvent.keyDown(numberField(), { key: "Enter", isComposing: true })).toBe(false);
    expect(fireEvent.keyDown(numberField(), { key: "Enter" })).toBe(true);
  });

  it("番号と読めなければ、取りに行かずに伝える", async () => {
    const user = userEvent.setup();
    render(<CompareApp client={client} initialPullRequest={null} />);

    await user.type(numberField(), "abc");
    await user.click(screen.getByRole("button", { name: "読み込む（Enter）" }));

    expect(screen.getByText("PR の番号を入れてください。")).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    { failure: new Error("見つかりません"), message: "見つかりません" },
    { failure: "見つかりません", message: "読み込めませんでした。" },
  ])("開けなければ「$message」と伝え、番号を URL に残さない", async ({ failure, message }) => {
    open.mockRejectedValueOnce(failure);
    render(<CompareApp client={client} initialPullRequest={7} />);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(window.location.hash).toBe("");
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
  ])("別の番号を読み込んだ後に届いた、前の番号の$name を使わない", async ({ settle }) => {
    const user = userEvent.setup();
    const first = Promise.withResolvers<Comparison>();
    open.mockReturnValueOnce(first.promise);
    render(<CompareApp client={client} initialPullRequest={7} />);

    await user.clear(numberField());
    await user.type(numberField(), "8{Enter}");
    await screen.findByText("#8 題 8");
    await act(async () => {
      settle(first);
      await first.promise.catch(() => undefined);
    });

    expect(screen.getByText("#8 題 8")).toBeInTheDocument();
    expect(window.location.hash).toBe("#pr=8");
  });
});
