// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { createRefusalRegion, REFUSED_FOR_VIEWER } from "@/components/personal-content.fixture";
import { ScreenPersonBoundary, viewersToSend } from "@/components/viewer-boundary.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { SCREEN_PERSON } from "@/model/viewer.fixture";
import { DELIVERY_CONFLICT_MESSAGE, type DeliveryState } from "../../form-state";
import { SHIPPED_PURCHASES } from "../../shipments.fixture";
import { DeliveryListCard } from "./delivery-list";

const deliverAction = vi.fn();

/** 送信に載った購入コードを、届いた順に取り出す。 */
function submittedCodes(call: number): readonly string[] {
  const formData = deliverAction.mock.calls[call]?.[1];

  return formData instanceof FormData ? formData.getAll("purchaseCode").map(String) : [];
}

/** 並んでいる確認の操作を、上から数えて取り出す。 */
function deliverActionAt(index: number): HTMLElement {
  const controls = screen.getAllByRole("button", { name: "配達済みにする" });
  const control = controls[index];

  if (control === undefined) {
    throw new Error(`${index} 番目の配達の確認操作が見つかりません`);
  }

  return control;
}

/** 待たせた送信に応答する。途中で落ちたケースの送信も、次のケースへ持ち越さない。 */
let settle = () => {};

beforeEach(() => {
  deliverAction.mockReset();
  deliverAction.mockResolvedValue(
    succeededActionState({ purchaseCode: SHIPPED_PURCHASES[0]?.code ?? "" }),
  );
});

afterEach(async () => {
  await act(async () => settle());
  settle = () => {};
});

