// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { ScreenPersonBoundary, viewersToSend } from "@/components/viewer-boundary.fixture";
import { failedActionState, idleActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

vi.mock("../../actions", () => ({ clearCartAction: vi.fn() }));

import { CART_TARGET } from "../../cart-target";
import type { CartClearing } from "../../use-cart-clearing";
import { CartClearDialog } from "./clear-dialog";

const FAILED = failedActionState<void>({ formError: "応答がありません。" });

function renderDialog(overrides: Partial<CartClearing> = {}) {
  const clearing = {
    open: vi.fn(),
    isOpen: true,
    dialog: {
      failureRef: { current: null },
      onOpenChange: vi.fn(),
      onOpenAutoFocus: vi.fn(),
      onCloseAutoFocus: vi.fn(),
    },
    pending: false,
    state: idleActionState(),
    submit: vi.fn(),
    ...overrides,
  } satisfies CartClearing;

  render(<CartClearDialog clearing={clearing} />, { wrapper: ScreenPersonBoundary });

  return clearing;
}

describe("CartClearDialog", () => {
  it("閉じていれば何も出さない", () => {
    renderDialog({ isOpen: false });

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("戻すには入れ直すことになると伝え、画面を開いた人の値を載せて送る", async () => {
    const { submit } = renderDialog();
    const dialog = screen.getByRole("alertdialog", { name: "カートを空にしますか？" });

    expect(dialog).toHaveAccessibleDescription(/入れ直す/);
    expect(viewersToSend()).toEqual([SCREEN_PERSON.reference]);

    await userEvent.click(within(dialog).getByRole("button", { name: "カートを空にする" }));

    expect(submit).toHaveBeenCalledOnce();
  });

  it("やめる操作は、送らずに閉じることだけを伝える", async () => {
    const { dialog, submit } = renderDialog();

    await userEvent.click(screen.getByRole("button", { name: "キャンセル" }));

    expect(dialog.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(submit).not.toHaveBeenCalled();
  });

  it("送信中は、待っていることを操作の名前で伝え、やめる操作も押せなくする", () => {
    renderDialog({ pending: true });

    expect(screen.getByRole("button", { name: "空にしています…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("button", { name: "キャンセル" })).toBeDisabled();
  });

  it.each([
    { state: FAILED, title: "カートを空にできませんでした" },
    { state: withOpenSubmission(FAILED, CART_TARGET), title: "結果を確認できませんでした" },
  ])("失敗を「$title」の見出しで、focus を移せる場所に出す", ({ state, title }) => {
    const { dialog } = renderDialog({ state });
    const alert = screen.getByRole("alert");

    expect(alert).toHaveTextContent(title);
    expect(alert).toHaveTextContent("応答がありません。");
    expect(dialog.failureRef.current).toContainElement(alert);
  });

  it("理由の無い失敗では、見出しごと出さない", () => {
    renderDialog({ state: failedActionState<void>({ formError: null }) });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("失敗を出した状態で a11y 自動検査に違反しない", async () => {
    renderDialog({ state: FAILED });

    expect((await axe(document.body)).violations).toEqual([]);
  });
});
