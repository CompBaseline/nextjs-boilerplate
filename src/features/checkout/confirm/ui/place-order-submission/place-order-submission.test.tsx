// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { recordedActions, stoppedReply } from "@/components/recorded-submission.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState } from "@/model/action-state";
import { toCouponId } from "@/model/coupon/coupon";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";

import { EARPHONE_LINE } from "../../../checkout.fixture";
import { COUPON_ID_FIELD } from "../../../form-fields";
import { PLACE_ORDER_RESEND_CONFLICT_MESSAGE, type PlaceOrderFormState } from "../../../form-state";
import { OrderStage, placeOrderAnswer, refetchedFailure } from "../../../order-stage.fixture";
import { usePlaceOrderSubmission } from "./place-order-submission";

const COUPON_ID = toCouponId("0193a1c0-0001-7000-8000-000000000001");
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 読んだものを、そのまま見える形に出す姿。 */
function Consumer() {
  const submission = usePlaceOrderSubmission();
  const { submit, idempotencyKey, keyRef, chooseCoupon, dropCoupon } = submission;
  const send = useCallback((formData: FormData) => submit(formData, [EARPHONE_LINE]), [submit]);
  const choose = useCallback(() => chooseCoupon(COUPON_ID), [chooseCoupon]);

  return (
    <>
      <form action={send}>
        <input
          defaultValue={idempotencyKey}
          name={IDEMPOTENCY_KEY_FIELD}
          ref={keyRef}
          type="hidden"
        />
        <button type="submit">送る</button>
      </form>
      <button onClick={choose} type="button">
        選ぶ
      </button>
      <button onClick={dropCoupon} type="button">
        手放す
      </button>
      <output aria-label="キー">{idempotencyKey}</output>
      <output aria-label="理由">{submission.formError ?? "なし"}</output>
      <output aria-label="欄の理由">{submission.couponErrors?.join(" ") ?? "なし"}</output>
      <output aria-label="前の結果">{submission.outcomeOpen ? "不明" : "決着"}</output>
      <output aria-label="停止">{submission.contentChanged === null ? "なし" : "あり"}</output>
      <output aria-label="確かめ直し">{submission.recheck === null ? "なし" : "あり"}</output>
      <output aria-label="クーポンが外れた">{submission.couponDropped ? "はい" : "いいえ"}</output>
      <output aria-label="選択">{submission.couponSelection ?? "なし"}</output>
      <output aria-label="見せた明細">
        {submission.sentLines.map(({ productId }) => productId).join(" ") || "なし"}
      </output>
    </>
  );
}

function treeOf(content = <Consumer />) {
  return <OrderStage>{content}</OrderStage>;
}

function read(label: string) {
  return screen.getByRole("status", { name: label });
}

async function click(name: string) {
  await userEvent.click(screen.getByRole("button", { name }));
  await act(() => new Promise((resolve) => setTimeout(resolve)));
}

function rejectedCoupon(): PlaceOrderFormState {
  return refetchedFailure({
    formError: "使えませんでした",
    fieldErrors: { [COUPON_ID_FIELD]: ["選び直してください"] },
    kind: ErrorKind.VALIDATION,
  });
}

beforeEach(() => {
  placeOrderAnswer.mockReset();
  placeOrderAnswer.mockResolvedValue(idleActionState());
});

