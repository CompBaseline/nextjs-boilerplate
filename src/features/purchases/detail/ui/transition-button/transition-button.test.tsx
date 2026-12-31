// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import type { ButtonVariant } from "@/components/design-system/action/button/button.definition";
import { BUTTON_VARIANT } from "@/components/design-system/action/button/button.definition";
import { ScreenPersonBoundary, viewersToSend } from "@/components/viewer-boundary.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { SCREEN_PERSON } from "@/model/viewer.fixture";
import type { PurchaseTransitionState } from "../../../form-state";
import { PurchaseTransitionButton } from "./transition-button";

const PURCHASE_CODE = "0195f0c2-0000-7000-9000-000000000001";
const RELOAD_HREF = `/purchases/${PURCHASE_CODE}`;

/**
 * 既定の props。個々のケースは、ここから必要な 1 つだけ差し替える。
 *
 * @param overrides - 既定から差し替えたい props だけを渡す。
 * @returns render 結果と、渡した formAction。
 */
function renderButton(
  overrides: Partial<{
    state: PurchaseTransitionState;
    pending: boolean;
    variant: ButtonVariant;
    confirmVariant: ButtonVariant;
    formAction: (formData: FormData) => void;
  }> = {},
) {
  const formAction = overrides.formAction ?? vi.fn();

  render(
    <PurchaseTransitionButton
      confirmDescription="この注文を取り消します。元に戻すことはできません。"
      confirmTitle="この注文をキャンセルしますか？"
      failureTitle="キャンセルできませんでした"
      formAction={formAction}
      label="キャンセルする"
      pending={overrides.pending ?? false}
      pendingLabel="キャンセルしています…"
      purchaseCode={PURCHASE_CODE}
      reloadHref={RELOAD_HREF}
      state={overrides.state ?? idleActionState()}
      {...(overrides.variant === undefined ? {} : { variant: overrides.variant })}
      {...(overrides.confirmVariant === undefined
        ? {}
        : { confirmVariant: overrides.confirmVariant })}
    />,
    { wrapper: ScreenPersonBoundary },
  );

  return { formAction };
}

/**
 * 確認を開く。
 *
 * @param user - `userEvent.setup()` が返す操作主体。
 * @returns 開いた確認ダイアログの要素。
 */
async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "キャンセルする" }));

  return screen.findByRole("alertdialog");
}