describe("DeliveryListCard", () => {
  it.each([
    { title: "断られた 1 件", results: [REFUSED_FOR_VIEWER], times: 1 },
    {
      title: "断られた後の、ほかの理由の失敗",
      results: [REFUSED_FOR_VIEWER, failedActionState({ formError: "止まった理由" })],
      times: 1,
    },
    { title: "断られた 2 件", results: [REFUSED_FOR_VIEWER, REFUSED_FOR_VIEWER], times: 2 },
  ] satisfies { title: string; results: DeliveryState[]; times: number }[])(
    "注文ごとに続けて送っても、ログインの理由で断られた数だけ、いまの人を確かめさせる: $title",
    async ({ results, times }) => {
      const { wrapper, countRefusals } = createRefusalRegion();
      for (const result of results) deliverAction.mockResolvedValueOnce(result);
      render(<DeliveryListCard deliverAction={deliverAction} purchases={SHIPPED_PURCHASES} />, {
        wrapper,
      });
      const controls = results.map((_, index) => deliverActionAt(index));

      await act(async () => {
        for (const control of controls) control.click();
      });

      expect(deliverAction).toHaveBeenCalledTimes(results.length);
      expect(countRefusals()).toBe(times);
    },
  );

  it("発送済みの注文を、受け取った順で並べる", () => {
    render(<DeliveryListCard deliverAction={deliverAction} purchases={SHIPPED_PURCHASES} />);

    const codes = screen.getAllByText(/^0195f0c2-0000-7000-9000-00000000001/);

    expect(codes.map((element) => element.textContent)).toEqual(
      SHIPPED_PURCHASES.map(({ code }) => code),
    );
  });

  it("注文ごとに 1 つずつ確認の操作を出す", () => {
    render(<DeliveryListCard deliverAction={deliverAction} purchases={SHIPPED_PURCHASES} />);

    expect(screen.getAllByRole("button", { name: "配達済みにする" })).toHaveLength(
      SHIPPED_PURCHASES.length,
    );
  });

  it("押した注文の購入コードだけを送る", async () => {
    render(<DeliveryListCard deliverAction={deliverAction} purchases={SHIPPED_PURCHASES} />);

    await userEvent.click(deliverActionAt(1));

    expect(submittedCodes(0)).toEqual([SHIPPED_PURCHASES[1]?.code]);
  });

  it("同じ注文を続けて押しても 1 回だけ送り、別の注文は送る", async () => {
    render(<DeliveryListCard deliverAction={deliverAction} purchases={SHIPPED_PURCHASES} />);

    await act(async () => {
      deliverActionAt(0).click();
      deliverActionAt(0).click();
      deliverActionAt(1).click();
    });

    expect(deliverAction).toHaveBeenCalledTimes(2);
    expect(submittedCodes(0)).toEqual([SHIPPED_PURCHASES[0]?.code]);
    expect(submittedCodes(1)).toEqual([SHIPPED_PURCHASES[1]?.code]);
  });

  it.each([0, 1])(
    "%i 番目の注文の確認が成立すると、その番号を添えて配達確認の見出しを出す",
    async (index) => {
      const code = SHIPPED_PURCHASES[index]?.code;
      deliverAction.mockImplementation(async (_state: DeliveryState, formData: FormData) =>
        succeededActionState({ purchaseCode: String(formData.get("purchaseCode")) }),
      );
      render(<DeliveryListCard deliverAction={deliverAction} purchases={SHIPPED_PURCHASES} />);

      await userEvent.click(deliverActionAt(index));

      expect(await screen.findByText("配達を確認しました")).toBeVisible();
      expect(screen.getByText(`注文 ${code} を配達済みにしました。`)).toBeVisible();
    },
  );

  it("配達を待っている注文が無ければ、その旨を述べる", () => {
    render(<DeliveryListCard deliverAction={deliverAction} purchases={[]} />);

    expect(screen.getByText("配達の確認を待っている注文はありません。")).toBeVisible();
    expect(screen.queryByRole("button", { name: "配達済みにする" })).not.toBeInTheDocument();
  });

  it("並べ切れなかった注文があれば、何件並べ、どちら側が欠けているかを一覧の上で伝える", () => {
    render(
      <DeliveryListCard
        deliverAction={deliverAction}
        partial={true}
        purchases={SHIPPED_PURCHASES}
      />,
    );

    const notice = screen.getByText(
      "発送済みの注文が多いため、新しい 2 件だけを古い順に並べています。これより古い注文は、ここに出ていません。",
    );

    expect(notice.compareDocumentPosition(screen.getByRole("list"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <DeliveryListCard deliverAction={deliverAction} purchases={SHIPPED_PURCHASES} />,
    );

    expect((await axe(container)).violations).toEqual([]);
  });

  it("通らなかったら、確認できなかったことを述べる", async () => {
    deliverAction.mockResolvedValueOnce(
      failedActionState({ formError: DELIVERY_CONFLICT_MESSAGE, kind: ErrorKind.CONFLICT }),
    );

    render(<DeliveryListCard deliverAction={deliverAction} purchases={SHIPPED_PURCHASES} />);

    await userEvent.click(deliverActionAt(0));

    expect(await screen.findByText("配達済みにできませんでした")).toBeVisible();
    expect(screen.getByText(DELIVERY_CONFLICT_MESSAGE)).toBeVisible();
  });

  it("確認している間は、押した行だけを押せなくする", async () => {
    deliverAction.mockReturnValueOnce(
      new Promise((resolve) => {
        settle = () =>
          resolve(succeededActionState({ purchaseCode: SHIPPED_PURCHASES[0]?.code ?? "" }));
      }),
    );

    render(<DeliveryListCard deliverAction={deliverAction} purchases={SHIPPED_PURCHASES} />);

    await userEvent.click(deliverActionAt(0));

    const pending = await screen.findByRole("button", { name: "確認しています…" });

    expect(pending).toHaveAttribute("aria-disabled", "true");

    for (const control of screen.getAllByRole("button", { name: "配達済みにする" })) {
      expect(control).toBeEnabled();
      expect(control).not.toHaveAttribute("aria-disabled");
    }

    await act(async () => settle());
    await waitFor(() => expect(deliverActionAt(0)).toBe(pending));
    expect(pending).toBeEnabled();
    expect(pending).not.toHaveAttribute("aria-disabled");

    await userEvent.click(pending);

    expect(submittedCodes(1)).toEqual([SHIPPED_PURCHASES[0]?.code]);
  });

  it("通らなかった理由が無ければ、何も述べない", async () => {
    deliverAction.mockResolvedValueOnce(failedActionState({ kind: ErrorKind.CONFLICT }));

    render(<DeliveryListCard deliverAction={deliverAction} purchases={SHIPPED_PURCHASES} />);

    await userEvent.click(deliverActionAt(0));

    await waitFor(() => expect(deliverAction).toHaveBeenCalledOnce());

    expect(screen.queryByText("配達済みにできませんでした")).not.toBeInTheDocument();
    expect(screen.queryByText("配達を確認しました")).not.toBeInTheDocument();
  });

  it("送信に、画面を開いた人の値を載せる", () => {
    render(<DeliveryListCard deliverAction={deliverAction} purchases={SHIPPED_PURCHASES} />, {
      wrapper: ScreenPersonBoundary,
    });

    expect(viewersToSend()).toEqual(
      Array.from({ length: SHIPPED_PURCHASES.length }, () => SCREEN_PERSON.reference),
    );
  });

  it.each([
    { name: "今回送った注文の", sent: 0, title: "結果を確認できませんでした" },
    { name: "別の注文の", sent: 1, title: "配達済みにできませんでした" },
  ])("$name結果の分からない確認が残っていれば、見出しは「$title」", async ({ sent, title }) => {
    deliverAction.mockResolvedValue({
      ...withOpenSubmission(
        failedActionState({ formError: "応答がありません。" }),
        SHIPPED_PURCHASES[0]?.code ?? "",
      ),
      purchaseCode: SHIPPED_PURCHASES[sent]?.code,
    });
    render(<DeliveryListCard deliverAction={deliverAction} purchases={SHIPPED_PURCHASES} />, {
      wrapper: ScreenPersonBoundary,
    });

    await userEvent.click(deliverActionAt(sent));

    expect(await screen.findByText(title)).toBeVisible();
    expect(screen.getByText("応答がありません。")).toBeVisible();
  });

  it("続けて送った 2 件の結果がまとめて届いても、先の注文の履歴を次の送信へ渡す", async () => {
    const [first, second] = SHIPPED_PURCHASES.map(({ code }) => code);
    const failed = failedActionState({ formError: "応答がありません。" });
    const opened = { ...withOpenSubmission(failed, first ?? ""), purchaseCode: first };
    deliverAction.mockReturnValueOnce(
      new Promise((resolve) => {
        settle = () => resolve(opened);
      }),
    );
    deliverAction.mockResolvedValueOnce({ ...opened, purchaseCode: second });
    render(<DeliveryListCard deliverAction={deliverAction} purchases={SHIPPED_PURCHASES} />, {
      wrapper: ScreenPersonBoundary,
    });

    await userEvent.click(deliverActionAt(0));
    await userEvent.click(deliverActionAt(0));
    await act(async () => settle());

    await waitFor(() => expect(deliverAction).toHaveBeenCalledTimes(2));
    expect(deliverAction.mock.calls[1]?.[0]).toBe(opened);
    expect(await screen.findByText("配達済みにできませんでした")).toBeVisible();
  });
});
