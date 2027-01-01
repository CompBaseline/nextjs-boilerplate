// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { createRefusalRegion, REFUSED_FOR_VIEWER } from "@/components/personal-content.fixture";
import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import type { Product } from "@/model/product/product";
import { toProductCategoryId, toProductId, toProductStatusId } from "@/model/product/product";
import { VIEWER_FIELD } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";
import { ADMIN_PRODUCT_LIST_PATH, adminProductStockPath } from "../../paths";
import { STOCK_OPEN_MESSAGE, type StockFormState } from "./form-state";
import { STOCK_DIRECTION } from "./stock-direction";
import { AdminProductStockView, type AdminProductStockViewProps } from "./view";

const PRODUCT: Product = {
  id: toProductId("0195f0c2-0000-7000-8000-000000000001"),
  name: "ワイヤレスイヤホン",
  description: null,
  price: "19.99",
  quantity: 128,
  stockWarningThreshold: null,
  status: { id: toProductStatusId("status-1"), name: "在庫あり" },
  category: { id: toProductCategoryId("category-1"), name: "電子機器" },
  publishedAt: null,
  discontinuedAt: null,
  imagePaths: [],
  version: 4,
};

const idle = () => Promise.resolve(idleActionState<void>());

type AdjustAction = AdminProductStockViewProps["adjustAction"];

function renderView(adjustAction: AdjustAction = idle) {
  return render(<AdminProductStockView adjustAction={adjustAction} product={PRODUCT} />, {
    wrapper: ScreenPersonBoundary,
  });
}

async function submit() {
  await userEvent.click(screen.getByRole("button", { name: "在庫を更新" }));
}

const refuse: AdjustAction = () => Promise.resolve(REFUSED_FOR_VIEWER);

