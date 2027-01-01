// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";
import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import { createRefusalRegion, REFUSED_FOR_VIEWER } from "@/components/personal-content.fixture";
import { ScreenPersonBoundary, viewersToSend } from "@/components/viewer-boundary.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { withdrawAction } = vi.hoisted(() => ({ withdrawAction: vi.fn() }));

vi.mock("../../../actions", () => ({ withdrawAction }));

import { WITHDRAW_TARGET, type WithdrawFormState } from "../../../form-state";
import { WithdrawButton } from "./withdraw-button";

const CONFLICT_MESSAGE = "進行中の購入が残っているため退会できません。";

/** 答えを {@link answer} まで保留する。 */
function hold() {
  const { promise, resolve } = Promise.withResolvers<WithdrawFormState>();
  onTestFinished(() => resolve(succeededActionState(undefined)));
  withdrawAction.mockReturnValue(promise);

  return (state: WithdrawFormState) => act(async () => resolve(state));
}

/** 確認 dialog を開く。 */
async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "退会する" }));

  return screen.findByRole("alertdialog");
}

/** dialog の中の実行ボタン。開く前の trigger と名前が同じなので dialog の内側から引く。 */
function confirmButton(dialog: HTMLElement) {
  return within(dialog).getByRole("button", { name: "退会する" });
}

beforeEach(() => {
  withdrawAction.mockReset();
  withdrawAction.mockResolvedValue(failedActionState({ formError: CONFLICT_MESSAGE }));
});

