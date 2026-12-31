// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import { openedWith, recordedActions } from "@/components/recorded-submission.fixture";
import { idleActionState } from "@/model/action-state";
import type { BulkIssueState } from "../../form-state";
import { BulkIssueRecord } from "../bulk-issue-record/bulk-issue-record";
import { BulkIssueConfirmDialog, type BulkIssueConfirmDialogProps } from "./confirm-dialog";

const confirmation = {
  fields: [
    ["expiresAt", "2030-12-31T23:00:00Z"],
    ["discountKind", "flat"],
  ] as const,
  summary: [{ term: "値引き", detail: "5 ドル引き" }],
};

const ACTIONS = recordedActions(() => Promise.resolve<BulkIssueState>(idleActionState()));

function renderDialog(overrides: Partial<BulkIssueConfirmDialogProps> = {}) {
  const props: BulkIssueConfirmDialogProps = {
    open: true,
    pending: false,
    disabled: false,
    onDismiss: vi.fn(),
    formAction: vi.fn(),
    confirmation,
    idempotencyKey: "0195f0c2-0000-7000-9000-0000000000f1",
    failures: [],
    outcomeOpen: false,
    openerRef: { current: null },
    ...overrides,
  };
  render(
    <BulkIssueRecord actions={ACTIONS} opened={openedWith()} operation="bulk-issue">
      <BulkIssueConfirmDialog {...props} />
    </BulkIssueRecord>,
  );
  return props;
}

type PageProps = Pick<BulkIssueConfirmDialogProps, "open"> & {
  /** 確認を開く操作とは別の操作を置くか。 */
  readonly hasOther?: boolean;
};

const onPageDismiss = vi.fn();
const pageAction = vi.fn();

/** 確認を開く操作と、別の操作を持つ画面。 */
function Page({ open, hasOther = true }: PageProps) {
  const openerRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button ref={openerRef} type="button">
        内容を確認する
      </button>
      {hasOther ? <button type="button">別の操作</button> : null}
      <BulkIssueRecord actions={ACTIONS} opened={openedWith()} operation="bulk-issue">
        <BulkIssueConfirmDialog
          confirmation={confirmation}
          disabled={false}
          failures={[]}
          formAction={pageAction}
          idempotencyKey="0195f0c2-0000-7000-9000-0000000000f1"
          onDismiss={onPageDismiss}
          open={open}
          openerRef={openerRef}
          outcomeOpen={false}
          pending={false}
        />
      </BulkIssueRecord>
    </>
  );
}

describe("BulkIssueConfirmDialog", () => {
  it("閉じているときは確認を出さない", () => {
    renderDialog({ open: false });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("全員に一枚、取消不可、押し直しで再発行を確認内に示す", async () => {
    renderDialog();
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("退会していない全員へ 1 枚ずつ発行します");
    expect(dialog).toHaveTextContent("発行は取り消せません");
    expect(dialog).toHaveTextContent("全員へもう 1 枚ずつ発行されます");
    expect(within(dialog).getByRole("term")).toHaveTextContent("値引き");
    expect(within(dialog).getByRole("definition")).toHaveTextContent("5 ドル引き");
  });

  it("送信時に内容、冪等キー、確認信号を載せる", async () => {
    const props = renderDialog();
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "全員へ発行する" }));
    const data = vi.mocked(props.formAction).mock.calls[0]?.[0];
    expect([...(data?.entries() ?? [])]).toEqual([
      ["expiresAt", "2030-12-31T23:00:00Z"],
      ["discountKind", "flat"],
      ["idempotencyKey", props.idempotencyKey],
      ["confirmed", "bulk-issue-confirmed"],
    ]);
    expect(props.onDismiss).not.toHaveBeenCalled();
  });

  it("取り消すと送らない", async () => {
    const props = renderDialog();
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    expect(props.formAction).not.toHaveBeenCalled();
    expect(props.onDismiss).toHaveBeenCalledOnce();
  });

  it("応答待ちはやめる操作と Escape で確認を閉じさせない", async () => {
    const props = renderDialog({ pending: true });
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("button", { name: "やめる" })).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    expect(props.onDismiss).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("応答待ちは、待っていることを操作自身の名前で伝えて押せなくする", async () => {
    renderDialog({ pending: true });
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("button", { name: "発行しています…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("送信を始めさせない間は、送る操作だけを押せなくする", async () => {
    renderDialog({ disabled: true });
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("button", { name: "全員へ発行する" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "やめる" })).toBeEnabled();
  });

  it("応答待ちでも、画面を離れたら閉じたことを伝える", async () => {
    const props = renderDialog({ pending: true });
    await screen.findByRole("alertdialog");

    act(() => overlayHistoryStore.dismissAll());

    expect(props.onDismiss).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  // ----- focus の行き先 -----
  it("失敗を持って開くと、失敗の知らせへ focus を移す", async () => {
    renderDialog({ failures: ["接続できません"] });

    const alert = await screen.findByRole("alert");

    await waitFor(() => expect(alert.parentElement).toHaveFocus());
  });

  it("失敗が無ければ、「やめる」へ focus を移す", async () => {
    renderDialog();
    await screen.findByRole("alertdialog");

    await waitFor(() => expect(screen.getByRole("button", { name: "やめる" })).toHaveFocus());
  });

  it("閉じると、開いたときに focus があった操作へ戻す", async () => {
    const { rerender } = render(<Page open={false} />);
    act(() => screen.getByRole("button", { name: "別の操作" }).focus());

    rerender(<Page open />);
    await screen.findByRole("alertdialog");
    rerender(<Page open={false} />);

    await waitFor(() => expect(screen.getByRole("button", { name: "別の操作" })).toHaveFocus());
  });

  it("開いたときにどこにも focus が無ければ、閉じると、確認を開く操作へ移す", async () => {
    const { rerender } = render(<Page open={false} />);

    rerender(<Page open />);
    await screen.findByRole("alertdialog");
    rerender(<Page open={false} />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "内容を確認する" })).toHaveFocus(),
    );
  });

  it("開いたときに focus があった操作が消えていれば、閉じると、確認を開く操作へ移す", async () => {
    const { rerender } = render(<Page open={false} />);
    act(() => screen.getByRole("button", { name: "別の操作" }).focus());

    rerender(<Page open />);
    await screen.findByRole("alertdialog");
    rerender(<Page hasOther={false} open />);
    rerender(<Page hasOther={false} open={false} />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "内容を確認する" })).toHaveFocus(),
    );
  });

  it("失敗は確認内に示す", async () => {
    renderDialog({ failures: ["接続できません", "再送してください"] });
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("接続できません");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("再送してください");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("一括発行できませんでした");
  });

  it("結果が定まらない失敗の見出しでは、発行できなかったと言い切らない", async () => {
    renderDialog({ failures: ["接続できません"], outcomeOpen: true });
    const alert = within(await screen.findByRole("alertdialog")).getByRole("alert");
    expect(alert).toHaveTextContent("結果を確認できませんでした");
    expect(alert).not.toHaveTextContent("一括発行できませんでした");
  });

  it("結果が定まらない失敗を示した確認も、アクセシビリティ違反を持たない", async () => {
    renderDialog({ failures: ["接続できません"], outcomeOpen: true });
    const dialog = await screen.findByRole("alertdialog");
    expect((await axe(dialog)).violations).toEqual([]);
  });
});
