// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import type { Comparison } from "../../../lib/comparison";
import { ComparisonNotice } from "./comparison-notice";

const comparison: Comparison = {
  key: "7:a:b",
  pullRequest: 7,
  title: "題",
  merged: false,
  open: true,
  head: "c",
  before: "a",
  after: "b",
  movement: "moved",
  pointerPullRequest: null,
  images: [{ path: "story/a.png", kind: "added", before: null, after: "x" }],
};

describe("ComparisonNotice", () => {
  it("そのまま見比べられるときは、何も出さない", () => {
    const { container } = render(<ComparisonNotice comparison={comparison} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("取り込み先も動いていれば、merge 済みでも画像が無くても、それを先に伝える", () => {
    render(
      <ComparisonNotice
        comparison={{ ...comparison, images: [], merged: true, movement: "diverged" }}
      />,
    );

    expect(screen.getByText("取り込み先の基準画像も動いています")).toBeInTheDocument();
    expect(screen.queryByText("この PR で動いた基準画像はありません")).not.toBeInTheDocument();
    expect(screen.queryByText(/merge 済みの PR です/)).not.toBeInTheDocument();
  });

  it("動いた画像が無ければ、そう伝える", () => {
    render(<ComparisonNotice comparison={{ ...comparison, images: [], movement: "unmoved" }} />);

    expect(screen.getByText("この PR で動いた基準画像はありません")).toBeInTheDocument();
    expect(screen.queryByText(/その番号で開いてください/)).not.toBeInTheDocument();
  });

  it("撮り直した画像がほかの PR に入っていれば、その番号を案内する", () => {
    render(
      <ComparisonNotice
        comparison={{ ...comparison, images: [], movement: "unmoved", pointerPullRequest: 8 }}
      />,
    );

    expect(screen.getByText(/PR #8 に入っています/)).toBeInTheDocument();
  });

  it.each([
    { name: "分かれた", change: { movement: "diverged" } },
    { name: "動いていない", change: { images: [], movement: "unmoved", pointerPullRequest: 8 } },
    { name: "merge 済みの", change: { merged: true } },
  ] as const)("$name PR の知らせに、アクセシビリティの違反が無い", async ({ change }) => {
    const { container } = render(<ComparisonNotice comparison={{ ...comparison, ...change }} />);

    expect((await axe(container)).violations).toEqual([]);
  });

  it("merge 済みなら、変更前が何を指すかを伝える", () => {
    render(<ComparisonNotice comparison={{ ...comparison, merged: true }} />);

    expect(screen.getByText(/merge する直前の取り込み先のものです/)).toBeInTheDocument();
  });
});
