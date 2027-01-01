// @vitest-environment jsdom

import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { createRefusalRegion, REFUSED_FOR_VIEWER } from "@/components/personal-content.fixture";
import { ScreenPersonBoundary, viewersToSend } from "@/components/viewer-boundary.fixture";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { SCREEN_PERSON } from "@/model/viewer.fixture";
import { SHIPMENT_CONFLICT_MESSAGE, type ShipmentState } from "../../form-state";
import {
  MULTI_PURCHASE_GROUP,
  SINGLE_PURCHASE_GROUP,
  shipmentCounts,
} from "../../shipments.fixture";
import { DispatchGroupCard } from "./dispatch-group";

const shipAction = vi.fn();

/** 送信に載った購入コードを、届いた順に取り出す。 */
function submittedCodes(call: number): readonly string[] {
  const formData = shipAction.mock.calls[call]?.[1];

  return formData instanceof FormData ? formData.getAll("purchaseCode").map(String) : [];
}

/** 待たせた送信に応答する。途中で落ちたケースの送信も、次のケースへ持ち越さない。 */
let settle = () => {};

/** 次の送信の応答を、`settle` を呼ぶまで待たせる。 */
function hold(answer: ShipmentState = succeededActionState(shipmentCounts({ shipped: 3 }))): void {
  const { promise, resolve } = Promise.withResolvers<ShipmentState>();

  settle = () => resolve(answer);
  shipAction.mockReturnValueOnce(promise);
}

afterEach(async () => {
  await act(async () => settle());
  settle = () => {};
});

beforeEach(() => {
  shipAction.mockReset();
  shipAction.mockResolvedValue(succeededActionState(shipmentCounts({ shipped: 1 })));
});