describe("PlaceOrderSubmission", () => {
  it("中身が外れて描き直されても、キー、止まった結果、前の結果が不明なこと、選んだクーポンを保つ", async () => {
    placeOrderAnswer
      .mockResolvedValueOnce(failedActionState({ formError: "不明", kind: ErrorKind.UNAVAILABLE }))
      .mockResolvedValueOnce({ status: "error", formError: "変わりました", contentChanged: true });

    const { rerender } = render(treeOf());
    const key = read("キー").textContent;
    await click("選ぶ");
    await click("送る");
    await click("送る");
    rerender(treeOf(<p>読めませんでした</p>));
    rerender(treeOf());

    expect(key).toMatch(UUID_V7);
    expect(read("キー")).toHaveTextContent(key);
    expect(read("前の結果")).toHaveTextContent("不明");
    expect(read("停止")).toHaveTextContent("あり");
    expect(read("理由")).toHaveTextContent("変わりました");
    expect(read("選択")).toHaveTextContent(COUPON_ID);
    expect(read("見せた明細")).toHaveTextContent(EARPHONE_LINE.productId);
  });

  it("a11y 自動検査に違反しない。包んだだけで支援技術への見え方を変えない", async () => {
    const { container } = render(treeOf());

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe("usePlaceOrderSubmission", () => {
  it("まだ送っていないあいだは、理由も、止まった結果も、見せた明細も持たない", () => {
    render(treeOf());

    expect(read("理由")).toHaveTextContent("なし");
    expect(read("停止")).toHaveTextContent("なし");
    expect(read("確かめ直し")).toHaveTextContent("なし");
    expect(read("クーポンが外れた")).toHaveTextContent("いいえ");
    expect(read("前の結果")).toHaveTextContent("決着");
    expect(read("見せた明細")).toHaveTextContent("なし");
  });

  it("違い以外の失敗では、理由だけを持ち、止まった結果は持たない", async () => {
    placeOrderAnswer.mockResolvedValue(
      refetchedFailure({ formError: "在庫が変わりました", kind: ErrorKind.CONFLICT }),
    );

    render(treeOf());
    await click("送る");

    expect(read("理由")).toHaveTextContent("在庫が変わりました");
    expect(read("停止")).toHaveTextContent("なし");
  });

  it.each<[string, PlaceOrderFormState]>([
    [
      "見せた内容との違いで止まったら",
      { status: "error", formError: "変わりました", contentChanged: true },
    ],
    [
      "在庫か価格の変化で拒まれたら",
      refetchedFailure({ formError: "在庫が変わりました", kind: ErrorKind.CONFLICT }),
    ],
    ["クーポンを拒まれたら", rejectedCoupon()],
  ])("%s、画面の内容を確かめ直してもらう結果を持つ", async (_, answer) => {
    placeOrderAnswer.mockResolvedValue(answer);

    render(treeOf());
    await click("送る");

    expect(read("確かめ直し")).toHaveTextContent("あり");
  });

  it.each<[string, PlaceOrderFormState]>([
    ["結果の定まらない失敗", failedActionState({ formError: "不明", kind: ErrorKind.UNAVAILABLE })],
    ["分類を持たない失敗", failedActionState({ formError: "読めません" })],
  ])("%sでは、確かめ直してもらう結果を持たない", async (_, answer) => {
    placeOrderAnswer.mockResolvedValue(answer);

    render(treeOf());
    await click("送る");

    expect(read("理由")).not.toHaveTextContent("なし");
    expect(read("確かめ直し")).toHaveTextContent("なし");
  });

  it("前の結果が分からないまま送り直して競合しても、前の結果は不明のまま、確かめ直してもらう結果を持つ", async () => {
    placeOrderAnswer
      .mockResolvedValueOnce(failedActionState({ formError: "不明", kind: ErrorKind.UNAVAILABLE }))
      .mockResolvedValueOnce(
        refetchedFailure({ formError: "在庫が変わりました", kind: ErrorKind.CONFLICT }),
      );

    render(treeOf());
    const key = read("キー").textContent;
    await click("送る");
    await click("送る");

    expect(read("理由")).toHaveTextContent(PLACE_ORDER_RESEND_CONFLICT_MESSAGE);
    expect(read("確かめ直し")).toHaveTextContent("あり");
    expect(read("前の結果")).toHaveTextContent("不明");
    expect(read("キー")).toHaveTextContent(key);
  });

  it("選んだクーポンを手放すと外れたことを持ち、選び直すと消す", async () => {
    render(treeOf());
    await click("選ぶ");
    expect(read("クーポンが外れた")).toHaveTextContent("いいえ");

    await click("手放す");
    expect(read("クーポンが外れた")).toHaveTextContent("はい");

    await click("選ぶ");
    expect(read("クーポンが外れた")).toHaveTextContent("いいえ");
  });

  it("クーポンの拒否に答えて選び直した後に、それも手放したら、外れたことを持つ", async () => {
    placeOrderAnswer.mockResolvedValue(rejectedCoupon());

    render(treeOf());
    await click("送る");
    await click("選ぶ");
    await click("手放す");

    expect(read("クーポンが外れた")).toHaveTextContent("はい");
  });

  it("クーポンの拒否の後に選び直すと、2 つの理由を消す", async () => {
    placeOrderAnswer.mockResolvedValue(rejectedCoupon());

    render(treeOf());
    await click("送る");
    expect(read("欄の理由")).toHaveTextContent("選び直してください");
    await click("選ぶ");

    expect(read("欄の理由")).toHaveTextContent("なし");
    expect(read("理由")).toHaveTextContent("なし");
    expect(read("選択")).toHaveTextContent(COUPON_ID);
  });

  it("クーポンの拒否の後に手放しても、2 つの理由を残し、外れたとは別に言わない", async () => {
    placeOrderAnswer.mockResolvedValue(rejectedCoupon());

    render(treeOf());
    await click("選ぶ");
    await click("送る");
    await click("手放す");

    expect(read("選択")).toHaveTextContent("なし");
    expect(read("欄の理由")).toHaveTextContent("選び直してください");
    expect(read("理由")).toHaveTextContent("使えませんでした");
    expect(read("クーポンが外れた")).toHaveTextContent("いいえ");
  });

  it.each([
    ["選び直す", "選ぶ"],
    ["候補から消えて手放す", "手放す"],
  ])(
    "別の画面で注文が成立していて止まった後にクーポンを%sと、止めた注文を続けさせない",
    async (_, change) => {
      const actions = recordedActions(placeOrderAnswer, { stoppedBy: stoppedReply("outdated") });
      render(
        <OrderStage actions={actions}>
          <Consumer />
        </OrderStage>,
      );
      await click("送る");

      expect(screen.getByRole("button", { name: "それでも注文する" })).toBeVisible();

      await click(change);

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("ほかの理由で止まった案内は、クーポンを選び直しても残す", async () => {
    const actions = recordedActions(placeOrderAnswer, { stoppedBy: stoppedReply("collided") });
    render(
      <OrderStage actions={actions}>
        <Consumer />
      </OrderStage>,
    );
    await click("送る");
    await click("選ぶ");

    expect(screen.getByRole("alert")).toBeVisible();
  });

  it("外で読もうとしたら、その場で落とす", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(() => render(<Consumer />)).toThrow(
      "PlaceOrderSubmission の外で確定の送信を読もうとしました",
    );

    vi.restoreAllMocks();
  });
});
