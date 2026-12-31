// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { succeededActionState } from "@/model/action-state";
import { shipmentCounts } from "../../shipments.fixture";
import { DepartedGroupCard } from "./departed-group";

const COUNTS = shipmentCounts({ shipped: 1, refused: 1 });

function renderCard() {
  return render(
    <DepartedGroupCard counts={COUNTS} result={succeededActionState(COUNTS)} userId="user-1" />,
  );
}

describe("DepartedGroupCard", () => {
  it("宛先を見出しに出し、その名前の囲みの中で結果を伝える", () => {
    renderCard();

    expect(screen.getByText("user-1")).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: /^宛先 ?user-1$/ })).getByRole("alert"),
    ).toHaveTextContent("この便の注文は、発送待ちの一覧にもうありません。");
  });

  it("囲みは focus を受け取れるが、Tab では止まらない", () => {
    renderCard();

    expect(screen.getByRole("region")).toHaveAttribute("tabindex", "-1");
  });

  it("囲みの説明が、結果の見出しと文になる", () => {
    renderCard();

    expect(screen.getByRole("region")).toHaveAccessibleDescription(
      /発送を受け付けました.*もうありません。/,
    );
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderCard();

    expect((await axe(container)).violations).toEqual([]);
  });
});
