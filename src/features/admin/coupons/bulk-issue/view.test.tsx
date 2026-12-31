// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Activity,
  type ComponentProps,
  type ReactNode,
  startTransition,
  useCallback,
  useLayoutEffect,
  useState,
} from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";
import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import {
  openedWith,
  SeenObserver,
  sentView,
  stoppedReply,
} from "@/components/recorded-submission.fixture";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { readableWallClock } from "../../coupon-summary";
import { UnsavedChangesGuard } from "../../ui/unsaved-changes-guard/unsaved-changes-guard";
import type { BulkIssueState } from "./form-state";
import { PREVIOUS_TERMS, recordedBulkIssue } from "./recorded-bulk-issue.fixture";
import { BulkIssueRecord } from "./ui/bulk-issue-record/bulk-issue-record";

import { BulkIssueView } from "./view";

const guard = vi.hoisted(() => ({ when: false }));

vi.mock("@/components/app-starter/navigation-guard/navigation-guard", () => ({
  NavigationGuard: ({ children, when }: { children: ReactNode; when: boolean }) => {
    guard.when = when;

    return children;
  },
}));

beforeEach(() => {
  guard.when = false;
});

/** 送り直しへの拒否を、サーバーが結果の分からない失敗に替えたときの文言。 */
const UNCLEAR_MESSAGE = getDefaultErrorMeta(ErrorKind.INTERNAL).message;

type Answer = (formData: FormData) => Promise<BulkIssueState>;
type ViewOptions = Partial<Pick<ComponentProps<typeof BulkIssueView>, "categoryOptions">> &
  Partial<Pick<ComponentProps<typeof BulkIssueRecord>, "opened">> &
  NonNullable<Parameters<typeof recordedBulkIssue>[1]>;

const result = {
  issuedAt: "2026-12-07T03:00:00Z",
  expiresAt: "2030-12-31T23:00:00Z",
  recipientCount: 1204,
  issuedCouponCount: 1204,
};

const EITHER_MEANING = /前回の発行がまだ処理中か、.*一括発行の上限を超えています/;

function sending(...results: BulkIssueState[]) {
  const action = vi.fn<Answer>(() => Promise.resolve(idleActionState()));
  for (const item of results) action.mockResolvedValueOnce(item);
  return action;
}

/** 答えを保留する。途中で落ちても、後の試験の送信を待たせないよう、終わりに必ず答える。 */
function held<T>(fallback: T) {
  const waiting = Promise.withResolvers<T>();
  onTestFinished(() => waiting.resolve(fallback));
  return waiting;
}

vi.stubGlobal("IntersectionObserver", SeenObserver);

function renderView(
  answer: Answer = sending(),
  { categoryOptions = [], opened = openedWith(), ...stops }: ViewOptions = {},
) {
  const actions = recordedBulkIssue(answer, stops);

  return render(
    <UnsavedChangesGuard>
      <BulkIssueRecord actions={actions} opened={opened} operation="bulk-issue">
        <BulkIssueView actions={actions} categoryOptions={categoryOptions} />
      </BulkIssueRecord>
    </UnsavedChangesGuard>,
  );
}

/** ルーターの代わり。画面の移動と送信の結果が、同じ描画で反映される条件を作る。 */
function Screens({ away = "/away?", children }: { away?: string; children: ReactNode }) {
  const [isAway, setAway] = useState(false);
  const toggle = useCallback(() => startTransition(() => setAway((current) => !current)), []);

  useLayoutEffect(() => overlayHistoryStore.sync(isAway ? away : "/issue?"), [away, isAway]);

  return (
    <>
      <button onClick={toggle} type="button">
        画面を移る
      </button>
      <Activity mode={isAway && !away.startsWith("/issue?") ? "hidden" : "visible"}>
        {children}
      </Activity>
    </>
  );
}

/**
 * 画面を移る。確認に塞がれた背面のボタンへ、直接 click を送る。
 *
 * 送信の結果を読む画面は、同期の `act` では残りの描画が置き去りになるため、`await` で待つ。
 */
async function move() {
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "画面を移る", hidden: true })),
  );
}