describe("PurchaseTransitionButton", () => {
  it("既定では確認を開かず、押せる操作だけを出す", () => {
    renderButton();

    expect(screen.getByRole("button", { name: "キャンセルする" })).toBeVisible();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("開く操作と確定操作で、別の見た目を指定できる", async () => {
    const user = userEvent.setup();
    renderButton({
      variant: BUTTON_VARIANT.OUTLINE,
      confirmVariant: BUTTON_VARIANT.DESTRUCTIVE,
    });

    expect(screen.getByRole("button", { name: "キャンセルする" })).toHaveClass("border-border");

    const dialog = await open(user);

    expect(within(dialog).getByRole("button", { name: "キャンセルする" })).toHaveClass(
      "bg-destructive",
    );
  });

  it("確定操作の見た目を省くと、開く操作に揃う", async () => {
    const user = userEvent.setup();
    renderButton({ variant: BUTTON_VARIANT.OUTLINE });

    const dialog = await open(user);

    expect(within(dialog).getByRole("button", { name: "キャンセルする" })).toHaveClass(
      "border-border",
    );
  });

  it("押すと、起きることと戻せるかどうかを確認で伝える", async () => {
    const user = userEvent.setup();
    renderButton();

    const dialog = await open(user);

    expect(within(dialog).getByText("この注文をキャンセルしますか？")).toBeVisible();
    expect(within(dialog).getByText(/元に戻すことはできません/)).toBeVisible();
  });

  it("対象の購入コードを purchaseCode 欄に入れる", async () => {
    const user = userEvent.setup();
    renderButton();

    const dialog = await open(user);
    const hidden = within(dialog).getByDisplayValue(PURCHASE_CODE);

    expect(hidden).toHaveAttribute("name", "purchaseCode");
  });

  it("成立した状態で開き直しても alert を表示しない", async () => {
    const user = userEvent.setup();
    renderButton({ state: succeededActionState(undefined) });

    const dialog = await open(user);

    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("送信中は押せず、閉じられず、進行中であることを文言で示す", async () => {
    const user = userEvent.setup();
    renderButton({ pending: true });

    const dialog = await open(user);

    expect(within(dialog).getByRole("button", { name: "キャンセルしています…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(within(dialog).getByRole("button", { name: "やめる" })).toBeDisabled();
    await user.keyboard("{Escape}");

    expect(screen.getByRole("alertdialog")).toBe(dialog);
  });

  it("確認の中の操作で、対象の購入を送る", async () => {
    const user = userEvent.setup();
    const { formAction } = renderButton();

    const dialog = await open(user);
    await user.click(within(dialog).getByRole("button", { name: "キャンセルする" }));

    expect(formAction).toHaveBeenCalledOnce();
    expect(vi.mocked(formAction).mock.calls[0]?.[0].get("purchaseCode")).toBe(PURCHASE_CODE);
  });

  it("結果の分からない送信が残っていれば、できなかったとは言い切らない", async () => {
    const user = userEvent.setup();
    renderButton({
      state: withOpenSubmission(
        failedActionState<undefined>({
          formError: "いまの状況では…",
          kind: ErrorKind.CONFLICT,
        }),
        PURCHASE_CODE,
      ),
    });

    const dialog = await open(user);

    expect(within(dialog).getByText("結果を確認できませんでした")).toBeVisible();
    expect(within(dialog).queryByText("キャンセルできませんでした")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "読み込み直す" })).toBeVisible();
  });

  it("a11y 自動検査に違反しない", async () => {
    const user = userEvent.setup();
    renderButton();

    await open(user);

    expect((await axe(document.body)).violations).toEqual([]);
  });

  it("通らなかったことを確認の中で伝える", async () => {
    const user = userEvent.setup();
    renderButton({
      state: failedActionState({ formError: "いまの状況ではキャンセルできません。" }),
    });

    const dialog = await open(user);

    expect(within(dialog).getByText("キャンセルできませんでした")).toBeVisible();
    expect(within(dialog).getByText("いまの状況ではキャンセルできません。")).toBeVisible();
  });

  it("状況で拒まれたときは、読み込み直す導線を添える", async () => {
    const user = userEvent.setup();
    renderButton({
      state: failedActionState({ formError: "いまの状況では…", kind: ErrorKind.CONFLICT }),
    });

    const dialog = await open(user);

    expect(within(dialog).getByRole("link", { name: "読み込み直す" })).toHaveAttribute(
      "href",
      RELOAD_HREF,
    );
  });

  it("状況以外の理由で通らなかったときは、読み込み直す導線を出さない", async () => {
    const user = userEvent.setup();
    renderButton({
      state: failedActionState({ formError: "問題が発生しました。", kind: ErrorKind.INTERNAL }),
    });

    const dialog = await open(user);

    expect(within(dialog).queryByRole("link", { name: "読み込み直す" })).not.toBeInTheDocument();
  });

  it("文言の無い失敗では何も出さない", async () => {
    const user = userEvent.setup();
    renderButton({ state: failedActionState({ formError: null }) });

    const dialog = await open(user);

    expect(within(dialog).queryByText("キャンセルできませんでした")).not.toBeInTheDocument();
  });

  it("送信に、画面を開いた人の値を載せる", async () => {
    renderButton();
    await open(userEvent.setup());

    expect(viewersToSend()).toEqual([SCREEN_PERSON.reference]);
  });
});
