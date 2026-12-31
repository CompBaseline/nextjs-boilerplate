// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { startTransition, useState } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";
import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import { ScreenPersonBoundary, viewersToSend } from "@/components/viewer-boundary.fixture";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { clearCartAction } = vi.hoisted(() => ({ clearCartAction: vi.fn() }));

vi.mock("../../actions", () => ({ clearCartAction }));

import type { CartActionState } from "../../actions";
import { CART_TARGET } from "../../cart-target";
import { CART_FOCUS_TARGET } from "../../focus-target";
import { CartClearButton } from "./clear-button";

async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "カートを空にする" }));

  return screen.findByRole("alertdialog");
}

/** dialog の中の実行ボタン。開く前の trigger と名前が同じなので dialog の内側から引く。 */
function confirmButton(dialog: HTMLElement) {
  return within(dialog).getByRole("button", { name: "カートを空にする" });
}

/** 成立と同時に、この操作が無くなる画面。 */
function CartPage() {
  const [isEmpty, setIsEmpty] = useState(false);

  clearCartAction.mockImplementation(async () => {
    startTransition(() => setIsEmpty(true));

    return succeededActionState(undefined);
  });

  return (
    <>
      <button data-cart-focus={CART_FOCUS_TARGET.ENTRANCE} type="button">
        カートを開く
      </button>
      {isEmpty ? null : <CartClearButton />}
    </>
  );
}

beforeEach(() => {
  clearCartAction.mockReset();
  clearCartAction.mockResolvedValue(succeededActionState(undefined));
});

describe("CartClearButton", () => {
  it("既定では確認を開かない", () => {
    render(<CartClearButton />);

    expect(screen.getByRole("button", { name: "カートを空にする" })).toBeVisible();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("押すと、戻すには入れ直すことになると確認で伝える", async () => {
    const user = userEvent.setup();

    render(<CartClearButton />);
    const dialog = await open(user);

    expect(within(dialog).getByText("カートを空にしますか？")).toBeVisible();
    expect(within(dialog).getByText(/入れ直す/)).toBeVisible();
  });

  it("確認の実行ボタンは submit として描画する", async () => {
    const user = userEvent.setup();

    render(<CartClearButton />);
    const dialog = await open(user);

    expect(confirmButton(dialog)).toHaveAttribute("type", "submit");
  });

  it("取り消しは送信せずに閉じる", async () => {
    const user = userEvent.setup();

    render(<CartClearButton />);
    const dialog = await open(user);
    await user.click(within(dialog).getByRole("button", { name: "キャンセル" }));

    expect(clearCartAction).not.toHaveBeenCalled();
  });

  it("実行するとカートを空にする要求を送る", async () => {
    const user = userEvent.setup();

    render(<CartClearButton />);
    const dialog = await open(user);
    await user.click(confirmButton(dialog));

    expect(clearCartAction).toHaveBeenCalledOnce();
  });

  it("送信中は押せず、閉じられず、進行中であることを文言で示し、成立したら閉じる", async () => {
    const user = userEvent.setup();
    const { promise, resolve } = Promise.withResolvers<CartActionState>();
    onTestFinished(() => resolve(succeededActionState(undefined)));
    clearCartAction.mockReturnValue(promise);

    render(<CartClearButton />);
    const dialog = await open(user);
    await user.click(confirmButton(dialog));

    const pending = await within(dialog).findByRole("button", { name: "空にしています…" });

    expect(pending).toHaveAttribute("aria-disabled", "true");

    expect(within(dialog).getByRole("button", { name: "キャンセル" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBe(dialog);

    await act(async () => resolve(succeededActionState(undefined)));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("成立して、この操作が画面から無くなったら、カートの入口へ focus を移す", async () => {
    const user = userEvent.setup();

    render(<CartPage />);
    await user.click(confirmButton(await open(user)));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "カートを空にする" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "カートを開く" })).toHaveFocus());
  });

  it("失敗したとき、利用者が見ている場所へ理由を出す", async () => {
    const user = userEvent.setup();

    clearCartAction.mockResolvedValue(
      failedActionState({ formError: "現在サービスを利用できません。" }),
    );

    render(<CartClearButton />);
    const dialog = await open(user);
    await user.click(confirmButton(dialog));

    expect(await within(dialog).findByText("カートを空にできませんでした")).toBeVisible();
    expect(within(dialog).getByText("現在サービスを利用できません。")).toBeVisible();
  });

  it("開き直したとき、前回の失敗の文言を持ち越さない", async () => {
    const user = userEvent.setup();

    clearCartAction.mockResolvedValue(
      failedActionState({ formError: "現在サービスを利用できません。" }),
    );

    render(<CartClearButton />);
    const failed = await open(user);
    await user.click(confirmButton(failed));
    expect(await within(failed).findByText("カートを空にできませんでした")).toBeVisible();

    await user.click(within(failed).getByRole("button", { name: "キャンセル" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    const reopened = await open(user);

    expect(within(reopened).queryByText("カートを空にできませんでした")).not.toBeInTheDocument();
  });

  it("画面を離れた後に失敗が届いたら確認を開き直し、やめるとこの操作へ戻す", async () => {
    const user = userEvent.setup();
    const { promise, resolve } = Promise.withResolvers<CartActionState>();
    onTestFinished(() => resolve(succeededActionState(undefined)));
    clearCartAction.mockReturnValue(promise);

    render(<CartClearButton />);
    await user.click(confirmButton(await open(user)));
    act(() => overlayHistoryStore.dismissAll());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await act(async () => resolve(failedActionState({ formError: "応答がありません。" })));

    const dialog = await screen.findByRole("alertdialog");

    expect(within(dialog).getByText("応答がありません。")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "キャンセル" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "カートを空にする" })).toHaveFocus(),
    );
  });

  it("送信していない間は失敗の文言を出さない", () => {
    render(<CartClearButton />);

    expect(screen.queryByText("カートを空にできませんでした")).not.toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    const user = userEvent.setup();
    const { baseElement } = render(<CartClearButton />);

    await open(user);

    expect((await axe(baseElement)).violations).toEqual([]);
  });

  it("送信に、画面を開いた人の値を載せる", async () => {
    render(<CartClearButton />, { wrapper: ScreenPersonBoundary });
    await open(userEvent.setup());

    expect(viewersToSend()).toEqual([SCREEN_PERSON.reference]);
  });

  it("結果の分からない送信が残っていれば、できなかったとは言い切らない", async () => {
    const user = userEvent.setup();
    clearCartAction.mockResolvedValue(
      withOpenSubmission(failedActionState({ formError: "応答がありません。" }), CART_TARGET),
    );

    render(<CartClearButton />, { wrapper: ScreenPersonBoundary });
    const dialog = await open(user);
    await user.click(confirmButton(dialog));

    expect(await within(dialog).findByText("結果を確認できませんでした")).toBeVisible();
    expect(within(dialog).queryByText("カートを空にできませんでした")).not.toBeInTheDocument();
  });
});