describe("DispatchGroupCard", () => {
  it.each([
    { title: "断られた 1 件", results: [REFUSED_FOR_VIEWER], times: 1 },
    {
      title: "断られた後の、ほかの理由の失敗",
      results: [REFUSED_FOR_VIEWER, failedActionState({ formError: "止まった理由" })],
      times: 1,
    },
    { title: "断られた 2 件", results: [REFUSED_FOR_VIEWER, REFUSED_FOR_VIEWER], times: 2 },
  ] satisfies { title: string; results: ShipmentState[]; times: number }[])(
    "注文ごとに続けて送っても、ログインの理由で断られた数だけ、いまの人を確かめさせる: $title",
    async ({ results, times }) => {
      const { wrapper, countRefusals } = createRefusalRegion();
      for (const result of results) shipAction.mockResolvedValueOnce(result);
      render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />, {
        wrapper,
      });
      const buttons = screen.getAllByRole("button", { name: "発送する" });

      await act(async () => {
        for (const index of results.keys()) buttons[index]?.click();
      });

      expect(shipAction).toHaveBeenCalledTimes(results.length);
      expect(countRefusals()).toBe(times);
    },
  );

  it("便が画面から消えた後に届いた断りでも、いまの人を確かめさせる", async () => {
    const { wrapper, countRefusals } = createRefusalRegion();
    hold(REFUSED_FOR_VIEWER);
    const { rerender } = render(
      <DispatchGroupCard group={SINGLE_PURCHASE_GROUP} shipAction={shipAction} />,
      { wrapper },
    );
    await userEvent.click(screen.getByRole("button", { name: "発送する" }));
    rerender(<p>便は無い</p>);
    expect(countRefusals()).toBe(0);

    await act(async () => settle());

    expect(countRefusals()).toBe(1);
  });

  it("便の鍵である宛先を、注文と見分けられる形で出す", () => {
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />);

    expect(screen.getByText("宛先")).toBeVisible();
    expect(screen.getByText(MULTI_PURCHASE_GROUP.userId)).toBeVisible();
  });

  it("便に入っている注文をすべて表示する", () => {
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />);

    for (const purchase of MULTI_PURCHASE_GROUP.purchases) {
      expect(screen.getByText(purchase.code)).toBeVisible();
    }
  });

  it("行の操作は、その 1 件だけを送る", async () => {
    const user = userEvent.setup();
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />);

    const [firstRowAction] = screen.getAllByRole("button", { name: "発送する" });

    if (firstRowAction === undefined) throw new Error("行の発送操作が見つかりません");

    await user.click(firstRowAction);

    expect(submittedCodes(0)).toEqual([MULTI_PURCHASE_GROUP.purchases[0]?.code]);
  });

  it("まとめる操作は、便の注文をすべて送る", async () => {
    const user = userEvent.setup();
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />);

    await user.click(screen.getByRole("button", { name: "この便をまとめて発送" }));

    expect(submittedCodes(0)).toEqual(MULTI_PURCHASE_GROUP.purchases.map(({ code }) => code));
  });

  it("1 件を送る間にまとめて送ると、その 1 件を除いて送る", async () => {
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />);
    const [row] = screen.getAllByRole("button", { name: "発送する" });
    const bulk = screen.getByRole("button", { name: "この便をまとめて発送" });
    const [first, ...rest] = MULTI_PURCHASE_GROUP.purchases.map(({ code }) => code);

    await act(async () => {
      row?.click();
      bulk.click();
      bulk.click();
    });

    expect(shipAction).toHaveBeenCalledTimes(2);
    expect(submittedCodes(0)).toEqual([first]);
    expect(submittedCodes(1)).toEqual(rest);
  });

  it("まとめて送る間は、行とまとめる操作を別の名前で進行中にし、フォーカスを保ち、押しても送信を始めない", async () => {
    const submitted = vi.fn();
    hold();
    const { container } = render(
      <DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />,
    );
    const bulk = screen.getByRole("button", { name: "この便をまとめて発送" });
    const [row] = screen.getAllByRole("button", { name: "発送する" });

    await userEvent.click(bulk);
    const marked = screen
      .queryAllByRole("button")
      .map((button) => button.getAttribute("aria-disabled"));
    const names = [row, bulk].map((button) => button?.getAttribute("aria-label"));
    const focused = document.activeElement;
    const disabled = bulk.hasAttribute("disabled");
    container.addEventListener("submit", submitted);
    await userEvent.click(row ?? document.body);
    await userEvent.click(bulk);
    await act(async () => settle());

    expect(marked).toEqual([...MULTI_PURCHASE_GROUP.purchases, "まとめて"].map(() => "true"));
    expect(names).toEqual(["発送しています…", "この便をまとめて発送しています…"]);
    expect(focused).toBe(bulk);
    expect(disabled).toBe(false);
    expect(submitted).not.toHaveBeenCalled();
    expect(shipAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /発送しています…/ })).not.toBeInTheDocument();
  });

  it.each([1, 2])(
    "%i 件を送る間も、残りの行とまとめる操作は押せて、まとめると残りだけを送り、すべて進行中になる",
    async (count) => {
      hold();
      render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />);
      const bulk = screen.getByRole("button", { name: "この便をまとめて発送" });
      const rows = screen.getAllByRole("button", { name: "発送する" });
      const read = (attribute: string) =>
        [...rows, bulk].map((button) => button.getAttribute(attribute));

      for (const row of rows.slice(0, count)) {
        await userEvent.click(row);
      }
      const marked = read("aria-disabled");
      const blocked = read("disabled");
      const focused = document.activeElement;
      await userEvent.click(bulk);
      const markedAfterBulk = read("aria-disabled");
      const namesAfterBulk = read("aria-label");
      await act(async () => settle());

      expect(marked).toEqual([...rows.map((_, index) => (index < count ? "true" : null)), null]);
      expect(blocked).toEqual([...rows, bulk].map(() => null));
      expect(focused).toBe(rows[count - 1]);
      expect(markedAfterBulk).toEqual([...rows, bulk].map(() => "true"));
      expect(namesAfterBulk).toEqual([
        ...rows.map(() => "発送しています…"),
        "この便をまとめて発送しています…",
      ]);
      expect(submittedCodes(count)).toEqual(
        MULTI_PURCHASE_GROUP.purchases.slice(count).map(({ code }) => code),
      );
      expect(shipAction).toHaveBeenCalledTimes(count + 1);
    },
  );

  it("応答が返った後は、同じ注文をもう一度送れる", async () => {
    render(<DispatchGroupCard group={SINGLE_PURCHASE_GROUP} shipAction={shipAction} />);

    await userEvent.click(screen.getByRole("button", { name: "発送する" }));
    await userEvent.click(screen.getByRole("button", { name: "発送する" }));

    expect(shipAction).toHaveBeenCalledTimes(2);
  });

  it("全件が通ったことを件数で伝える", async () => {
    const user = userEvent.setup();
    shipAction.mockResolvedValue(succeededActionState(shipmentCounts({ shipped: 3 })));
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />);

    await user.click(screen.getByRole("button", { name: "この便をまとめて発送" }));

    expect(await screen.findByText("3 件を発送しました。")).toBeVisible();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />,
    );

    expect((await axe(container)).violations).toEqual([]);
  });

  it("注文が 1 件しかない便では、まとめる操作を出さない", () => {
    render(<DispatchGroupCard group={SINGLE_PURCHASE_GROUP} shipAction={shipAction} />);

    expect(screen.queryByRole("button", { name: "この便をまとめて発送" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "発送する" })).toBeVisible();
  });

  it("注文が 2 件の便では、まとめる操作から両方を送る", async () => {
    const purchases = MULTI_PURCHASE_GROUP.purchases.slice(0, 2);
    render(
      <DispatchGroupCard group={{ ...MULTI_PURCHASE_GROUP, purchases }} shipAction={shipAction} />,
    );

    await userEvent.click(screen.getByRole("button", { name: "この便をまとめて発送" }));

    expect(submittedCodes(0)).toEqual(purchases.map(({ code }) => code));
  });

  it("途中まで通った送信を、通った件数と通らなかった件数の両方で伝える", async () => {
    const user = userEvent.setup();
    shipAction.mockResolvedValue(succeededActionState(shipmentCounts({ shipped: 2, refused: 1 })));
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />);

    await user.click(screen.getByRole("button", { name: "この便をまとめて発送" }));

    expect(
      await screen.findByText("2 件を発送しました。1 件はいまの状況では発送できませんでした。"),
    ).toBeVisible();
  });

  it("1 件も通らなかったことを、拒まれた理由とともに伝える", async () => {
    const user = userEvent.setup();
    shipAction.mockResolvedValue(failedActionState({ formError: SHIPMENT_CONFLICT_MESSAGE }));
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />);

    await user.click(screen.getByRole("button", { name: "この便をまとめて発送" }));

    expect(await screen.findByText("発送できませんでした")).toBeVisible();
    expect(screen.getByText(SHIPMENT_CONFLICT_MESSAGE)).toBeVisible();
  });

  it.each([
    { name: "止まった理由を別の段落で", formError: "この操作を実行する権限がありません。" },
    { name: "理由の文が無くても", formError: null },
  ])("1 件以上通った後に止まったら、$name、件数の内訳とともに伝える", async ({ formError }) => {
    shipAction.mockResolvedValue({
      ...failedActionState({ formError }),
      counts: shipmentCounts({ shipped: 1, unknown: 1, unsent: 1 }),
    });
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />);

    await userEvent.click(screen.getByRole("button", { name: "この便をまとめて発送" }));

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("途中で止まりました")).toBeVisible();
    expect(
      within(alert)
        .getAllByRole("paragraph")
        .map(({ textContent }) => textContent),
    ).toEqual([
      "1 件を発送しました。1 件は結果を確認できませんでした。1 件は送っていません。一覧で確かめてください。",
      ...(formError === null ? [] : [formError]),
    ]);
  });

  it("1 件も通らずに止まったら、件数を出さず、止まった理由だけを伝える", async () => {
    shipAction.mockResolvedValue({
      ...failedActionState({ formError: "この操作を実行する権限がありません。" }),
      counts: shipmentCounts({ refused: 1, unsent: 2 }),
    });
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />);

    await userEvent.click(screen.getByRole("button", { name: "この便をまとめて発送" }));

    expect(await screen.findByText("発送できませんでした")).toBeVisible();
    expect(screen.getByText("この操作を実行する権限がありません。")).toBeVisible();
    expect(screen.queryByText(/件は送っていません/)).not.toBeInTheDocument();
  });

  it("文言の無い失敗では何も出さない", async () => {
    const user = userEvent.setup();
    shipAction.mockResolvedValue(failedActionState({ formError: null }));
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />);

    await user.click(screen.getByRole("button", { name: "この便をまとめて発送" }));

    expect(screen.queryByText("発送できませんでした")).not.toBeInTheDocument();
  });

  it("送信に、画面を開いた人の値を載せる", () => {
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />, {
      wrapper: ScreenPersonBoundary,
    });

    expect(viewersToSend()).toEqual(
      Array.from(
        { length: MULTI_PURCHASE_GROUP.purchases.length + 1 },
        () => SCREEN_PERSON.reference,
      ),
    );
  });

  it.each([
    { name: "今回送った注文の", handled: 1, title: "結果を確認できませんでした" },
    { name: "今回送っていない注文の", handled: 0, title: "発送できませんでした" },
  ])("$name結果の分からない発送が残っていれば、見出しは「$title」", async ({ handled, title }) => {
    const codes = MULTI_PURCHASE_GROUP.purchases.map(({ code }) => code);
    shipAction.mockResolvedValue({
      ...withOpenSubmission(failedActionState({ formError: "応答がありません。" }), codes[1] ?? ""),
      handledCodes: [codes[0], codes[handled]],
    });
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />, {
      wrapper: ScreenPersonBoundary,
    });

    await userEvent.click(screen.getByRole("button", { name: "この便をまとめて発送" }));

    expect(await screen.findByText(title)).toBeVisible();
    expect(screen.getByText("応答がありません。")).toBeVisible();
  });

  it("送信中の 1 件を除いてまとめて送ったら、その 1 件の結果が分からなくても、見出しは「発送できませんでした」", async () => {
    const codes = MULTI_PURCHASE_GROUP.purchases.map(({ code }) => code);
    const [first = "", ...rest] = codes;
    const failed: ShipmentState = failedActionState({ formError: "応答がありません。" });
    hold({ ...withOpenSubmission(failed, first), handledCodes: [first] });
    shipAction.mockImplementationOnce(async (previous: ShipmentState, formData: FormData) => ({
      ...previous,
      handledCodes: formData.getAll("purchaseCode").map(String),
    }));
    render(<DispatchGroupCard group={MULTI_PURCHASE_GROUP} shipAction={shipAction} />, {
      wrapper: ScreenPersonBoundary,
    });
    const [firstRowAction] = screen.getAllByRole("button", { name: "発送する" });

    if (firstRowAction === undefined) throw new Error("行の発送操作が見つかりません");

    await userEvent.click(firstRowAction);
    await userEvent.click(screen.getByRole("button", { name: "この便をまとめて発送" }));
    await act(async () => settle());

    expect(await screen.findByText("発送できませんでした")).toBeVisible();
    expect(submittedCodes(1)).toEqual(rest);
  });
});
