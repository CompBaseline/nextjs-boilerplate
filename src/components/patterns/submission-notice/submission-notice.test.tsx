// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, useCallback } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { knownCompletions } from "@/components/known-completions";
import {
  completedView,
  openedWith,
  PREVIOUS_REF,
  recordedActions,
  SeenObserver,
  sentView,
  stoppedReply,
  UNRECORDED_VIEW,
} from "@/components/recorded-submission.fixture";
import {
  SubmissionRecordProvider,
  useRecordedSubmission,
} from "@/components/use-recorded-submission";
import { type ActionState, idleActionState, succeededActionState } from "@/model/action-state";
import type { RecordedActions, StoppedReply } from "@/model/submission-record";

import type { SubmissionWords } from "./notice-content";
import { SubmissionNotice, type SubmissionNoticeProps } from "./submission-notice";

type State = ActionState<string>;

const WORDS: SubmissionWords = {
  noun: "送金",
  whereToCheck: "履歴で確かめてください。",
  history: { href: "/history", label: "履歴を見る" },
  contentTooLong: "内容が長すぎます。",
  outdated: {
    title: "別の画面で成立しています",
    body: "送っていません。",
    proceed: "それでも送る",
  },
};

const reportShown = vi.fn<() => Promise<void>>();
const answer = vi.fn<(formData: FormData) => Promise<State>>();

function Form({ actions }: { actions: RecordedActions<State> }) {
  const { dispatch, idempotencyKey } = useRecordedSubmission({
    actions,
    initial: idleActionState(),
    conflict: "state-conflict",
  });
  const submit = useCallback((formData: FormData) => dispatch(formData), [dispatch]);

  return (
    <form action={submit}>
      <input aria-label="金額" name="amount" />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      <button type="submit">送る</button>
    </form>
  );
}

function open({
  actions = recordedActions(answer),
  view = UNRECORDED_VIEW,
  notices = [{}],
  readTerms,
}: {
  actions?: RecordedActions<State>;
  view?: Parameters<typeof openedWith>[0];
  notices?: readonly Omit<SubmissionNoticeProps, "words">[];
  readTerms?: ComponentProps<typeof SubmissionRecordProvider>["readTerms"];
} = {}) {
  return render(
    <SubmissionRecordProvider
      actions={actions}
      opened={openedWith(view)}
      operation="transfer"
      ports={{ reportShown, isStillSignedIn: () => Promise.resolve(true) }}
      readTerms={readTerms}
    >
      {notices.map((props) => (
        <SubmissionNotice key={String(props.inDialog)} words={WORDS} {...props} />
      ))}
      <Form actions={actions} />
    </SubmissionRecordProvider>,
  );
}

const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  knownCompletions.clear();
  reportShown.mockReset().mockResolvedValue();
  answer.mockReset().mockResolvedValue(succeededActionState("成立"));
  vi.stubGlobal("IntersectionObserver", SeenObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SubmissionNotice", () => {
  // ----- 正常系 -----
  it("伝えることが無ければ、何も出さない", () => {
    open();

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("前の操作の成立を伝えたら、見せたことを 1 回だけ知らせる", async () => {
    open({ view: completedView() });

    expect(screen.getByText("前の送金は成立しています。")).toBeVisible();
    await waitFor(() =>
      expect(reportShown).toHaveBeenCalledExactlyOnceWith({
        operation: "transfer",
        ref: PREVIOUS_REF,
      }),
    );
  });

  it("結果を確かめて成立したら、案内を成立へ替える", async () => {
    open({ view: sentView() });
    await press("前の送金の結果を確かめる");

    expect(await screen.findByText("前の送金は成立しています。")).toBeVisible();
    expect(answer).toHaveBeenCalledOnce();
  });

  it("結果を確かめるあいだは、終わらせる操作を押せなくする", async () => {
    const reply = Promise.withResolvers<State>();
    answer.mockReturnValue(reply.promise);
    open({ view: sentView() });
    await press("前の送金の結果を確かめる");

    expect(screen.getByRole("button", { name: "確かめたので、新しく始める" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "前の送金の結果を確かめる" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await act(async () => reply.resolve(succeededActionState("成立")));
  });

  it("前の操作で送った内容を、項目と値の組で出す", async () => {
    const { container } = open({
      view: sentView({ disclosed: { content: [["amount", "10"]], labels: [] } }),
      readTerms: ({ content }) => content.map(([, detail]) => ({ term: "送った額", detail })),
    });
    const notice = screen.getByRole("alert");

    expect(within(notice).getByText("前の送金の条件")).toBeVisible();
    expect(within(notice).getByRole("term")).toHaveTextContent("送った額");
    expect(within(notice).getByRole("definition")).toHaveTextContent("10");
    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  it("終わらせたら、案内を消す", async () => {
    open({ view: sentView() });
    await press("確かめたので、新しく始める");

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(answer).not.toHaveBeenCalled();
  });

  it("確かめる先を、画面へのリンクで出す", () => {
    open({ view: sentView({ expired: true }) });

    expect(screen.getByRole("link", { name: "履歴を見る" })).toHaveAttribute("href", "/history");
  });

  it("確認の中に置いた案内があるあいだは、画面の側の案内を出さない", () => {
    open({ view: sentView(), notices: [{ inDialog: false }, { inDialog: true }] });

    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("a11y 違反を持たない", async () => {
    const { container } = open({ view: sentView() });

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  // ----- 異常系 -----
  const stopping = (stoppedBy: StoppedReply) => ({
    actions: recordedActions(answer, { stoppedBy }),
  });

  it("送信を止めたら、案内へ focus を移す", async () => {
    open(stopping(stoppedReply("collided")));
    await press("送る");

    const notice = await screen.findByRole("alert");
    expect(document.activeElement).toContainElement(notice);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("ほかの入力へ移っている利用者からは、focus を奪わない", async () => {
    open(stopping(stoppedReply("collided")));
    await userEvent.type(screen.getByRole("textbox", { name: "金額" }), "10{Enter}");
    await screen.findByRole("alert");

    expect(screen.getByRole("textbox", { name: "金額" })).toHaveFocus();
  });

  it("別の画面で成立していて止めた送信は、続けると送る", async () => {
    const stopped = stoppedReply("outdated");
    const base = recordedActions(answer);
    const reserve = vi
      .fn<RecordedActions<State>["reserve"]>(base.reserve)
      .mockResolvedValueOnce(stopped);
    open({ actions: { ...base, reserve } });
    await press("送る");
    await userEvent.click(await screen.findByRole("button", { name: "それでも送る" }));

    await waitFor(() => expect(answer).toHaveBeenCalledOnce());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("やめたら、案内を消して、呼び出し側へ伝える", async () => {
    const onDismiss = vi.fn();
    open({ ...stopping(stoppedReply("outdated")), notices: [{ onDismiss }] });
    await press("送る");
    const notice = await screen.findByRole("alert");
    await userEvent.click(within(notice).getByRole("button", { name: "やめる" }));

    expect(onDismiss).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(answer).not.toHaveBeenCalled();
  });

  it("呼び出し側が受け取らなくても、やめられる", async () => {
    open(stopping(stoppedReply("outdated")));
    await press("送る");
    await userEvent.click(await screen.findByRole("button", { name: "やめる" }));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("読み込み直しへ導く案内は、押すと画面を読み込み直す", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, pathname: window.location.pathname, reload });
    open(stopping(stoppedReply("record-missing")));
    await press("送る");
    await userEvent.click(await screen.findByRole("button", { name: "読み込み直す" }));

    expect(reload).toHaveBeenCalledOnce();
  });
});
