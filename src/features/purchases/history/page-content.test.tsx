// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
// 最初に受け取った期間を持ち続ける。境界ごと作り直されたときだけ、新しい期間に替わる。
vi.mock("./results", async () => {
  const { useState } = await import("react");

  return {
    PurchaseHistoryResults: ({ period }: { period: { kind: string; month?: string } }) => {
      const [first] = useState(period);

      return <p>{`一覧（${first.month ?? first.kind}）`}</p>;
    },
  };
});

import { PurchaseHistoryPageContent } from "./page-content";

describe("PurchaseHistoryPageContent", () => {
  it("URL の期間を読み、絞り込みへ渡す", () => {
    render(<PurchaseHistoryPageContent searchParams={{ period: "recent", days: "30" }} />);

    expect(screen.getByRole("button", { name: /期間: 直近 30 日/ })).toBeInTheDocument();
  });

  it("読み取った期間で一覧を取り直させる", () => {
    render(<PurchaseHistoryPageContent searchParams={{ period: "month", month: "2026-07" }} />);

    expect(screen.getByText("一覧（2026-07）")).toBeVisible();
  });

  it.each([
    { change: "区分", next: { period: "recent", days: "30" }, shown: "一覧（recent）" },
    {
      change: "同じ区分の月",
      next: { period: "month", month: "2026-08" },
      shown: "一覧（2026-08）",
    },
  ])("$changeが変わったら、前の期間の一覧を引き継がずに作り直す", ({ next, shown }) => {
    const { rerender } = render(
      <PurchaseHistoryPageContent searchParams={{ period: "month", month: "2026-07" }} />,
    );

    rerender(<PurchaseHistoryPageContent searchParams={next} />);

    expect(screen.getByText(shown)).toBeVisible();
    expect(screen.queryByText("一覧（2026-07）")).not.toBeInTheDocument();
  });

  it("読めない条件は全期間として扱う", () => {
    render(<PurchaseHistoryPageContent searchParams={{ period: "month" }} />);

    expect(screen.getByText("一覧（all）")).toBeVisible();
  });

  it("条件が無くても絞り込みは出す", () => {
    render(<PurchaseHistoryPageContent searchParams={{}} />);

    expect(screen.getByRole("form", { name: "購入履歴の絞り込み" })).toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<PurchaseHistoryPageContent searchParams={{}} />);

    expect((await axe(container)).violations).toEqual([]);
  });
});
