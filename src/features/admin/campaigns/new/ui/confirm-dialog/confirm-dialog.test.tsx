// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import { ScreenPersonBoundary, viewersToSend } from "@/components/viewer-boundary.fixture";
import { SCREEN_PERSON } from "@/model/viewer.fixture";
import type { CampaignConfirmation } from "../../campaign-summary";
import { CampaignConfirmDialog, type CampaignConfirmDialogProps } from "./confirm-dialog";

const CONFIRMATION: CampaignConfirmation = {
  fields: [
    ["code", "welcome-2026"],
    ["discountKind", "rate"],
    ["discountMaxAmount", "20"],
  ],
  summary: [
    { term: "キャンペーンコード", detail: "WELCOME-2026" },
    { term: "値引き", detail: "15% 引き（1 回 20 ドルまで）" },
    { term: "最低購入額", detail: "なし" },
  ],
};
const IDEMPOTENCY_KEY = "0195f0c2-0000-7000-a000-000000000003";

function renderDialog(overrides: Partial<CampaignConfirmDialogProps> = {}) {
  const props: CampaignConfirmDialogProps = {
    open: true,
    pending: false,
    openerRef: { current: null },
    onDismiss: vi.fn(),
    formAction: vi.fn(),
    confirmation: CONFIRMATION,
    idempotencyKey: IDEMPOTENCY_KEY,
    failures: [],
    outcomeOpen: false,
    ...overrides,
  };

  return {
    ...render(<CampaignConfirmDialog {...props} />, { wrapper: ScreenPersonBoundary }),
    props,
  };
}

describe("CampaignConfirmDialog", () => {
  // ----- 閉じているとき -----
  it("開いていなければ何も出さない", () => {
    renderDialog({ open: false });

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  // ----- 開いているとき -----
  it("定義してよいかを問う見出しで開く", async () => {
    renderDialog();

    expect(await screen.findByRole("alertdialog")).toHaveAccessibleName(
      "この内容でキャンペーンを定義しますか？",
    );
  });

  it("定義した後は直せず、同じコードをもう使えないことを本文に書く", async () => {
    renderDialog();

    expect(await screen.findByRole("alertdialog")).toHaveAccessibleDescription(
      "定義した後は内容を変えられず、同じコードはもう使えません。配布を止めることはできます。",
    );
  });

  it("復唱を、語と値の組として渡された順に並べる", async () => {
    renderDialog();

    const dialog = await screen.findByRole("alertdialog");

    expect(
      within(dialog)
        .getAllByRole("term")
        .map((term) => term.textContent),
    ).toEqual(["キャンペーンコード", "値引き", "最低購入額"]);
    expect(
      within(dialog)
        .getAllByRole("definition")
        .map((detail) => detail.textContent),
    ).toEqual(["WELCOME-2026", "15% 引き（1 回 20 ドルまで）", "なし"]);
  });

  it("送ると、送る項目・冪等キー・確認の合図を載せる", async () => {
    const { props } = renderDialog();

    const dialog = await screen.findByRole("alertdialog");

    await userEvent.click(within(dialog).getByRole("button", { name: "定義する" }));

    const sent = vi.mocked(props.formAction).mock.calls[0]?.[0];

    expect(sent?.get("code")).toBe("welcome-2026");
    expect(sent?.get("discountKind")).toBe("rate");
    expect(sent?.get("discountMaxAmount")).toBe("20");
    expect(sent?.get("idempotencyKey")).toBe(IDEMPOTENCY_KEY);
    expect(sent?.get("confirmed")).toBe("true");
  });

  it("送っても自分では閉じない", async () => {
    const { props } = renderDialog();

    const dialog = await screen.findByRole("alertdialog");

    await userEvent.click(within(dialog).getByRole("button", { name: "定義する" }));

    expect(props.onDismiss).not.toHaveBeenCalled();
  });

  it("やめる操作は送らず、確認をやめたことだけを伝える", async () => {
    const { props } = renderDialog();

    const dialog = await screen.findByRole("alertdialog");

    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));

    expect(props.formAction).not.toHaveBeenCalled();
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
  });

  it("Escape で閉じようとしたときも、送らずに確認をやめたことを伝える", async () => {
    const { props } = renderDialog();

    await screen.findByRole("alertdialog");
    await userEvent.keyboard("{Escape}");

    expect(props.formAction).not.toHaveBeenCalled();
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
  });

  // ----- 送っている間 -----
  it("送っている間は、待っていることを操作自身の名前で伝えて押せなくする", async () => {
    renderDialog({ pending: true });

    const dialog = await screen.findByRole("alertdialog");

    expect(within(dialog).getByRole("button", { name: "定義しています…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("送っている間は、やめる操作でも Escape でも閉じさせない", async () => {
    const { props } = renderDialog({ pending: true });

    const dialog = await screen.findByRole("alertdialog");

    expect(within(dialog).getByRole("button", { name: "やめる" })).toBeDisabled();
    await userEvent.keyboard("{Escape}");

    expect(props.onDismiss).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBe(dialog);
  });

  it("送っている間でも、画面を離れたら閉じたことを伝える", async () => {
    const { props } = renderDialog({ pending: true });

    await screen.findByRole("alertdialog");
    act(() => overlayHistoryStore.dismissAll());

    expect(props.onDismiss).toHaveBeenCalledExactlyOnceWith(true);
  });

  // ----- 失敗を返されたとき -----
  it("失敗が無ければ、失敗の報せを出さない", async () => {
    renderDialog();

    const dialog = await screen.findByRole("alertdialog");

    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("直前の失敗を、1 つの報せの中に 1 つずつ出す", async () => {
    renderDialog({ failures: ["全体の文言", "期間の組み合わせを確認してください。"] });

    const dialog = await screen.findByRole("alertdialog");
    const alert = within(dialog).getByRole("alert");

    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
    expect(alert).toHaveTextContent("定義できませんでした");
    expect(within(alert).getByText("全体の文言")).toBeInTheDocument();
    expect(within(alert).getByText("期間の組み合わせを確認してください。")).toBeInTheDocument();
  });

  it("結果が定まらない失敗の見出しでは、定義できなかったと言い切らない", async () => {
    renderDialog({ failures: ["全体の文言"], outcomeOpen: true });

    const dialog = await screen.findByRole("alertdialog");
    const alert = within(dialog).getByRole("alert");

    expect(alert).toHaveTextContent("結果を確認できませんでした");
    expect(alert).not.toHaveTextContent("定義できませんでした");
  });

  it("失敗を持って開くと、失敗の知らせへ focus を移す", async () => {
    renderDialog({ failures: ["全体の文言"] });

    const alert = await screen.findByRole("alert");

    await waitFor(() => expect(alert.parentElement).toHaveFocus());
  });

  it("失敗を出した状態で a11y 検査を通る", async () => {
    renderDialog({ failures: ["全体の文言"] });

    const dialog = await screen.findByRole("alertdialog");

    expect(
      (await axe(dialog, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  it("送信に、画面を開いた人の値を載せる", async () => {
    renderDialog();
    await screen.findByRole("alertdialog");

    expect(viewersToSend()).toEqual([SCREEN_PERSON.reference]);
  });
});
