// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { PersonalWatch } from "@/components/personal-content";
import type { PersonalDrawing, PersonalView } from "@/model/viewer";

import { failedAddition } from "./add-to-cart.fixture";
import { AddToCartFailureNotice } from "./add-to-cart-failure-notice";

const REASON = "いまは追加できません。";
const FAILED = failedAddition(REASON);
const PROPS = {
  productName: "ワイヤレスイヤホン",
  isOutcomeOpen: false,
  result: FAILED,
  drop: vi.fn(),
};

describe("AddToCartFailureNotice", () => {
  it.each([
    { isOutcomeOpen: false, title: "ワイヤレスイヤホン をカートに追加できませんでした" },
    {
      isOutcomeOpen: true,
      title: "ワイヤレスイヤホン をカートに追加した結果を確認できませんでした",
    },
  ])(
    "結果が分からないか（$isOutcomeOpen）で見出しを替え、理由と一緒に知らせる",
    ({ isOutcomeOpen, title }) => {
      render(<AddToCartFailureNotice {...PROPS} isOutcomeOpen={isOutcomeOpen} />);

      expect(screen.getByText(title)).toBeVisible();
      expect(screen.getByRole("alert")).toHaveTextContent(REASON);
    },
  );

  it.each([
    { name: "理由の無い失敗", result: failedAddition(null) },
    { name: "追加できた結果", result: { status: "success", value: undefined } as const },
  ])("$nameでは、何も出さない", ({ result }) => {
    const { container } = render(<AddToCartFailureNotice {...PROPS} result={result} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("操作した人の物として囲み、違う人になったら、その失敗を捨てさせる", () => {
    const drop = vi.fn();
    const arrive = vi.fn<(id: string, drawing: PersonalDrawing, element: Element) => void>();
    const watcher = {
      arrive,
      leave: vi.fn(),
      isShown: () => true,
      reveal: () => true,
      isConfirmed: () => true,
      hear: vi.fn(),
    };
    const draw = (view: PersonalView) => (
      <PersonalWatch
        views={{ views: new Map(arrive.mock.calls.map(([id]) => [id, view])), reasons: new Set() }}
        watcher={watcher}
      >
        <AddToCartFailureNotice {...PROPS} drop={drop} />
      </PersonalWatch>
    );
    const { rerender } = render(draw({ kind: "shown" }));
    expect(arrive.mock.calls[0]?.[2]).toHaveTextContent(REASON);
    expect(drop).not.toHaveBeenCalled();

    rerender(draw({ kind: "discarded", reason: "changed" }));

    expect(drop).toHaveBeenCalledWith(FAILED);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<AddToCartFailureNotice {...PROPS} />);

    expect((await axe(container)).violations).toEqual([]);
  });
});