describe("AdminProductStockView", () => {
  it("ログインの理由で断られたら、いまの人を 1 度だけ確かめさせる", async () => {
    const { wrapper, countRefusals } = createRefusalRegion();
    render(<AdminProductStockView adjustAction={refuse} product={PRODUCT} />, { wrapper });

    await submit();

    await waitFor(() => expect(countRefusals()).toBe(1));
  });

  it("対象を hidden の欄で持ち回る", () => {
    const { container } = renderView();

    expect(container.querySelector('input[name="productId"]')).toHaveValue(PRODUCT.id);
  });

  it("送るのをやめる導線を一覧へ向ける", () => {
    renderView();

    expect(screen.getByRole("link", { name: "キャンセル" })).toHaveAttribute(
      "href",
      ADMIN_PRODUCT_LIST_PATH,
    );
  });

  it("結果が無いうちは失敗の報せを出さない", () => {
    renderView();

    expect(screen.queryByText("在庫を更新できませんでした")).not.toBeInTheDocument();
  });

  it("送信そのものの失敗をフォームの先頭に出す", async () => {
    renderView(() =>
      Promise.resolve(failedActionState<void>({ formError: "問題が発生しました。" })),
    );

    await submit();

    expect(await screen.findByText("在庫を更新できませんでした")).toBeInTheDocument();
    expect(screen.getByText("問題が発生しました。")).toBeInTheDocument();
  });

  it("入力の誤りは欄のそばだけに出し、要約を置かない", async () => {
    renderView(() =>
      Promise.resolve(
        failedActionState<void>({
          formError: null,
          fieldErrors: { quantity: ["1 以上の整数を入力してください。"] },
        }),
      ),
    );

    await submit();

    expect(await screen.findByText("1 以上の整数を入力してください。")).toBeInTheDocument();
    expect(screen.queryByText("在庫を更新できませんでした")).not.toBeInTheDocument();
  });

  it("並行して動かされて拒まれたときだけ、読み込み直す導線を添える", async () => {
    renderView(() =>
      Promise.resolve(
        failedActionState<void>({
          formError: "現在の状態ではこの操作を実行できません。",
          kind: ErrorKind.CONFLICT,
        }),
      ),
    );

    await submit();

    const feedback = await screen.findByRole("alert");

    expect(within(feedback).getByRole("link", { name: "読み込み直す" })).toHaveAttribute(
      "href",
      adminProductStockPath(PRODUCT.id),
    );
  });

  it("通信の失敗には読み込み直す導線を添えない", async () => {
    renderView(() =>
      Promise.resolve(
        failedActionState<void>({
          formError: "問題が発生しました。",
          kind: ErrorKind.INTERNAL,
        }),
      ),
    );

    await submit();

    const feedback = await screen.findByRole("alert");

    // 現在の在庫の枠にも同じ呼び名の導線があるため、報せの内側だけを見る。
    expect(within(feedback).queryByRole("link", { name: "読み込み直す" })).not.toBeInTheDocument();
  });

  it("入力を直した時点で直前の結果を下げ、送り直せばまた出す", async () => {
    const adjust = vi.fn(() =>
      Promise.resolve(failedActionState<void>({ formError: "問題が発生しました。" })),
    );

    renderView(adjust);
    await submit();
    await screen.findByText("在庫を更新できませんでした");

    await userEvent.type(screen.getByRole("spinbutton", { name: /数量/ }), "5");

    expect(screen.queryByText("在庫を更新できませんでした")).not.toBeInTheDocument();

    await submit();

    expect(await screen.findByText("在庫を更新できませんでした")).toBeInTheDocument();
  });

  it("差し引く操作が失敗した後も向きと量を残し、押し直すと同じ向きで送る", async () => {
    const adjust = vi.fn<AdjustAction>(() =>
      Promise.resolve(failedActionState<void>({ formError: "問題が発生しました。" })),
    );

    renderView(adjust);
    await userEvent.click(screen.getByRole("radio", { name: "差し引く" }));
    await userEvent.type(screen.getByRole("spinbutton", { name: /数量/ }), "3");
    await submit();
    await screen.findByText("在庫を更新できませんでした");

    expect(screen.getByRole("radio", { name: "差し引く" })).toBeChecked();

    await submit();
    await waitFor(() => expect(adjust).toHaveBeenCalledTimes(2));

    const [first, second] = adjust.mock.calls.map(([, data]) => [
      data.get("direction"),
      data.get("quantity"),
    ]);

    expect(first).toEqual(["deduct", "3"]);
    expect(second).toEqual(first);
  });

  it("続けて送っても 1 回だけ増減し、応答の後はもう一度送れる", async () => {
    const adjust = vi.fn((_previous: StockFormState, _formData: FormData) => idle());
    const { container } = renderView(adjust);
    const form = container.querySelector("form");

    await userEvent.click(screen.getByRole("radio", { name: "差し引く" }));
    await userEvent.type(screen.getByRole("spinbutton", { name: /数量/ }), "3");

    await act(async () => {
      form?.requestSubmit();
      form?.requestSubmit();
    });

    expect(adjust.mock.calls.map(([, sent]) => [...sent])).toEqual([
      [
        [VIEWER_FIELD, SCREEN_PERSON.reference],
        ["productId", PRODUCT.id],
        ["direction", STOCK_DIRECTION.DEDUCT],
        ["quantity", "3"],
      ],
    ]);

    await act(async () => form?.requestSubmit());

    expect(adjust).toHaveBeenCalledTimes(2);
  });

  it("a11y 検査を通る", async () => {
    const { container } = renderView();

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  it("結果の分からない更新が残っていれば、更新できなかったとは言い切らない", async () => {
    renderView(() =>
      Promise.resolve(
        withOpenSubmission(failedActionState<void>({ formError: STOCK_OPEN_MESSAGE }), PRODUCT.id),
      ),
    );

    await submit();

    expect(await screen.findByText("結果を確認できませんでした")).toBeInTheDocument();
    expect(screen.getByText(STOCK_OPEN_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText("在庫を更新できませんでした")).not.toBeInTheDocument();
  });

  it("別の商品の結果の分からない更新では、見出しを替えない", async () => {
    renderView(() =>
      Promise.resolve(
        withOpenSubmission(failedActionState<void>({ formError: "失敗しました。" }), "p-other"),
      ),
    );

    await submit();

    expect(await screen.findByText("在庫を更新できませんでした")).toBeInTheDocument();
  });
});
