// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import type { Comparison } from "../../../lib/comparison";
import type { CompareClient } from "../client/compare-client";
import { PAGE_SIZE } from "../paging/paging";
import { ComparisonView } from "./comparison-view";

const client = {
  open: vi.fn<CompareClient["open"]>(),
  image: vi.fn<CompareClient["image"]>(() => new Promise(() => undefined)),
};

function comparisonOf(count: number): Comparison {
  return {
    key: "7:a:b",
    pullRequest: 7,
    title: "題",
    merged: false,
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

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

describe("ComparisonView", () => {
  it("一覧で選んだ画像を開く", async () => {
    render(<ComparisonView client={client} comparison={comparisonOf(3)} />);
    expect(screen.getByRole("status")).toHaveTextContent("1 / 3 枚");

    await userEvent.setup().click(screen.getByRole("button", { name: /image-3/ }));

    expect(screen.getByRole("status")).toHaveTextContent("3 / 3 枚");
  });

  it("↓ でページの最後の画像を越えると、一覧も次のページへ移る", async () => {
    const user = userEvent.setup();
    render(<ComparisonView client={client} comparison={comparisonOf(PAGE_SIZE + 1)} />);

    await user.click(screen.getByRole("button", { name: new RegExp(`image-${PAGE_SIZE}変更`) }));
    await user.keyboard("{ArrowDown}");

    expect(screen.getByText("2 / 2 ページ")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /image-/ })).toHaveAttribute("aria-current", "true");
  });

  it("2 ページ目で選んだ名前の画像を開く", async () => {
    const user = userEvent.setup();
    const last = PAGE_SIZE + 2;
    render(<ComparisonView client={client} comparison={comparisonOf(last)} />);

    await user.click(screen.getByRole("button", { name: "次のページ" }));
    client.image.mockClear();
    await user.click(screen.getByRole("button", { name: new RegExp(`image-${last}変更`) }));

    expect(client.image.mock.calls).toEqual([
      ["7:a:b", `before-${last}`],
      ["7:a:b", `after-${last}`],
    ]);
  });

  it("アクセシビリティの違反が無い", async () => {
    const { container } = render(<ComparisonView client={client} comparison={comparisonOf(3)} />);

    expect((await axe(container)).violations).toEqual([]);
  });

  it("動いた画像が無ければ、知らせだけを出す", () => {
    render(<ComparisonView client={client} comparison={comparisonOf(0)} />);

    expect(screen.getByText("この PR で動いた基準画像はありません")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });
});