async function fill() {
  await userEvent.click(screen.getByRole("radio", { name: "定額" }));
  await userEvent.type(screen.getByRole("textbox", { name: "値引き額（ドル）" }), "5.00");
  await userEvent.click(screen.getByRole("radio", { name: "全商品" }));
  fireEvent.change(screen.getByLabelText("有効期限"), { target: { value: "2030-12-31T23:00" } });
}

async function confirm() {
  await userEvent.click(screen.getByRole("button", { name: "内容を確認する" }));
  return screen.findByRole("alertdialog");
}

async function send(dialog: HTMLElement) {
  await userEvent.click(within(dialog).getByRole("button", { name: "全員へ発行する" }));
  await act(() => new Promise((resolve) => setTimeout(resolve)));
}

/** 確認の中の、失敗の知らせを包む要素。記録の案内も同じ role を持つので、文から探す。 */
function failureIn(dialog: HTMLElement): HTMLElement | null {
  return within(dialog).getByText("接続できません").closest<HTMLElement>("[tabindex]");
}

/** 用語とその値の組を、並んだ順に読む。 */
function termsIn(scope: HTMLElement): [string | null, string | null][] {
  const details = within(scope).getAllByRole("definition");

  return within(scope)
    .getAllByRole("term")
    .map((term, index) => [term.textContent, details[index]?.textContent ?? null]);
}

function sent(action: ReturnType<typeof sending>, index: number): FormData {
  const data = action.mock.calls[index]?.[0];
  if (data === undefined) throw new Error("送信がありません");
  return data;
}