describe("WithdrawButton", () => {
  it("ログインの理由で断られたら、いまの人を 1 度だけ確かめさせる", async () => {
    const { wrapper, countRefusals } = createRefusalRegion();
    withdrawAction.mockResolvedValue(REFUSED_FOR_VIEWER);
    render(<WithdrawButton />, { wrapper });

    await userEvent.click(confirmButton(await open(userEvent.setup())));

    await waitFor(() => expect(countRefusals()).toBe(1));
  });

  it("既定では確認を開かず、押せる操作だけを出す", () => {
    render(<WithdrawButton />);

    expect(screen.getByRole("button", { name: "退会する" })).toBeVisible();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("押すと戻せない操作であることを確認で伝える", async () => {
    const user = userEvent.setup();

    render(<WithdrawButton />);
    const dialog = await open(user);

    expect(within(dialog).getByText("退会してもよろしいですか？")).toBeVisible();
    expect(within(dialog).getByText(/元に戻すことはできません/)).toBeVisible();
  });

  it("退会成立後も関連データの処理に時間がかかることを伝える", async () => {
    const user = userEvent.setup();

    render(<WithdrawButton />);
    const dialog = await open(user);

    expect(dialog).toHaveAccessibleDescription(
      /退会が成立しても、関連データの処理には時間がかかる/,
    );
  });

  it("進行中の購入があると退会できないことを先に伝える", async () => {
    const user = userEvent.setup();

    render(<WithdrawButton />);
    const dialog = await open(user);

    expect(within(dialog).getByText(/進行中の購入が残っている場合は退会できません/)).toBeVisible();
  });

  it("実行を submit にして、押した時点で dialog を閉じない", async () => {
    const user = userEvent.setup();

    render(<WithdrawButton />);
    const dialog = await open(user);

    expect(confirmButton(dialog)).toHaveAttribute("type", "submit");
  });

  it("取り消しは送信せずに閉じる", async () => {
    const user = userEvent.setup();

    render(<WithdrawButton />);
    const dialog = await open(user);
    await user.click(within(dialog).getByRole("button", { name: "キャンセル" }));

    expect(withdrawAction).not.toHaveBeenCalled();
  });

  it("実行すると退会を送る", async () => {
    const user = userEvent.setup();

    render(<WithdrawButton />);
    const dialog = await open(user);
    await user.click(confirmButton(dialog));

    expect(withdrawAction).toHaveBeenCalledOnce();
  });

  it("退会できなかったとき理由を利用者が見ている場所へ出す", async () => {
    const user = userEvent.setup();

    render(<WithdrawButton />);
    const dialog = await open(user);
    await user.click(confirmButton(dialog));

    expect(await within(dialog).findByText("退会できませんでした")).toBeVisible();
    expect(within(dialog).getByText(CONFLICT_MESSAGE)).toBeVisible();
  });

  it("開き直したとき、前回の失敗の文言を持ち越さない", async () => {
    const user = userEvent.setup();

    render(<WithdrawButton />);
    const failed = await open(user);
    await user.click(confirmButton(failed));
    expect(await within(failed).findByText("退会できませんでした")).toBeVisible();

    await user.click(within(failed).getByRole("button", { name: "キャンセル" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    const reopened = await open(user);

    expect(within(reopened).queryByText("退会できませんでした")).not.toBeInTheDocument();
  });

  it("送信中は押せず、閉じられず、進行中であることを文言で示す", async () => {
    const user = userEvent.setup();
    const answer = hold();

    render(<WithdrawButton />);
    const dialog = await open(user);
    await user.click(confirmButton(dialog));

    const pending = await within(dialog).findByRole("button", { name: "退会しています…" });

    expect(pending).toHaveAttribute("aria-disabled", "true");
    expect(within(dialog).queryByRole("button", { name: "退会する" })).not.toBeInTheDocument();

    expect(within(dialog).getByRole("button", { name: "キャンセル" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBe(dialog);

    await answer(failedActionState({ formError: CONFLICT_MESSAGE }));
    expect(await screen.findByText("退会できませんでした")).toBeVisible();
  });

  it("画面を離れた後に失敗が届いたら確認を開き直し、やめると入口の操作へ戻す", async () => {
    const user = userEvent.setup();
    const answer = hold();

    render(<WithdrawButton />);
    await user.click(confirmButton(await open(user)));
    act(() => overlayHistoryStore.dismissAll());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await answer(failedActionState({ formError: CONFLICT_MESSAGE }));

    const dialog = await screen.findByRole("alertdialog");
    const failure = within(dialog).getByText(CONFLICT_MESSAGE).closest<HTMLElement>("[tabindex]");

    await waitFor(() => expect(failure).toHaveFocus());
    await user.click(within(dialog).getByRole("button", { name: "キャンセル" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "退会する" })).toHaveFocus());
  });

  it("成立の結果を受け取ったら確認を閉じる", async () => {
    const user = userEvent.setup();
    withdrawAction.mockResolvedValue(succeededActionState(undefined));

    render(<WithdrawButton />);
    await user.click(confirmButton(await open(user)));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("結果の分からない送信が残っていれば、断られた後も、できなかったとは言い切らない", async () => {
    const user = userEvent.setup();
    withdrawAction.mockResolvedValue(
      withOpenSubmission(
        failedActionState({ formError: CONFLICT_MESSAGE, kind: ErrorKind.CONFLICT }),
        WITHDRAW_TARGET,
      ),
    );

    render(<WithdrawButton />, { wrapper: ScreenPersonBoundary });
    const dialog = await open(user);
    await user.click(confirmButton(dialog));

    expect(await within(dialog).findByText("結果を確認できませんでした")).toBeVisible();
    expect(within(dialog).getByText(CONFLICT_MESSAGE)).toBeVisible();
    expect(within(dialog).queryByText("退会できませんでした")).not.toBeInTheDocument();
  });

  it("送信していない間は失敗の文言を出さない", () => {
    render(<WithdrawButton />);

    expect(screen.queryByText("退会できませんでした")).not.toBeInTheDocument();
  });

  it("退会できなかった理由が無ければ、見出しごと出さない", async () => {
    const user = userEvent.setup();

    withdrawAction.mockResolvedValue(failedActionState({}));

    render(<WithdrawButton />);
    const dialog = await open(user);
    await user.click(confirmButton(dialog));

    await waitFor(() => expect(withdrawAction).toHaveBeenCalled());

    expect(screen.queryByText("退会できませんでした")).not.toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    const user = userEvent.setup();
    const { baseElement } = render(<WithdrawButton />);

    await open(user);

    expect((await axe(baseElement)).violations).toEqual([]);
  });

  it("送信に、画面を開いた人の値を載せる", async () => {
    render(<WithdrawButton />, { wrapper: ScreenPersonBoundary });
    await open(userEvent.setup());

    expect(viewersToSend()).toEqual([SCREEN_PERSON.reference]);
  });
});
