// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, useCallback } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { shownCompletions } from "@/components/known-completions";
import { hideableArea } from "@/components/personal-layer.fixture";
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

const HEADING_ID = "transfer-heading";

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
  wrapper,
}: {
  actions?: RecordedActions<State>;
  view?: Parameters<typeof openedWith>[0];
  notices?: readonly Omit<SubmissionNoticeProps, "words">[];
  readTerms?: ComponentProps<typeof SubmissionRecordProvider>["readTerms"];
  wrapper?: ReturnType<typeof hideableArea>["wrapper"];
} = {}) {
  return render(
    <SubmissionRecordProvider
      actions={actions}
      opened={openedWith(view)}
      operation="transfer"
      ports={{ reportShown }}
      readTerms={readTerms}
    >
      <h1 id={HEADING_ID} tabIndex={-1}>
        送金
      </h1>
      {notices.map((props) => (
        <SubmissionNotice key={String(props.inDialog)} words={WORDS} {...props} />
      ))}
      <Form actions={actions} />
    </SubmissionRecordProvider>,
    { wrapper },
  );
}

const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  shownCompletions.clear();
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

  it("結果を確かめるあいだは、終わらせる操作を押しても、終わらせない", async () => {
    const reply = Promise.withResolvers<State>();
    answer.mockReturnValue(reply.promise);
    const base = recordedActions(answer);
    const end = vi.fn(base.end);
    open({ actions: { ...base, end }, view: sentView() });
    await press("前の送金の結果を確かめる");
    await press("確かめたので、新しく始める");

    expect(end).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "確かめたので、新しく始める" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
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

  // ----- 押した操作が消えたとき -----
  const withHeading = [{ headingId: HEADING_ID }];
  const heading = () => screen.getByRole("heading", { level: 1 });

  it("終わらせて案内が消えたら、画面の見出しへ focus を移す", async () => {
    open({ view: sentView(), notices: withHeading });
    await press("確かめたので、新しく始める");

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(heading()).toHaveFocus();
  });

  it("裏に残った画面に同じ id の見出しがあれば、focus を受けられる見出しへ移す", async () => {
    render(
      <h1 hidden id={HEADING_ID}>
        裏の画面
      </h1>,
    );
    open({ view: sentView(), notices: withHeading });
    await press("確かめたので、新しく始める");

    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it.each(["それでも送る", "やめる"])(
    "「%s」で案内が消えたら、画面の見出しへ focus を移す",
    async (name) => {
      const base = recordedActions(answer);
      const reserve = vi
        .fn<RecordedActions<State>["reserve"]>(base.reserve)
        .mockResolvedValueOnce(stoppedReply("outdated"));
      open({ actions: { ...base, reserve }, notices: withHeading });
      await press("送る");
      await userEvent.click(await screen.findByRole("button", { name }));

      await waitFor(() => expect(heading()).toHaveFocus());
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("確かめて成立し、案内が残ったら、案内へ focus を移す", async () => {
    open({ view: sentView(), notices: withHeading });
    await press("前の送金の結果を確かめる");
    await screen.findByText("前の送金は成立しています。");

    expect(document.activeElement).toContainElement(screen.getByRole("alert"));
    expect(document.body).not.toHaveFocus();
  });

  it("操作が消えたときにほかの入力へ移っていれば、focus を奪わない", async () => {
    const reply = Promise.withResolvers<State>();
    answer.mockReturnValue(reply.promise);
    open({ view: sentView(), notices: withHeading });
    await press("前の送金の結果を確かめる");
    act(() => screen.getByRole("textbox", { name: "金額" }).focus());
    await act(async () => reply.resolve(succeededActionState("成立")));
    await screen.findByText("前の送金は成立しています。");

    expect(screen.getByRole("textbox", { name: "金額" })).toHaveFocus();
  });

  it("見出しを渡されていなければ、案内が消えても focus を移さない", async () => {
    open({ view: sentView() });
    await press("確かめたので、新しく始める");
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());

    expect(document.body).toHaveFocus();
  });

  it("確認の中に置いた案内では、操作が消えても、画面の見出しへ focus を移さない", async () => {
    open({ view: sentView(), notices: [{ headingId: HEADING_ID, inDialog: true }] });
    await press("確かめたので、新しく始める");
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());

    expect(heading()).not.toHaveFocus();
  });

  // ----- 人ごとの中身を隠している間 -----
  /** 中身を隠し、返事の前にすることを済ませてから、止まった返事を届ける。 */
  async function stopWhileHidden(beforeReply = () => {}) {
    const { hide, show, wrapper } = hideableArea();
    const reply = Promise.withResolvers<StoppedReply>();
    open({
      actions: { ...recordedActions(answer), reserve: () => reply.promise },
      wrapper,
    });
    await press("送る");
    act(hide);
    act(beforeReply);
    await act(async () => reply.resolve(stoppedReply("collided")));
    await screen.findByRole("alert");

    return { show };
  }

  it("隠れている間に送信を止めたら、見えた後に、案内へ focus を移す", async () => {
    const { show } = await stopWhileHidden();
    expect(document.body).toHaveFocus();

    act(show);

    expect(document.activeElement).toContainElement(screen.getByRole("alert"));
    expect(document.body).not.toHaveFocus();
  });

  it("隠れている間に送信を止め、見えたときに focus がほかにあれば、奪わない", async () => {
    render(<button type="button">検索</button>);
    const { show } = await stopWhileHidden();
    act(() => screen.getByRole("button", { name: "検索" }).focus());

    act(show);

    expect(screen.getByRole("button", { name: "検索" })).toHaveFocus();
  });

  it("隠れている間にほかのボタンへ移ってから送信を止めても、見えたときに奪わない", async () => {
    render(<button type="button">検索</button>);
    const search = screen.getByRole("button", { name: "検索" });
    const { show } = await stopWhileHidden(() => search.focus());

    act(show);

    expect(search).toHaveFocus();
  });

  it("隠れている間に案内が消えたら、見えた後に、画面の見出しへ focus を移す", async () => {
    const { hide, show, wrapper } = hideableArea();
    const base = recordedActions(answer);
    const reply = Promise.withResolvers<void>();
    const end: RecordedActions<State>["end"] = (...sent) =>
      reply.promise.then(() => base.end(...sent));
    open({ actions: { ...base, end }, notices: withHeading, view: sentView(), wrapper });
    await press("確かめたので、新しく始める");
    act(hide);
    await act(async () => reply.resolve());
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(document.body).toHaveFocus();

    act(show);

    expect(heading()).toHaveFocus();
  });
});