describe("BulkIssueView", () => {
  it("受給者を指定する欄を置かない", () => {
    renderView();

    expect(screen.queryByRole("textbox", { name: /受給者|利用者/ })).not.toBeInTheDocument();
  });

  it("アクセシビリティ違反を持たない", async () => {
    const { container } = renderView();

    expect((await axe(container)).violations).toEqual([]);
  });

  it("期限を空欄で離れると期限欄に誤りを示し、確認を開かない", async () => {
    renderView();
    await userEvent.click(screen.getByLabelText("有効期限"));
    await userEvent.tab();
    expect(screen.getByText("有効期限を入力してください。")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "内容を確認する" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("カテゴリ指定では選択した名前を確認で復唱する", async () => {
    renderView(sending(), {
      categoryOptions: [{ label: "家電", value: "0195f0c2-0000-7000-9000-0000000000c1" }],
    });
    await userEvent.click(screen.getByRole("radio", { name: "定額" }));
    await userEvent.type(screen.getByRole("textbox", { name: "値引き額（ドル）" }), "5.00");
    await userEvent.click(screen.getByRole("radio", { name: "特定のカテゴリ" }));
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "カテゴリ" }),
      "0195f0c2-0000-7000-9000-0000000000c1",
    );
    fireEvent.change(screen.getByLabelText("有効期限"), { target: { value: "2030-12-31T23:00" } });
    expect(await confirm()).toHaveTextContent("家電");
  });

  it("確認で全員1枚、取消不可、押し直しの意味を示し、やめても送らない", async () => {
    const action = sending();
    renderView(action);
    await fill();
    const dialog = await confirm();
    expect(dialog).toHaveTextContent("退会していない全員へ 1 枚ずつ発行します");
    expect(dialog).toHaveTextContent("発行は取り消せません");
    expect(dialog).toHaveTextContent("全員へもう 1 枚ずつ発行されます");
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    expect(action).not.toHaveBeenCalled();
  });

  it("成功結果に人数、枚数、発行日時を出す", async () => {
    renderView(sending(succeededActionState(result)));
    await fill();
    await send(await confirm());
    expect(await screen.findByText("一括発行が完了しました")).toBeInTheDocument();
    expect(screen.getByText("1,204 人")).toBeInTheDocument();
    expect(screen.getByText("1,204 枚")).toBeInTheDocument();
    expect(screen.getByText(/2026\/12\/07/)).toBeInTheDocument();
  });

  it("成功結果に、確認で復唱した条件をそのまま残す", async () => {
    renderView(sending(succeededActionState(result)));
    await fill();
    const dialog = await confirm();
    const confirmed = termsIn(dialog);
    await send(dialog);
    await screen.findByText("一括発行が完了しました");

    expect(confirmed.length).toBeGreaterThan(0);
    expect(termsIn(document.body)).toEqual(expect.arrayContaining(confirmed));
  });

  it("打ち始めると、書きかけとして離れる操作を見張らせる", async () => {
    renderView();

    expect(guard.when).toBe(false);

    await userEvent.click(screen.getByRole("radio", { name: "定額" }));

    await waitFor(() => expect(guard.when).toBe(true));
  });

  it("成功後に新しい発行を選ぶと別の冪等キーで送る", async () => {
    const action = sending(succeededActionState(result));
    renderView(action);
    await fill();
    await send(await confirm());
    await screen.findByText("一括発行が完了しました");
    await userEvent.click(screen.getByRole("button", { name: "新しく一括発行する" }));
    await fill();
    await send(await confirm());
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect(sent(action, 1).get(IDEMPOTENCY_KEY_FIELD)).not.toBe(
      sent(action, 0).get(IDEMPOTENCY_KEY_FIELD),
    );
  });

  it("応答待ちは確認を閉じられず、条件も変えられない", async () => {
    const waiting = held<BulkIssueState>(idleActionState());
    const action = vi.fn<Answer>(() => waiting.promise);
    renderView(action);
    await fill();
    const dialog = await confirm();
    await send(dialog);
    expect(await within(dialog).findByRole("button", { name: "発行しています…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(within(dialog).getByRole("button", { name: "やめる" })).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByLabelText("有効期限")).toBeDisabled();
    await act(async () => waiting.resolve(succeededActionState(result)));
    expect(await screen.findByText("一括発行が完了しました")).toBeInTheDocument();
    expect(action).toHaveBeenCalledOnce();
  });

  it("0人でも成功を示す", async () => {
    renderView(
      sending(succeededActionState({ ...result, recipientCount: 0, issuedCouponCount: 0 })),
    );
    await fill();
    await send(await confirm());
    expect(await screen.findByText("0 人")).toBeInTheDocument();
    expect(screen.getByText("0 枚")).toBeInTheDocument();
  });

  it("409は確定した拒否として次のキーを作る", async () => {
    const action = sending(
      failedActionState({ formError: "人数が上限を超えました", kind: ErrorKind.CONFLICT }),
    );
    renderView(action);
    await fill();
    const dialog = await confirm();
    await send(dialog);
    expect(await within(dialog).findByText("人数が上限を超えました")).toBeInTheDocument();
    expect(screen.getByLabelText("有効期限")).toBeEnabled();
    await send(dialog);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect(sent(action, 1).get(IDEMPOTENCY_KEY_FIELD)).not.toBe(
      sent(action, 0).get(IDEMPOTENCY_KEY_FIELD),
    );
  });

  it("結果不明の失敗では欄を止めて同じ内容とキーで再送する", async () => {
    const action = sending(
      failedActionState({ formError: "一時的に接続できません", kind: ErrorKind.UNAVAILABLE }),
    );
    renderView(action);
    await fill();
    const dialog = await confirm();
    await send(dialog);
    expect(await within(dialog).findByText("一時的に接続できません")).toBeInTheDocument();
    expect(screen.getByLabelText("有効期限")).toBeDisabled();
    expect(
      screen.getByText(/前回の発行結果が分かるまで、内容は変えられません/),
    ).toBeInTheDocument();
    await send(dialog);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect([...sent(action, 1).entries()]).toEqual([...sent(action, 0).entries()]);
  });

  it("結果不明のあとの送り直しが続けて 409 でも、どちらとも読める文言を出し、欄を止めたまま同じ内容とキーで再送する", async () => {
    const limitExceeded = (): BulkIssueState =>
      failedActionState({
        formError: "受給対象の利用者が一括発行の上限を超えています。発行は行われていません。",
        kind: ErrorKind.CONFLICT,
      });
    const action = sending(
      failedActionState({ formError: "接続できません", kind: ErrorKind.UNAVAILABLE }),
      limitExceeded(),
      limitExceeded(),
    );
    renderView(action);
    await fill();
    const dialog = await confirm();
    await send(dialog);
    await within(dialog).findByText("接続できません");
    await send(dialog);

    expect(await within(dialog).findByText(EITHER_MEANING)).toBeInTheDocument();
    expect(within(dialog).queryByText(/発行は行われていません/)).not.toBeInTheDocument();
    expect(within(dialog).getByText("結果を確認できませんでした")).toBeInTheDocument();
    expect(screen.getByLabelText("有効期限")).toBeDisabled();

    await send(dialog);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(3));
    await within(dialog).findByRole("button", { name: "全員へ発行する" });

    expect(within(dialog).getByText(EITHER_MEANING)).toBeInTheDocument();
    expect(within(dialog).getByText("結果を確認できませんでした")).toBeInTheDocument();
    expect(screen.getByLabelText("有効期限")).toBeDisabled();

    await send(dialog);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(4));

    const first = [...sent(action, 0).entries()];

    expect([1, 2, 3].map((index) => [...sent(action, index).entries()])).toEqual([
      first,
      first,
      first,
    ]);
  });

  it("結果不明のあとの送り直しが 409 のあとに期限欄を拒まれても、欄を止めたままにし、終わらせた後は別のキーで送る", async () => {
    const action = sending(
      failedActionState({ formError: "接続できません", kind: ErrorKind.UNAVAILABLE }),
      failedActionState({ formError: "上限を超えています", kind: ErrorKind.CONFLICT }),
      failedActionState({
        formError: null,
        fieldErrors: { expiresAt: ["期限を直してください"] },
        kind: ErrorKind.VALIDATION,
      }),
    );
    renderView(action);
    await fill();
    const dialog = await confirm();
    await send(dialog);
    await within(dialog).findByText("接続できません");
    await send(dialog);
    await within(dialog).findByText(EITHER_MEANING);
    await send(dialog);

    expect(await within(dialog).findByText(UNCLEAR_MESSAGE)).toBeVisible();
    expect(screen.queryByText("期限を直してください")).not.toBeInTheDocument();
    expect(screen.getByLabelText("有効期限")).toBeDisabled();

    await userEvent.click(
      within(dialog).getByRole("button", { name: "確かめたので、新しく始める" }),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByLabelText("有効期限")).toBeEnabled();

    await send(await confirm());
    await waitFor(() => expect(action).toHaveBeenCalledTimes(4));

    expect(sent(action, 3).get(IDEMPOTENCY_KEY_FIELD)).not.toBe(
      sent(action, 2).get(IDEMPOTENCY_KEY_FIELD),
    );
  });

  it("期限欄の拒否では確認を閉じ、期限を入力し直せる", async () => {
    const action = sending(
      failedActionState({
        formError: null,
        fieldErrors: { expiresAt: ["期限を直してください"] },
        kind: ErrorKind.VALIDATION,
      }),
    );
    renderView(action);
    await fill();
    await send(await confirm());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByText("期限を直してください")).toBeInTheDocument();
    expect(screen.getByLabelText("有効期限")).toBeEnabled();
  });

  it.each([
    {
      field: "有効期限",
      change: async () => {
        fireEvent.change(screen.getByLabelText("有効期限"), {
          target: { value: "2031-01-31T23:00" },
        });
        expect(screen.getByLabelText("有効期限")).toHaveValue("2031-01-31T23:00");
      },
    },
    {
      field: "値引き",
      change: () => userEvent.click(screen.getByRole("radio", { name: "定率" })),
    },
    {
      field: "値引きの対象",
      change: () => userEvent.click(screen.getByRole("radio", { name: "特定のカテゴリ" })),
    },
  ])("返った文言は、$field を直すと下げる", async ({ change }) => {
    renderView(
      sending(
        failedActionState({
          formError: null,
          fieldErrors: { expiresAt: ["期限を直してください"] },
          kind: ErrorKind.VALIDATION,
        }),
      ),
    );
    await fill();
    await send(await confirm());
    await screen.findByText("期限を直してください");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await change();

    expect(screen.queryByText("期限を直してください")).not.toBeInTheDocument();
  });

  it("別の画面で一括発行が成立していれば、確認の中で止め、続けると送る", async () => {
    const action = sending(succeededActionState(result));
    const actions = recordedBulkIssue(action);
    const reserve = vi.fn(actions.reserve).mockResolvedValueOnce(stoppedReply("outdated"));
    const stopping = { ...actions, reserve };
    render(
      <BulkIssueRecord actions={stopping} opened={openedWith()} operation="bulk-issue">
        <BulkIssueView actions={stopping} categoryOptions={[]} />
      </BulkIssueRecord>,
    );
    await fill();
    const dialog = await confirm();
    await send(dialog);

    expect(await within(dialog).findByText("別の画面で一括発行が成立しています")).toBeVisible();
    expect(
      within(dialog).queryByRole("button", { name: "全員へ発行する" }),
    ).not.toBeInTheDocument();
    expect(action).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole("button", { name: "それでも発行する" }));

    expect(await screen.findByText("一括発行が完了しました")).toBeInTheDocument();
    expect(action).toHaveBeenCalledOnce();
  });

  it("別の画面で一括発行が成立していて止めた送信をやめると、確認を閉じて送らない", async () => {
    const action = sending();
    renderView(action, { stoppedBy: stoppedReply("outdated") });
    await fill();
    const dialog = await confirm();
    await send(dialog);
    await userEvent.click(await within(dialog).findByRole("button", { name: "やめる" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(action).not.toHaveBeenCalled();
  });

  it.each([
    ["Escape で", () => userEvent.keyboard("{Escape}")],
    [
      "戻る操作で",
      async () => {
        await waitFor(() =>
          expect(window.history.state).toMatchObject({ overlayHistory: { step: 1 } }),
        );
        window.history.back();
      },
    ],
    ["「やめる」で", () => userEvent.click(screen.getByRole("button", { name: "やめる" }))],
  ])(
    "別の画面で成立していて止めた送信を%s閉じ、条件を変えて送り直すと、変えた条件を送る",
    async (_, close) => {
      const action = sending(succeededActionState(result));
      const actions = recordedBulkIssue(action);
      const reserve = vi.fn(actions.reserve).mockResolvedValueOnce(stoppedReply("outdated"));
      const stopping = { ...actions, reserve };
      render(
        <BulkIssueRecord actions={stopping} opened={openedWith()} operation="bulk-issue">
          <BulkIssueView actions={stopping} categoryOptions={[]} />
        </BulkIssueRecord>,
      );
      await fill();
      await send(await confirm());
      await screen.findByRole("button", { name: "それでも発行する" });
      await close();
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

      const amount = screen.getByRole("textbox", { name: "値引き額（ドル）" });
      await userEvent.clear(amount);
      await userEvent.type(amount, "9.00");
      const dialog = await confirm();

      expect(
        within(dialog).queryByRole("button", { name: "それでも発行する" }),
      ).not.toBeInTheDocument();

      await send(dialog);

      expect(sent(action, 0).get("discountValue")).toBe("9.00");
    },
  );

  // ----- 送信中に画面を離れたとき -----
  it("送信中に画面を離れても、後から失敗が届くと、確認を開き直して失敗の知らせへ focus を移す", async () => {
    const waiting = held<BulkIssueState>(idleActionState());
    renderView(vi.fn<Answer>(() => waiting.promise));
    await fill();
    await send(await confirm());
    act(() => overlayHistoryStore.dismissAll());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await act(async () =>
      waiting.resolve(
        failedActionState({ formError: "接続できません", kind: ErrorKind.UNAVAILABLE }),
      ),
    );

    const dialog = await screen.findByRole("alertdialog");
    await waitFor(() => expect(failureIn(dialog)).toHaveFocus());
    expect(within(dialog).getByText("前の一括発行の結果を確認できていません。")).toBeVisible();
  });

  it("失敗と画面の移動が同時に反映されても、戻ると確認が開いていて、閉じた後にもまた開ける", async () => {
    const waiting = held<BulkIssueState>(idleActionState());
    const actions = recordedBulkIssue(vi.fn<Answer>(() => waiting.promise));
    render(
      <Screens>
        <BulkIssueRecord actions={actions} opened={openedWith()} operation="bulk-issue">
          <BulkIssueView actions={actions} categoryOptions={[]} />
        </BulkIssueRecord>
      </Screens>,
    );
    await fill();
    await send(await confirm());
    await move();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    await act(async () =>
      waiting.resolve(
        failedActionState({ formError: "接続できません", kind: ErrorKind.UNAVAILABLE }),
      ),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    await move();
    const dialog = await screen.findByRole("alertdialog");
    await waitFor(() => expect(failureIn(dialog)).toHaveFocus());
    expect(within(dialog).getByText("前の一括発行の結果を確認できていません。")).toBeVisible();

    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByText("前の一括発行の結果を確認できていません。")).toBeVisible();
    expect(await confirm()).toBeVisible();
  });

  it("失敗と検索条件だけの移動が同時に反映されても、次に開いた確認に失敗を出し、閉じたら下げる", async () => {
    const waiting = held<BulkIssueState>(idleActionState());
    const actions = recordedBulkIssue(vi.fn<Answer>(() => waiting.promise));
    render(
      <Screens away="/issue?from=menu">
        <BulkIssueRecord actions={actions} opened={openedWith()} operation="bulk-issue">
          <BulkIssueView actions={actions} categoryOptions={[]} />
        </BulkIssueRecord>
      </Screens>,
    );
    await fill();
    await send(await confirm());
    await move();

    await act(async () =>
      waiting.resolve(
        failedActionState({ formError: "人数が上限を超えました", kind: ErrorKind.CONFLICT }),
      ),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    const dialog = await confirm();
    expect(within(dialog).getByText("人数が上限を超えました")).toBeVisible();

    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    expect(within(await confirm()).queryByText("人数が上限を超えました")).not.toBeInTheDocument();
  });

  it("確認の中で読んだ失敗は、画面を離れて閉じたら、次に開いた確認に出さない", async () => {
    renderView(
      sending(failedActionState({ formError: "人数が上限を超えました", kind: ErrorKind.CONFLICT })),
    );
    await fill();
    const dialog = await confirm();
    await send(dialog);
    expect(await within(dialog).findByText("人数が上限を超えました")).toBeVisible();

    act(() => overlayHistoryStore.dismissAll());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    expect(within(await confirm()).queryByText("人数が上限を超えました")).not.toBeInTheDocument();
  });

  it("読んだ失敗の後に送り直し、次の失敗が移動と同時に届いたら、新しい失敗だけを次の確認に出す", async () => {
    const waiting = held<BulkIssueState>(idleActionState());
    const answer = sending(
      failedActionState({ formError: "人数が上限を超えました", kind: ErrorKind.CONFLICT }),
    ).mockImplementationOnce(() => waiting.promise);
    const actions = recordedBulkIssue(answer);
    render(
      <Screens away="/issue?from=menu">
        <BulkIssueRecord actions={actions} opened={openedWith()} operation="bulk-issue">
          <BulkIssueView actions={actions} categoryOptions={[]} />
        </BulkIssueRecord>
      </Screens>,
    );
    await fill();
    const dialog = await confirm();
    await send(dialog);
    expect(await within(dialog).findByText("人数が上限を超えました")).toBeVisible();

    await send(dialog);
    await waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
    await move();
    expect(dialog).toBeInTheDocument();
    await act(async () =>
      waiting.resolve(
        failedActionState({ formError: "期限を過ぎています", kind: ErrorKind.CONFLICT }),
      ),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    const reopened = await confirm();
    expect(within(reopened).getByText("期限を過ぎています")).toBeVisible();
    expect(within(reopened).queryByText("人数が上限を超えました")).not.toBeInTheDocument();
  });

  it("送信中に画面を離れた後に欄の失敗が届いても、確認を開き直さず、欄に示す", async () => {
    const waiting = held<BulkIssueState>(idleActionState());
    renderView(vi.fn<Answer>(() => waiting.promise));
    await fill();
    await send(await confirm());
    act(() => overlayHistoryStore.dismissAll());

    await act(async () =>
      waiting.resolve(
        failedActionState({
          formError: null,
          fieldErrors: { expiresAt: ["期限を直してください"] },
          kind: ErrorKind.VALIDATION,
        }),
      ),
    );

    expect(await screen.findByText("期限を直してください")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("送信中に画面を離れた後に成功が届いたら、確認を開き直さず、結果を示す", async () => {
    const waiting = held<BulkIssueState>(idleActionState());
    renderView(vi.fn<Answer>(() => waiting.promise));
    await fill();
    await send(await confirm());
    act(() => overlayHistoryStore.dismissAll());

    await act(async () => waiting.resolve(succeededActionState(result)));

    expect(await screen.findByText("一括発行が完了しました")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("送信中に画面を離れた後に送信が止まったら、確認を開き直して案内を中に出し、続けると送る", async () => {
    const stopping = held(stoppedReply("outdated"));
    const action = sending(succeededActionState(result));
    const recorded = recordedBulkIssue(action);
    const actions = {
      ...recorded,
      reserve: vi.fn(recorded.reserve).mockReturnValueOnce(stopping.promise),
    };
    render(
      <BulkIssueRecord actions={actions} opened={openedWith()} operation="bulk-issue">
        <BulkIssueView actions={actions} categoryOptions={[]} />
      </BulkIssueRecord>,
    );
    await fill();
    await send(await confirm());
    act(() => overlayHistoryStore.dismissAll());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await act(async () => stopping.resolve(stoppedReply("outdated")));

    const dialog = await screen.findByRole("alertdialog");
    const title = within(dialog).getByText("別の画面で一括発行が成立しています");
    expect(screen.getAllByText("別の画面で一括発行が成立しています")).toHaveLength(1);
    expect(within(dialog).getByText("5.00 ドル引き")).toBeVisible();
    expect(within(dialog).getByText("全商品")).toBeVisible();
    expect(within(dialog).getByText(readableWallClock("2030-12-31T23:00"))).toBeVisible();
    expect(screen.getAllByRole("button", { name: "それでも発行する", hidden: true })).toHaveLength(
      1,
    );
    await waitFor(() => expect(document.activeElement).toContainElement(title));
    expect(dialog).toContainElement(document.querySelector<HTMLElement>(":focus"));

    const terms = [...new FormData(dialog.querySelector("form") ?? undefined)];
    await userEvent.click(within(dialog).getByRole("button", { name: "それでも発行する" }));

    expect(await screen.findByText("一括発行が完了しました")).toBeInTheDocument();
    expect(action).toHaveBeenCalledOnce();
    expect([...sent(action, 0)]).toEqual(terms);
  });

  it("送信中に画面を離れた後に、続けるかを選ばせない理由で送信が止まったら、確認を開かずに案内を出す", async () => {
    const stopping = held(stoppedReply("collided"));
    const actions = {
      ...recordedBulkIssue(sending()),
      reserve: () => stopping.promise,
    };
    render(
      <BulkIssueRecord actions={actions} opened={openedWith()} operation="bulk-issue">
        <BulkIssueView actions={actions} categoryOptions={[]} />
      </BulkIssueRecord>,
    );
    await fill();
    await send(await confirm());
    act(() => overlayHistoryStore.dismissAll());

    await act(async () => stopping.resolve(stoppedReply("collided")));

    expect(
      await screen.findByText("ほかの画面と同時に送ろうとしたため、送っていません。"),
    ).toBeVisible();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it.each(["/away?", "/issue?from=menu"])(
    "送信が止まったことと %s への移動が同時に反映されても、確認の外からは続けさせず、確認を開いて案内を出す",
    async (away) => {
      const stopping = held(stoppedReply("outdated"));
      const actions = {
        ...recordedBulkIssue(sending()),
        reserve: () => stopping.promise,
      };
      render(
        <Screens away={away}>
          <BulkIssueRecord actions={actions} opened={openedWith()} operation="bulk-issue">
            <BulkIssueView actions={actions} categoryOptions={[]} />
          </BulkIssueRecord>
        </Screens>,
      );
      await fill();
      await send(await confirm());
      await move();
      await act(async () => stopping.resolve(stoppedReply("outdated")));
      if (away === "/away?") {
        await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
        await move();
      }

      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).getByRole("button", { name: "それでも発行する" })).toBeVisible();
      expect(screen.getAllByText("別の画面で一括発行が成立しています")).toHaveLength(1);

      await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(screen.queryByText("別の画面で一括発行が成立しています")).not.toBeInTheDocument();
    },
  );

  it("確認の中で読んだ、止めた送信の案内は、画面を離れて閉じたら下げる", async () => {
    renderView(sending(), { stoppedBy: stoppedReply("outdated") });
    await fill();
    const dialog = await confirm();
    await send(dialog);
    expect(await within(dialog).findByText("別の画面で一括発行が成立しています")).toBeVisible();

    act(() => overlayHistoryStore.dismissAll());

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByText("別の画面で一括発行が成立しています")).not.toBeInTheDocument();
  });

  it("別の画面で成立していて止めた送信は、確認の外側を押しても閉じない", async () => {
    renderView(sending(), { stoppedBy: stoppedReply("outdated") });
    await fill();
    const dialog = await confirm();
    await send(dialog);
    await within(dialog).findByRole("button", { name: "それでも発行する" });
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);

    expect(dialog).toBeVisible();
  });

  it("確認の中で前の一括発行を終わらせたら、確認を閉じ、欄の止めを解く", async () => {
    renderView(
      sending(failedActionState({ formError: "接続できません", kind: ErrorKind.UNAVAILABLE })),
    );
    await fill();
    const dialog = await confirm();
    await send(dialog);
    await within(dialog).findByText("接続できません");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "確かめたので、新しく始める" }),
    );

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByLabelText("有効期限")).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each(["reserve", "send"])(
    "前の一括発行を確かめる %s の返事を待つあいだは送る操作を押せなくし、送信も始めない",
    async (phase) => {
      const waiting = held<void>(undefined);
      const actions = recordedBulkIssue(sending());
      const reserve = vi.fn<typeof actions.reserve>(async (...args) => {
        if (phase === "reserve") await waiting.promise;

        return actions.reserve(...args);
      });
      const sendAgain = vi.fn<typeof actions.send>(async (...args) => {
        if (phase === "send") await waiting.promise;

        return actions.send(...args);
      });
      const waited = { ...actions, reserve, send: sendAgain };
      render(
        <BulkIssueRecord
          actions={waited}
          opened={openedWith(sentView({ disclosed: PREVIOUS_TERMS }))}
          operation="bulk-issue"
        >
          <BulkIssueView actions={waited} categoryOptions={[]} />
        </BulkIssueRecord>,
      );
      await fill();
      const dialog = await confirm();
      await userEvent.click(
        within(dialog).getByRole("button", { name: "前の一括発行の結果を確かめる" }),
      );
      await waitFor(() => expect(phase === "send" ? sendAgain : reserve).toHaveBeenCalledOnce());
      const submit = within(dialog).getByRole("button", { name: "全員へ発行する" });

      expect(submit).toBeDisabled();

      await act(async () => fireEvent.submit(submit.closest("form") ?? submit));

      expect(reserve).toHaveBeenCalledOnce();
      expect(within(dialog).getByRole("button", { name: "やめる" })).toBeEnabled();
    },
  );

  it("別の画面で成立していて前の一括発行の送り直しが止まると、確認の中で、前の条件を見せたまま続けられる", async () => {
    const disclosed = PREVIOUS_TERMS;
    renderView(sending(), {
      opened: openedWith(sentView({ disclosed })),
      confirmStoppedBy: stoppedReply("outdated", sentView({ disclosed, marks: ["ref-another"] })),
    });
    await fill();
    const dialog = await confirm();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "前の一括発行の結果を確かめる" }),
    );

    expect(await within(dialog).findByText("別の画面で一括発行が成立しています")).toBeVisible();
    expect(within(dialog).getByText("カテゴリ：食品")).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "それでも発行する" })).toBeVisible();
    expect(
      within(dialog).queryByRole("button", { name: "全員へ発行する" }),
    ).not.toBeInTheDocument();
  });

  it("前の一括発行が片付いていないあいだに確認を開くと、案内を確認の中へ移す", async () => {
    renderView(sending(), { opened: openedWith(sentView({ disclosed: PREVIOUS_TERMS })) });
    const title = "前の一括発行の結果を確認できていません。";

    expect(screen.getByText(title)).toBeVisible();

    await fill();
    const dialog = await confirm();

    expect(screen.getAllByText(title)).toHaveLength(1);
    expect(within(dialog).getByText(title)).toBeVisible();
  });
});
