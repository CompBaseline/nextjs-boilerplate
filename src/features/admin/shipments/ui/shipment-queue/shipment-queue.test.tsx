// @vitest-environment jsdom

import { act, type RenderOptions, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { hideableArea } from "@/components/personal-layer.fixture";
import { ViewerBoundary } from "@/components/viewer-boundary";
import { failedActionState, succeededActionState } from "@/model/action-state";
import type { PurchaseDispatchGroup } from "@/model/purchase/purchase";
import type { ShipmentCounts, ShipmentState } from "../../form-state";
import {
  DISPATCH_GROUPS,
  MULTI_PURCHASE_GROUP,
  SINGLE_PURCHASE_GROUP,
  shipmentCounts,
} from "../../shipments.fixture";
import { ShipmentResults } from "../shipment-results/shipment-results";
import { ShipmentQueue } from "./shipment-queue";

const GONE = /^この便の注文は、発送待ちの一覧にもうありません。/;

const BREAKDOWN = /^\d+ 件は/;

const shipAction = vi.fn();

function stopped(counts: Partial<ShipmentCounts>): ShipmentState {
  return { ...failedActionState({ formError: "止まった理由" }), counts: shipmentCounts(counts) };
}

type Scene = {
  readonly groups: readonly PurchaseDispatchGroup[];
  readonly mode?: "visible" | "hidden";
  readonly viewer?: string;
};

function sceneOf({ groups, mode = "visible", viewer = "viewer-1" }: Scene) {
  return (
    <StrictMode>
      <button type="button">ほかの操作</button>
      <Activity mode={mode}>
        <ViewerBoundary viewer={viewer}>
          <ShipmentResults>
            <ShipmentQueue groups={groups} shipAction={shipAction} />
          </ShipmentResults>
        </ViewerBoundary>
      </Activity>
    </StrictMode>
  );
}

function renderScene(scene: Scene, rendering: RenderOptions = {}) {
  const { rerender, container } = render(sceneOf(scene), rendering);

  return { container, show: (next: Scene) => rerender(sceneOf(next)) };
}

type Held = { readonly resolve: (result: ShipmentState) => void };

const pending: Held[] = [];

/** 次の送信の応答を待たせる。途中で落ちたケースの送信も、次のケースへ持ち越さない。 */
function hold() {
  const { promise, resolve } = Promise.withResolvers<ShipmentState>();
  shipAction.mockReturnValueOnce(promise);
  pending.push({ resolve });

  return (result: ShipmentState) => act(async () => resolve(result));
}

const singleButton = () => {
  const row = screen.getByText(SINGLE_PURCHASE_GROUP.purchases[0]?.code ?? "").closest("li");

  if (row === null) throw new Error("注文の行が見つかりません");

  return within(row).getByRole("button");
};

const shipSingle = () => userEvent.click(singleButton());

const shipMulti = () =>
  userEvent.click(screen.getByRole("button", { name: "この便をまとめて発送" }));

const SINGLE = SINGLE_PURCHASE_GROUP.userId;
const MULTI = MULTI_PURCHASE_GROUP.userId;

const holderOf = (userId: string) => screen.getByRole("region", { name: new RegExp(userId) });

/** 一覧の上に出ている結果の、宛先と文。上から順。 */
const departed = () =>
  screen
    .queryAllByRole("region", { name: /^宛先/ })
    .map((region) => [
      [MULTI, SINGLE].find((userId) => region.textContent?.includes(userId)),
      within(region).getByText(BREAKDOWN).textContent,
    ]);

const REFUSED_TEXT = "1 件はいまの状況では発送できませんでした。";
const UNSENT_TEXT = "1 件は送っていません。";

beforeEach(() => {
  shipAction.mockReset();
});

afterEach(async () => {
  await act(async () => {
    for (const { resolve } of pending.splice(0)) resolve(stopped({ refused: 1 }));
  });
});

describe("ShipmentQueue", () => {
  it("便が一覧に在る間は、結果を便の中だけに出す", async () => {
    shipAction.mockResolvedValue(stopped({ refused: 1 }));
    renderScene({ groups: DISPATCH_GROUPS });

    await shipSingle();

    expect(await screen.findAllByText("止まった理由")).toHaveLength(1);
    expect(departed()).toEqual([]);
  });

  it.each([{ refused: 1 }, { unknown: 1 }, { unsent: 1 }])(
    "通っていない注文を残して便が消えたら、その結果を残りの便の上に出す: %o",
    async (counts) => {
      shipAction.mockResolvedValue(stopped(counts));
      const { show } = renderScene({ groups: DISPATCH_GROUPS });

      await shipSingle();
      show({ groups: [MULTI_PURCHASE_GROUP] });

      expect(within(holderOf(SINGLE)).getByText(GONE)).toBeVisible();
      expect(holderOf(SINGLE).compareDocumentPosition(screen.getByText(MULTI))).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    },
  );

  it.each([
    {
      name: "すべて通った",
      result: succeededActionState(shipmentCounts({ shipped: 1 })),
      text: "1 件を発送しました。",
    },
    {
      name: "注文を扱う前に止まった",
      result: failedActionState({ formError: "送る前の理由" }),
      text: "送る前の理由",
    },
  ] satisfies { name: string; result: ShipmentState; text: string }[])(
    "通らなかった後の送り直しが、$name結果になってから消えた便は、前の結果も出さない",
    async ({ result, text }) => {
      shipAction.mockResolvedValueOnce(stopped({ refused: 1 }));
      shipAction.mockResolvedValueOnce(result);
      const { show } = renderScene({ groups: DISPATCH_GROUPS });

      await shipSingle();
      expect(await screen.findByText("止まった理由")).toBeVisible();
      await shipSingle();
      expect(await screen.findByText(text)).toBeVisible();
      expect(screen.queryByText("止まった理由")).not.toBeInTheDocument();
      show({ groups: [MULTI_PURCHASE_GROUP] });

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("便が先に消え、後から結果が届いても、一覧の上に出す", async () => {
    const settle = hold();
    const { show } = renderScene({ groups: DISPATCH_GROUPS });

    await shipSingle();
    show({ groups: [MULTI_PURCHASE_GROUP] });
    expect(departed()).toEqual([]);
    await settle(stopped({ refused: 1 }));

    expect(departed()).toEqual([[SINGLE, REFUSED_TEXT]]);
  });

  it("結果と、便の消えた一覧が同時に届いても、一覧の上に出す", async () => {
    hold();
    const { show } = renderScene({ groups: DISPATCH_GROUPS });

    await shipSingle();
    await act(async () => {
      pending[0]?.resolve(stopped({ refused: 1 }));
      show({ groups: [MULTI_PURCHASE_GROUP] });
    });

    expect(departed()).toEqual([[SINGLE, REFUSED_TEXT]]);
  });

  it.each([
    { first: "先に送った便", isSingleFirst: true, expected: [MULTI, SINGLE] },
    { first: "後に送った便", isSingleFirst: false, expected: [SINGLE, MULTI] },
  ])(
    "$firstの結果が先に届いたら、後から届いた便の結果を上に並べ、前の分も残す",
    async ({ isSingleFirst, expected }) => {
      const { show } = renderScene({ groups: DISPATCH_GROUPS });
      const settleSingle = hold();
      await shipSingle();
      const settleMulti = hold();
      await shipMulti();

      const arrivals = [
        () => settleSingle(stopped({ refused: 1 })),
        () => settleMulti(stopped({ unsent: 1 })),
      ];
      for (const settle of isSingleFirst ? arrivals : arrivals.toReversed()) await settle();
      show({ groups: [] });

      const texts = { [SINGLE]: REFUSED_TEXT, [MULTI]: UNSENT_TEXT };
      expect(departed()).toEqual(expected.map((userId) => [userId, texts[userId]]));
    },
  );

  it("別の便を発送しても、前に消えた便の結果は残る", async () => {
    shipAction.mockResolvedValue(stopped({ refused: 1 }));
    const { show } = renderScene({ groups: DISPATCH_GROUPS });
    await shipSingle();
    show({ groups: [MULTI_PURCHASE_GROUP] });

    await shipMulti();

    expect(departed()).toEqual([[SINGLE, REFUSED_TEXT]]);
  });

  it("便が一覧に戻ったら一覧の上から下げ、もう一度消えても、前の結果は出さない", async () => {
    shipAction.mockResolvedValue(stopped({ refused: 1 }));
    const { show } = renderScene({ groups: DISPATCH_GROUPS });
    await shipSingle();
    show({ groups: [MULTI_PURCHASE_GROUP] });
    expect(departed()).toEqual([[SINGLE, REFUSED_TEXT]]);

    show({ groups: DISPATCH_GROUPS });
    expect(departed()).toEqual([]);
    show({ groups: [MULTI_PURCHASE_GROUP] });

    expect(departed()).toEqual([]);
  });

  it("消える前の便から送った結果が、戻った便の結果より後に届いても、戻った便の結果を残す", async () => {
    const settleOld = hold();
    const { show } = renderScene({ groups: DISPATCH_GROUPS });
    await shipSingle();
    show({ groups: [MULTI_PURCHASE_GROUP] });
    show({ groups: DISPATCH_GROUPS });
    const settleNew = hold();
    await shipSingle();

    await settleNew(stopped({ unsent: 1 }));
    await settleOld(stopped({ refused: 1 }));
    show({ groups: [MULTI_PURCHASE_GROUP] });

    expect(shipAction).toHaveBeenCalledTimes(2);
    expect(departed()).toEqual([[SINGLE, UNSENT_TEXT]]);
  });

  it("隠れている間に届いた結果は、戻ったときに便が在れば便の中に出し、便が消えたら上へ移す", async () => {
    const settle = hold();
    const { show } = renderScene({ groups: DISPATCH_GROUPS });
    await shipSingle();

    show({ groups: DISPATCH_GROUPS, mode: "hidden" });
    await settle(stopped({ refused: 1 }));
    show({ groups: DISPATCH_GROUPS });
    expect(departed()).toEqual([]);
    expect(screen.getByText("止まった理由")).toBeVisible();
    show({ groups: [MULTI_PURCHASE_GROUP] });

    expect(departed()).toEqual([[SINGLE, REFUSED_TEXT]]);
  });

  it("画面が隠れて戻っても、出ていた結果を残す", async () => {
    shipAction.mockResolvedValue(stopped({ refused: 1 }));
    const { show } = renderScene({ groups: DISPATCH_GROUPS });
    await shipSingle();
    show({ groups: [MULTI_PURCHASE_GROUP] });

    show({ groups: [MULTI_PURCHASE_GROUP], mode: "hidden" });
    show({ groups: [MULTI_PURCHASE_GROUP] });

    expect(departed()).toEqual([[SINGLE, REFUSED_TEXT]]);
    expect(holderOf(SINGLE)).toBeVisible();
  });

  it.each([
    { name: "便が消える前に", groups: DISPATCH_GROUPS },
    { name: "便が消えた後に", groups: [MULTI_PURCHASE_GROUP] },
  ])("$name画面が隠れたら、戻って結果が出ても、focus を動かさない", async ({ groups }) => {
    const settle = hold();
    const { show } = renderScene({ groups: DISPATCH_GROUPS });
    await shipSingle();
    expect(document.activeElement).toHaveAccessibleName("発送しています…");
    show({ groups });

    show({ groups, mode: "hidden" });
    act(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    show({ groups: [MULTI_PURCHASE_GROUP], mode: "hidden" });
    show({ groups: [MULTI_PURCHASE_GROUP] });
    await settle(stopped({ refused: 1 }));

    expect(departed()).toEqual([[SINGLE, REFUSED_TEXT]]);
    expect(document.body).toHaveFocus();
  });

  it("画面が別の人のものに替わったら、前の人の結果は、出ていた分も、後から届いた分も出さず、新しい人の結果は出す", async () => {
    shipAction.mockResolvedValueOnce(stopped({ refused: 1 }));
    const settleOld = hold();
    const { show } = renderScene({ groups: DISPATCH_GROUPS });
    await shipSingle();
    show({ groups: [MULTI_PURCHASE_GROUP] });
    await shipMulti();
    expect(departed()).toEqual([[SINGLE, REFUSED_TEXT]]);
    expect(shipAction).toHaveBeenCalledTimes(2);

    show({ groups: [MULTI_PURCHASE_GROUP], viewer: "viewer-2" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await settleOld(stopped({ refused: 1 }));
    show({ groups: [], viewer: "viewer-2" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    show({ groups: [MULTI_PURCHASE_GROUP], viewer: "viewer-2" });

    shipAction.mockResolvedValueOnce(stopped({ unsent: 1 }));
    await shipMulti();
    show({ groups: [], viewer: "viewer-2" });

    expect(departed()).toEqual([[MULTI, UNSENT_TEXT]]);
  });

  it("2 つの便が同時に消えたら、focus が在った便の結果へ 1 度だけ移す", async () => {
    shipAction.mockResolvedValue(stopped({ refused: 1 }));
    const { show } = renderScene({ groups: DISPATCH_GROUPS });
    const other = screen.getByRole("button", { name: "ほかの操作" });
    await shipSingle();
    await shipMulti();
    act(() => singleButton().focus());

    show({ groups: [] });
    expect(departed().map(([userId]) => userId)).toEqual([MULTI, SINGLE]);
    expect(holderOf(SINGLE)).toHaveFocus();

    act(() => other.focus());
    show({ groups: [] });

    expect(other).toHaveFocus();
  });

  it("便が消えてから結果が届いても、focus の行き先が無いままなら、その便の結果へ移す", async () => {
    const settle = hold();
    const { show } = renderScene({ groups: DISPATCH_GROUPS });

    await shipSingle();
    show({ groups: [MULTI_PURCHASE_GROUP] });
    await settle(stopped({ refused: 1 }));

    expect(holderOf(SINGLE)).toHaveFocus();
  });

  it("別の操作に focus が在れば、動かさない", async () => {
    shipAction.mockResolvedValue(stopped({ refused: 1 }));
    const { show } = renderScene({ groups: DISPATCH_GROUPS });
    const other = screen.getByRole("button", { name: "ほかの操作" });

    await shipSingle();
    act(() => other.focus());
    show({ groups: [MULTI_PURCHASE_GROUP] });

    expect(departed()).toEqual([[SINGLE, REFUSED_TEXT]]);
    expect(other).toHaveFocus();
  });

  it("便が消えた後に別の操作へ移っていれば、そこを離れていても、遅れて届いた結果へ移さない", async () => {
    const settle = hold();
    const { show } = renderScene({ groups: DISPATCH_GROUPS });
    const other = screen.getByRole("button", { name: "ほかの操作" });

    await shipSingle();
    show({ groups: [MULTI_PURCHASE_GROUP] });
    act(() => other.focus());
    act(() => other.blur());
    await settle(stopped({ refused: 1 }));

    expect(departed()).toEqual([[SINGLE, REFUSED_TEXT]]);
    expect(document.body).toHaveFocus();
  });

  it("中身が隠れている間に focus の在った便が消えたら、見えた後に、その便の結果へ移す", async () => {
    shipAction.mockResolvedValue(stopped({ refused: 1 }));
    const { hide, show: reveal, wrapper } = hideableArea();
    const { show } = renderScene({ groups: DISPATCH_GROUPS }, { wrapper });
    await shipSingle();
    act(() => singleButton().focus());
    act(hide);
    show({ groups: [MULTI_PURCHASE_GROUP] });
    expect(document.body).toHaveFocus();

    act(reveal);

    expect(holderOf(SINGLE)).toHaveFocus();
  });

  it("a11y 自動検査に違反しない", async () => {
    shipAction.mockResolvedValue(stopped({ refused: 1 }));
    const { container, show } = renderScene({ groups: DISPATCH_GROUPS });
    await shipSingle();
    show({ groups: [MULTI_PURCHASE_GROUP] });

    expect((await axe(container)).violations).toEqual([]);
  });
});
