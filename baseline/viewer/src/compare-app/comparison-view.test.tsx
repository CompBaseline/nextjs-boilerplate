// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import type { Comparison, OpenedComparison } from "../../../lib/comparison";
import type { CompareClient } from "../client/compare-client";
import { PAGE_SIZE } from "../paging/paging";
import { ComparisonView, type ComparisonViewProps } from "./comparison-view";

const client = {
  image: vi.fn<CompareClient["image"]>(() => new Promise(() => undefined)),
  post: vi.fn<CompareClient["post"]>(),
};

function comparisonOf(count: number): Comparison {
  return {
    key: "7:a:b",
    pullRequest: 7,
    title: "題",
    merged: false,
    open: true,
    head: "c",
    before: "a",
    after: "b",
    movement: count === 0 ? "unmoved" : "moved",
    pointerPullRequest: null,
    images: Array.from({ length: count }, (_, index) => ({
      path: `story/image-${index + 1}.png`,
      kind: "changed",
      before: `before-${index + 1}`,
      after: `after-${index + 1}`,
    })),
  };
}

function position(): HTMLElement {
  const [first] = screen.getAllByRole("status");
  if (first === undefined) throw new Error("枚数の表示がありません");

  return first;
}

function openedOf(count: number): OpenedComparison {
  return {
    comparison: comparisonOf(count),
    opening: 1,
    repository: "owner/name",
    readOnlyReason: null,
    statusPosted: false,
  };
}

beforeEach(() => {
  vi.spyOn(window.history, "back").mockImplementation(() => undefined);
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "");
});

function show(opened: OpenedComparison, overrides: Partial<ComparisonViewProps> = {}) {
  const calls = { onHelp: vi.fn(), onPosted: vi.fn(), onPostingChange: vi.fn() };
  const props = { client, opened, posting: false, ...calls, ...overrides };

  return { ...render(<ComparisonView {...props} />), ...calls, props };
}

describe("ComparisonView", () => {
  it("一覧で選んだ画像を開く", async () => {
    show(openedOf(3));
    expect(position()).toHaveTextContent("1 / 3 枚");

    await userEvent.setup().click(screen.getByRole("button", { name: /image-3/ }));

    expect(position()).toHaveTextContent("3 / 3 枚");
  });

  it("↓ でページの最後の画像を越えると、一覧も次のページへ移る", async () => {
    const user = userEvent.setup();
    show(openedOf(PAGE_SIZE + 1));

    await user.click(screen.getByRole("button", { name: new RegExp(`image-${PAGE_SIZE}変更`) }));
    await user.keyboard("{ArrowDown}");

    expect(screen.getByText("2 / 2 ページ")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /image-/ })).toHaveAttribute("aria-current", "true");
  });

  it("2 ページ目で選んだ名前の画像を開く", async () => {
    const user = userEvent.setup();
    const last = PAGE_SIZE + 2;
    show(openedOf(last));

    await user.click(screen.getByRole("button", { name: "次のページ" }));
    client.image.mockClear();
    await user.click(screen.getByRole("button", { name: new RegExp(`image-${last}変更`) }));

    expect(client.image.mock.calls).toEqual([
      ["7:a:b", `before-${last}`],
      ["7:a:b", `after-${last}`],
    ]);
  });

  it("アクセシビリティの違反が無い", async () => {
    const { container } = show(openedOf(3));

    expect((await axe(container)).violations).toEqual([]);
  });

  it("動いた画像が無ければ、知らせだけを出す", () => {
    show(openedOf(0));

    expect(screen.getByText("この PR で動いた基準画像はありません")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("投稿の確認を出す指示を受けたら、書いたものを送り、送り終えたら伝える", async () => {
    const user = userEvent.setup();
    client.post.mockResolvedValueOnce({
      commented: true,
      posted: true,
      comments: 1,
      labelled: false,
      verdict: null,
      labelKept: false,
      failure: null,
    });
    const { onPosted, rerender, props } = show(openedOf(1));
    await user.click(screen.getByRole("button", { name: "コメントを入力（Space）" }));
    await user.keyboard("余白");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    rerender(<ComparisonView {...props} posting={true} />);
    await user.click(screen.getByRole("button", { name: "はい" }));

    expect(client.post.mock.lastCall?.[1]).toMatchObject({ comments: [{ text: "余白" }] });
    expect(onPosted).toHaveBeenCalledOnce();
  });

  it.each([true, false])(
    "前に状況を送ったか（%s）で、何も書いていなくても送れるかを決める",
    (statusPosted) => {
      show({ ...openedOf(1), statusPosted }, { posting: true });

      expect(screen.getByRole("button", { name: "はい" }).matches(":enabled")).toBe(statusPosted);
    },
  );

  it("投稿の確認で「いいえ」を選ぶと、閉じるよう頼む", async () => {
    const { onPostingChange } = show(openedOf(1), { posting: true });

    await userEvent.setup().click(screen.getByRole("button", { name: "いいえ" }));

    expect(onPostingChange.mock.calls).toEqual([[false]]);
  });

  it("見るだけの起動なら、確認でその理由を伝える", () => {
    show({ ...openedOf(1), readOnlyReason: "投稿できません。" }, { posting: true });

    expect(screen.getByText("投稿できません。")).toBeInTheDocument();
  });
});
