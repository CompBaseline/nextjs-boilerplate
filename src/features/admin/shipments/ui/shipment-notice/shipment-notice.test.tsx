// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import type { ShipmentCounts, ShipmentState } from "../../form-state";
import { shipmentCounts } from "../../shipments.fixture";
import { ShipmentNotice } from "./shipment-notice";

const REFUSED: ShipmentState = failedActionState({ formError: "発送できない理由" });

const GONE = "この便の注文は、発送待ちの一覧にもうありません。";
const GONE_AND_ASK = `${GONE}発送済みの一覧にも無ければ、運用の担当へ確かめてください。`;

const CASES: readonly { name: string; state: ShipmentState; title: string }[] = [
  {
    name: "通った",
    state: succeededActionState(shipmentCounts({ shipped: 1 })),
    title: "発送を受け付けました",
  },
  {
    name: "途中で止まった",
    state: { ...REFUSED, counts: shipmentCounts({ shipped: 1, unsent: 1 }) },
    title: "途中で止まりました",
  },
  { name: "1 件も通らなかった", state: REFUSED, title: "発送できませんでした" },
  {
    name: "結果が分からない",
    state: { ...withOpenSubmission(REFUSED, "code-1"), handledCodes: ["code-1"] },
    title: "結果を確認できませんでした",
  },
];

describe("ShipmentNotice", () => {
  it.each(CASES)("$name結果を「$title」と伝え、一覧に無いとは言わない", ({ state, title }) => {
    render(<ShipmentNotice state={state} />, { wrapper: ScreenPersonBoundary });

    const notice = within(screen.getByRole("alert"));
    expect(notice.getByText(title)).toBeVisible();
    expect(notice.queryByText(/もうありません/)).not.toBeInTheDocument();
  });

  it.each([
    { name: "まだ送っていない", state: idleActionState() },
    { name: "文の無い失敗の", state: failedActionState({ formError: null }) },
  ] satisfies { name: string; state: ShipmentState }[])(
    "$nameときは、何も出さない",
    ({ state }) => {
      const { container } = render(<ShipmentNotice state={state} />);

      expect(container).toBeEmptyDOMElement();
    },
  );

  /** 消えた便の知らせの、案内全体と段落の文。 */
  function shownDeparted(state: ShipmentState, counts: ShipmentCounts) {
    render(<ShipmentNotice departed={{ userId: "user-1", counts }} state={state} />);
    const alert = screen.getByRole("alert");

    return {
      alert,
      paragraphs: within(alert)
        .getAllByRole("paragraph")
        .map(({ textContent }) => textContent),
    };
  }

  it("消えた便で、分からない注文が無ければ、宛先・内訳・理由に、一覧に無いことを添える", () => {
    const { alert, paragraphs } = shownDeparted(
      REFUSED,
      shipmentCounts({ shipped: 1, refused: 1, unsent: 1 }),
    );

    expect(within(alert).getByText("途中で止まりました")).toBeVisible();
    expect(paragraphs).toEqual([
      "宛先 user-1",
      "1 件を発送しました。1 件はいまの状況では発送できませんでした。1 件は送っていません。",
      "発送できない理由",
      GONE,
    ]);
  });

  it("消えた便で 1 件も通っていなくても、件数の内訳を出す", () => {
    const { alert, paragraphs } = shownDeparted(REFUSED, shipmentCounts({ refused: 1, unsent: 2 }));

    expect(within(alert).getByText("発送できませんでした")).toBeVisible();
    expect(paragraphs).toEqual([
      "宛先 user-1",
      "1 件はいまの状況では発送できませんでした。2 件は送っていません。",
      "発送できない理由",
      GONE,
    ]);
  });

  it.each([ErrorKind.TOO_MANY_REQUESTS, ErrorKind.UNAVAILABLE, ErrorKind.INTERNAL])(
    "消えた便では、再試行を勧める理由（%s）を出さず、内訳を残す",
    (kind) => {
      const { message } = getDefaultErrorMeta(kind);
      const { alert, paragraphs } = shownDeparted(
        failedActionState({ formError: message, kind }),
        shipmentCounts({ shipped: 1, unsent: 1 }),
      );

      expect(paragraphs).toEqual([
        "宛先 user-1",
        "1 件を発送しました。1 件は送っていません。",
        GONE,
      ]);
      expect(alert).not.toHaveTextContent("再試行");
    },
  );

  it("消えた便の理由を出すかは、文ではなく分類で決める", () => {
    const { alert } = shownDeparted(
      failedActionState({ formError: "言い回しの違う理由", kind: ErrorKind.UNAVAILABLE }),
      shipmentCounts({ shipped: 1, unsent: 1 }),
    );

    expect(alert).not.toHaveTextContent("言い回しの違う理由");
  });

  it("消えた便でも、再試行を勧めない分類の理由は残す", () => {
    const { message } = getDefaultErrorMeta(ErrorKind.NOT_FOUND);
    const { paragraphs } = shownDeparted(
      failedActionState({ formError: message, kind: ErrorKind.NOT_FOUND }),
      shipmentCounts({ shipped: 1, refused: 1 }),
    );

    expect(paragraphs).toContain(message);
  });

  it.each([1, 2])("消えた便の %i 件がどれも分からなければ、確かめる先だけを伝える", (unknown) => {
    const { alert, paragraphs } = shownDeparted(REFUSED, shipmentCounts({ unknown }));

    expect(within(alert).getByText("結果を確認できませんでした")).toBeVisible();
    expect(paragraphs).toEqual(["宛先 user-1", GONE_AND_ASK]);
    expect(alert).not.toHaveTextContent("発送できない理由");
  });

  it.each([
    {
      title: "途中で止まりました",
      state: REFUSED,
      counts: { shipped: 1, unknown: 2 },
      breakdown: "1 件を発送しました。2 件は結果を確認できませんでした。",
    },
    {
      title: "結果を確認できませんでした",
      state: REFUSED,
      counts: { refused: 1, unknown: 1 },
      breakdown: "1 件はいまの状況では発送できませんでした。1 件は結果を確認できませんでした。",
    },
    {
      title: "結果を確認できませんでした",
      state: REFUSED,
      counts: { unknown: 1, unsent: 2 },
      breakdown: "1 件は結果を確認できませんでした。2 件は送っていません。",
    },
    {
      title: "発送を受け付けました",
      state: succeededActionState(shipmentCounts({ shipped: 1, unknown: 1 })),
      counts: { shipped: 1, unknown: 1 },
      breakdown: "1 件を発送しました。1 件は結果を確認できませんでした。",
    },
  ] satisfies {
    title: string;
    state: ShipmentState;
    counts: Partial<ShipmentCounts>;
    breakdown: string;
  }[])(
    "消えた便に分からない注文が混ざれば、「$title」と内訳に、理由の代わりに確かめる先を続ける: $breakdown",
    ({ title, state, counts, breakdown }) => {
      const { alert, paragraphs } = shownDeparted(state, shipmentCounts(counts));

      expect(within(alert).getByText(title)).toBeVisible();
      expect(paragraphs).toEqual(["宛先 user-1", breakdown, GONE_AND_ASK]);
      expect(alert).not.toHaveTextContent("発送できない理由");
    },
  );

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<ShipmentNotice state={REFUSED} />);

    expect((await axe(container)).violations).toEqual([]);
  });
});
