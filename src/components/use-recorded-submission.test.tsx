// @vitest-environment jsdom

import { act, render, renderHook, screen } from "@testing-library/react";
import { Component, type ComponentProps, type ReactNode, startTransition } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ErrorKind } from "@/errors/error-kind";
import {
  type ActionState,
  failedActionState,
  idleActionState,
  succeededActionState,
  withoutFailureKind,
} from "@/model/action-state";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import type {
  OpenedRecord,
  RecordedActions,
  SendReply,
  StoppedReply,
  SubmissionStop,
} from "@/model/submission-record";

import { sendingSubmissions, shownCompletions } from "./known-completions";
import { PersonalContent, PersonalWatch } from "./personal-content";
import {
  completedView,
  OWN_REF,
  openedWith,
  PARALLEL_VIEW,
  PERSON,
  PREVIOUS_REF,
  SETTLED,
  sentView,
  stoppedReply,
  UNRECORDED_VIEW,
} from "./recorded-submission.fixture";
import {
  SubmissionRecordProvider,
  useRecordedSubmission,
  useSubmissionRecord,
} from "./use-recorded-submission";

type State = ActionState<string, "amount">;

const INITIAL: State = idleActionState();
const DONE: State = succeededActionState("成立");
const LOST: State = failedActionState({ formError: "不明", kind: ErrorKind.UNAVAILABLE });
const REFUSED: State = failedActionState({ formError: "拒否", kind: ErrorKind.VALIDATION });

const LAPSED: State = failedActionState({
  formError: "権限がありません",
  kind: ErrorKind.PERMISSION_DENIED,
});

const reserve = vi.fn<RecordedActions<State>["reserve"]>();
const send = vi.fn<RecordedActions<State>["send"]>();
const end = vi.fn<RecordedActions<State>["end"]>();
const reportShown = vi.fn<() => Promise<void>>();

const actions: RecordedActions<State> = { reserve, send, end };
const ports = { reportShown };

const refused = vi.fn();
const NO_VIEWS = { views: new Map(), reasons: new Set<never>() };
const watcher = {
  arrive: () => undefined,
  leave: () => undefined,
  reveal: () => true,
  isShown: () => true,
  isConfirmed: () => true,
  hear: () => ({
    ask: () => undefined,
    refuse: refused,
    look: () => undefined,
    stop: () => undefined,
  }),
};

/** 人と関わりのない理由で止めた返事。 */
const STOPS_APART_FROM_VIEWER: Readonly<
  Record<Exclude<SubmissionStop, "person-changed" | "person-unidentified">, StoppedReply>
> = {
  "already-completed": stoppedReply("already-completed"),
  "already-ended": stoppedReply("already-ended"),
  unsettled: stoppedReply("unsettled"),
  outdated: stoppedReply("outdated"),
  collided: stoppedReply("collided"),
  "collided-with-completed": stoppedReply("collided-with-completed"),
  expired: stoppedReply("expired"),
  "content-changed": stoppedReply("content-changed"),
  "content-too-long": stoppedReply("content-too-long"),
  "no-room": stoppedReply("no-room"),
  "record-missing": stoppedReply("record-missing"),
};

/** 見張られている区画。 */
function Watched({ children }: { readonly children: ReactNode }) {
  return (
    <PersonalWatch views={NO_VIEWS} watcher={watcher}>
      <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
        {children}
      </PersonalContent>
    </PersonalWatch>
  );
}

class Boundary extends Component<{ children: ReactNode }, { readonly failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

function KeyedForm() {
  const { dispatch, idempotencyKey } = useRecordedSubmission({
    actions,
    initial: INITIAL,
    conflict: "in-progress",
  });

  return (
    <form action={dispatch}>
      <input name={IDEMPOTENCY_KEY_FIELD} type="hidden" value={idempotencyKey} />
      <button type="submit">送る</button>
    </form>
  );
}

/** 操作を行い、返事が画面に届くまで待つ。 */
async function settled(run: () => void) {
  await act(async () => run());
  await act(() => new Promise((resolve) => setTimeout(resolve)));
}

type ReadTerms = ComponentProps<typeof SubmissionRecordProvider>["readTerms"];

function open(initial: OpenedRecord | null = openedWith(), target?: string, readTerms?: ReadTerms) {
  let opened = initial;
  const { result, rerender, unmount } = renderHook(
    () => ({
      record: useSubmissionRecord(),
      form: useRecordedSubmission({ actions, initial: INITIAL, conflict: "in-progress" }),
    }),
    {
      wrapper: ({ children }) => (
        <Watched>
          <Boundary>
            <SubmissionRecordProvider
              actions={actions}
              opened={opened}
              operation="transfer"
              ports={ports}
              readTerms={readTerms}
              target={target}
            >
              {children}
            </SubmissionRecordProvider>
          </Boundary>
        </Watched>
      ),
    },
  );

  return {
    result,
    unmount,
    reopen: (next: OpenedRecord | null) => {
      opened = next;
      rerender();
    },
    submit: async (formData = new FormData()) => {
      await settled(() => startTransition(() => result.current.form.dispatch(formData)));

      return formData;
    },
  };
}

const reserveOwn = () =>
  reserve.mockImplementation((_screen, source) =>
    Promise.resolve({
      status: "reserved",
      ref: source instanceof FormData ? OWN_REF : source.ref,
      attempt: "attempt",
    }),
  );
const complete = () =>
  send.mockImplementation(({ ref }) =>
    Promise.resolve({ status: "completed", state: DONE, ref, proof: "proof" }),
  );
const leaveOpen = () =>
  send.mockImplementation(({ ref }) =>
    Promise.resolve({ status: "failed", state: LOST, view: sentView({ ref }) }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  sendingSubmissions.clear();
  shownCompletions.clear();
  reserveOwn();
  complete();
  reportShown.mockResolvedValue();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SubmissionRecordProvider", () => {
  // ----- 正常系 -----
  it("開いたときの記録と、この画面が扱う相手を配る", () => {
    const view = sentView();
    const { result } = open(openedWith(view), "user-1");

    expect(result.current.record).toMatchObject({
      view,
      target: "user-1",
      halted: null,
      failure: null,
      isPending: false,
      isPersonChanged: false,
      isInDialog: false,
      releasedRefs: null,
    });
  });

  it("相手を渡さなければ、相手は無い", () => {
    expect(open().result.current.record.target).toBeNull();
  });

  it("取り直した記録が同じ人のものなら、新しい状態を配る", () => {
    const { reopen, result } = open();
    reopen(openedWith(completedView()));

    expect(result.current.record.view).toEqual(completedView());
  });

  it("取り直した記録で人を言い切れなければ、前の状態を保つ", () => {
    const { reopen, result } = open(openedWith(sentView()));
    reopen(null);

    expect(result.current.record).toMatchObject({ view: sentView(), isPersonChanged: false });
  });

  it("前の操作を確かめて成立したら、成立を配り、片付いた操作を伝える", async () => {
    const { result } = open(openedWith(sentView()));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));

    const context = { person: PERSON, known: [] };
    expect(reserve).toHaveBeenCalledExactlyOnceWith(context, { ref: PREVIOUS_REF });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      { ...context, ref: PREVIOUS_REF, attempt: "attempt" },
      null,
    );
    expect(result.current.record).toMatchObject({
      view: { state: "completed", ref: PREVIOUS_REF, receipt: null },
      releasedRefs: [PREVIOUS_REF],
      halted: null,
      failure: null,
    });
  });

  it("確かめる返事を待つあいだは、待っていることを配る", async () => {
    const answer = Promise.withResolvers<StoppedReply>();
    reserve.mockReturnValue(answer.promise);
    const { result } = open(openedWith(sentView()));
    act(() => result.current.record.confirm(PREVIOUS_REF));

    expect(result.current.record.isPending).toBe(true);

    await settled(() => answer.resolve(stoppedReply("collided")));
  });

  it.each([
    ["返ったら", () => Promise.resolve(stoppedReply("collided"))],
    ["失敗しても", () => Promise.reject(new Error("届きません"))],
  ])("確かめる送信の間は、送っている最中の操作に入れ、%s外す", async (_, answer) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const release = Promise.withResolvers<void>();
    send.mockImplementation(() => release.promise.then(answer));
    const { result } = open(openedWith(sentView()));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));
    expect([...sendingSubmissions]).toEqual([PREVIOUS_REF]);

    await settled(() => release.resolve());

    expect(sendingSubmissions.size).toBe(0);
  });

  it("前の操作を終わらせたら、終わらせた後の状態を配り、片付いた操作を伝える", async () => {
    end.mockResolvedValue({ status: "ended", view: UNRECORDED_VIEW });
    const { result } = open(openedWith(sentView()));
    await settled(() => result.current.record.end([PREVIOUS_REF]));

    expect(end).toHaveBeenCalledExactlyOnceWith(PERSON, [PREVIOUS_REF]);
    expect(result.current.record).toMatchObject({
      view: UNRECORDED_VIEW,
      releasedRefs: [PREVIOUS_REF],
    });
  });

  it("成立を見せたと記録したら、知らせて、次に送るときの前提に含める", async () => {
    const { result, submit } = open(openedWith(completedView()));
    act(() => result.current.record.acknowledge("ref-shown"));
    await submit();

    expect(reportShown).toHaveBeenCalledExactlyOnceWith({
      operation: "transfer",
      ref: "ref-shown",
    });
    expect(reserve.mock.lastCall?.[0]).toEqual({
      person: PERSON,
      known: [PREVIOUS_REF, "ref-shown"],
    });
  });

  it("確認の中に案内を出しているあいだだけ、そのことを配る", () => {
    const { result } = open();
    let leave: () => void = () => undefined;
    act(() => {
      leave = result.current.record.moveToDialog();
    });

    expect(result.current.record.isInDialog).toBe(true);

    act(() => leave());

    expect(result.current.record.isInDialog).toBe(false);
  });

  // ----- 異常系 -----
  it("取り直した記録が別の人のものなら、状態を見せずに、人が変わったことを配る", () => {
    const { reopen, result } = open(openedWith(sentView()));
    reopen({ person: "person-b", view: completedView() });

    expect(result.current.record).toMatchObject({ view: null, isPersonChanged: true });
  });

  it("確かめる記録を止められたら、送らずに、止めた理由と状態を配る", async () => {
    reserve.mockResolvedValue(stoppedReply("already-completed", completedView()));
    const { result } = open(openedWith(sentView()));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));

    expect(send).not.toHaveBeenCalled();
    expect(result.current.record).toMatchObject({
      halted: { stop: "already-completed", formData: null },
      view: completedView(),
      releasedRefs: null,
    });
  });

  it("確かめる送信を止められたら、状態の無い返事では前の状態を保つ", async () => {
    send.mockResolvedValue(stoppedReply("person-changed", null));
    const { result } = open(openedWith(sentView()));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));

    expect(result.current.record).toMatchObject({
      halted: { stop: "person-changed", formData: null },
      view: sentView(),
    });
  });

  it.each<[string, State, string | null]>([
    ["全体の文言", REFUSED, "拒否"],
    [
      "欄の文言の最初のもの",
      failedActionState({ fieldErrors: { amount: ["金額が誤りです", "次"] } }),
      "金額が誤りです",
    ],
    ["文言の無い欄だけなら無し", failedActionState({ fieldErrors: { amount: undefined } }), null],
    ["文言の無い失敗なら無し", failedActionState({ formError: null }), null],
    ["失敗でない返事なら無し", INITIAL, null],
  ])("確かめる記録を断られたら、%sを失敗として配る", async (_, state, failure) => {
    reserve.mockResolvedValue({ status: "rejected", state });
    const { result } = open(openedWith(sentView()));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));

    expect(result.current.record).toMatchObject({ failure, view: sentView() });
    expect(send).not.toHaveBeenCalled();
  });

  it("確かめる送信が失敗したら、文言と、失敗した後の状態を配る", async () => {
    send.mockResolvedValue({
      status: "failed",
      state: REFUSED,
      settled: SETTLED,
      view: UNRECORDED_VIEW,
    });
    const { result } = open(openedWith(sentView()));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));

    expect(result.current.record).toMatchObject({
      failure: "拒否",
      view: UNRECORDED_VIEW,
      releasedRefs: null,
    });
  });

  it("確かめ始めたことが描かれる前に続けて押しても、1 回だけ確かめる", async () => {
    const { result } = open(openedWith(sentView()));
    await settled(() => {
      result.current.record.confirm(PREVIOUS_REF);
      result.current.record.confirm(PREVIOUS_REF);
    });

    expect(reserve).toHaveBeenCalledOnce();
  });

  it("終わらせる操作を止められた後でも、もう一度確かめられる", async () => {
    end.mockResolvedValueOnce(stoppedReply("record-missing"));
    const { result } = open(openedWith(sentView()));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));
    await settled(() => result.current.record.end([PREVIOUS_REF]));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));

    expect(reserve).toHaveBeenCalledTimes(2);
  });

  it("止められた確かめを続けたことが描かれる前に続けて押しても、1 回だけ確かめ直す", async () => {
    reserve.mockResolvedValueOnce(stoppedReply("outdated", sentView()));
    const { result } = open(openedWith(sentView()));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));
    await settled(() => {
      result.current.record.proceed();
      result.current.record.proceed();
    });

    expect(reserve).toHaveBeenCalledTimes(2);
  });

  it("確かめる送信が 409 で拒まれたら、成立していないとは言わない", async () => {
    const state: State = failedActionState({
      formError: "成立していません",
      kind: ErrorKind.CONFLICT,
    });
    send.mockResolvedValue({ status: "failed", state, view: sentView() });
    const { result } = open(openedWith(sentView()));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));

    expect(result.current.record).toMatchObject({
      failure: "まだ結果を確かめられませんでした。しばらくしてから、もう一度確かめてください。",
      view: sentView(),
    });
  });

  it("確かめる操作を古い画面として止められた後に続けると、別の画面の成立を前提に含めて確かめる", async () => {
    const view = sentView({ marks: ["ref-elsewhere"] });
    reserve.mockResolvedValueOnce(stoppedReply("outdated", view));
    const { result } = open(openedWith(sentView()));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));
    await settled(() => result.current.record.proceed());

    expect(reserve).toHaveBeenLastCalledWith(
      { person: PERSON, known: ["ref-elsewhere"] },
      { ref: PREVIOUS_REF },
    );
    expect(result.current.record).toMatchObject({
      halted: null,
      view: { state: "completed", ref: PREVIOUS_REF },
    });
  });

  it("続けるときの前提に、送る前から知っていた成立も含める", async () => {
    const answer = Promise.withResolvers<StoppedReply>();
    send.mockReturnValueOnce(answer.promise);
    const { result } = open(openedWith(sentView()));
    act(() => result.current.record.acknowledge("ref-shown"));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));
    act(() => result.current.record.acknowledge("ref-later"));
    await settled(() =>
      answer.resolve(stoppedReply("outdated", sentView({ marks: ["ref-elsewhere"] }))),
    );
    await settled(() => result.current.record.proceed());

    expect(reserve).toHaveBeenCalledTimes(2);
    expect(reserve.mock.lastCall?.[0].known).toEqual(["ref-shown", "ref-elsewhere"]);
    expect(send.mock.lastCall?.[0].known).toEqual(["ref-shown", "ref-elsewhere"]);
  });

  it("続けるときに了承するのは、止めた返事が示した成立までで、後から増えた成立でもう一度止まる", async () => {
    reserve.mockResolvedValueOnce(stoppedReply("outdated", sentView({ marks: ["ref-first"] })));
    const { reopen, result } = open(openedWith(sentView()));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));
    reopen(openedWith(sentView({ marks: ["ref-first", "ref-second"] })));
    reserve.mockResolvedValueOnce(stoppedReply("outdated", sentView({ marks: ["ref-second"] })));
    await settled(() => result.current.record.proceed());

    expect(reserve.mock.lastCall?.[0].known).toEqual(["ref-first"]);
    expect(send).not.toHaveBeenCalled();
    expect(result.current.record).toMatchObject({
      halted: { stop: "outdated" },
      proceeding: "resend",
    });

    await settled(() => result.current.record.proceed());

    expect(reserve.mock.lastCall?.[0].known).toEqual(["ref-first", "ref-second"]);
    expect(send.mock.lastCall?.[0].known).toEqual(["ref-first", "ref-second"]);
  });

  it.each([
    ["終わっていれば", UNRECORDED_VIEW],
    ["ほかの操作に替わっていれば", sentView({ ref: "ref-another" })],
    ["送り直せる時間を過ぎていれば", sentView({ expired: true })],
  ])("止めた送り直しは、その間に記録が%s、続けられない", async (_, next) => {
    reserve.mockResolvedValueOnce(stoppedReply("outdated", sentView()));
    const { reopen, result } = open(openedWith(sentView()));
    await settled(() => result.current.record.confirm(PREVIOUS_REF));

    expect(result.current.record.proceeding).toBe("resend");

    reopen(openedWith(next));
    await settled(() => result.current.record.proceed());

    expect(result.current.record.proceeding).toBeNull();
    expect(reserve).toHaveBeenCalledOnce();
  });

  it("記録した内容を見せる操作では、内容を行にして配り、読めるあいだは止めた送り直しを続けられる", async () => {
    const disclosed = { content: [["amount", "10"]], labels: [["to", "青木"]] } as const;
    const rows = [{ term: "金額", detail: "10" }];
    const readTerms = vi.fn(() => rows);
    reserve.mockResolvedValueOnce(stoppedReply("outdated", sentView({ disclosed })));
    const { result } = open(openedWith(sentView({ disclosed })), undefined, readTerms);

    expect(readTerms).toHaveBeenCalledWith(disclosed);
    expect(result.current.record.terms).toEqual(rows);

    await settled(() => result.current.record.confirm(PREVIOUS_REF));

    expect(result.current.record).toMatchObject({ terms: rows, proceeding: "resend" });
  });

  it.each([
    ["渡されていなければ", undefined],
    ["読めなければ", { content: [], labels: [] }],
  ])(
    "記録した内容を見せる操作で、内容を%s、読めないと配り、止めた送り直しを続けさせない",
    async (_, disclosed) => {
      reserve.mockResolvedValueOnce(stoppedReply("outdated", sentView({ disclosed })));
      const { result } = open(openedWith(sentView({ disclosed })), undefined, () => null);

      expect(result.current.record.terms).toBe("unreadable");

      await settled(() => result.current.record.confirm(PREVIOUS_REF));

      expect(result.current.record.proceeding).toBeNull();
    },
  );

  it("内容を見せない操作か、結果の分からない操作が無ければ、内容を配らない", () => {
    expect(open(openedWith(sentView())).result.current.record.terms).toBeNull();
    expect(
      open(openedWith(completedView()), undefined, () => []).result.current.record.terms,
    ).toBeNull();
  });

  it("終わらせる操作を古い画面として止められても、続けさせない", async () => {
    end.mockResolvedValue(stoppedReply("outdated", sentView()));
    const { result } = open(openedWith(sentView()));
    await settled(() => result.current.record.end([PREVIOUS_REF]));

    expect(result.current.record).toMatchObject({ halted: { stop: "outdated" }, proceeding: null });
  });

  it("終わらせる操作を止められたら、止めた理由を配り、続けても何も送らない", async () => {
    end.mockResolvedValue(stoppedReply("record-missing", null));
    const { result } = open(openedWith(sentView()));
    await settled(() => result.current.record.end([PREVIOUS_REF]));
    await settled(() => result.current.record.proceed());

    expect(reserve).not.toHaveBeenCalled();
    expect(result.current.record).toMatchObject({
      halted: { stop: "record-missing", formData: null },
      view: sentView(),
      releasedRefs: null,
    });
  });
});

describe("useSubmissionRecord", () => {
  // ----- 異常系 -----
  it("記録を持つ木の外で呼ばれたら投げる", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(() => renderHook(() => useSubmissionRecord())).toThrow(/SubmissionRecordProvider の外/);
  });
});

describe("useRecordedSubmission", () => {
  // ----- 正常系 -----
  it("記録してから送り、成立した結果と、見せたことを知らせる口を返す", async () => {
    const { result, submit } = open();
    const { idempotencyKey } = result.current.form;
    const formData = await submit();

    const context = { person: PERSON, known: [] };
    expect(reserve).toHaveBeenCalledExactlyOnceWith(context, formData);
    expect(send).toHaveBeenCalledExactlyOnceWith(
      { ...context, ref: OWN_REF, attempt: "attempt" },
      formData,
    );
    expect(result.current.form).toMatchObject({
      state: DONE,
      isPending: false,
      completion: { path: window.location.pathname },
    });
    expect(result.current.form.idempotencyKey).not.toBe(idempotencyKey);

    result.current.form.completion?.onShown();

    expect(reportShown).toHaveBeenCalledExactlyOnceWith({
      operation: "transfer",
      ref: OWN_REF,
      proof: "proof",
    });
  });

  it("送っているあいだは、前の操作の案内を引っ込める", async () => {
    const answer = Promise.withResolvers<StoppedReply>();
    reserve.mockReturnValue(answer.promise);
    const { result, submit } = open(openedWith(sentView()));
    await submit();

    expect(result.current.form.isPending).toBe(true);
    expect(result.current.record.view).toBeNull();

    await settled(() => answer.resolve(stoppedReply("collided")));
  });

  it("記録した後、送信の返事を待つあいだも、送信中のままにする", async () => {
    const { promise, resolve } = Promise.withResolvers<Awaited<ReturnType<typeof send>>>();
    send.mockReturnValue(promise);
    const { result, submit } = open(openedWith(sentView()));
    await submit();

    expect(send).toHaveBeenCalledOnce();
    expect(result.current.form.isPending).toBe(true);
    expect(result.current.record.view).toBeNull();

    await settled(() =>
      resolve({ status: "completed", state: DONE, ref: OWN_REF, proof: "proof" }),
    );

    expect(result.current.form.isPending).toBe(false);
  });

  it("自分の画面で成立した操作は、取り直した記録にあっても案内しない", async () => {
    const { reopen, result, submit } = open();
    await submit();
    reopen(openedWith({ state: "completed", ref: OWN_REF, receipt: null, marks: [] }));

    expect(result.current.record.view).toBeNull();
  });

  it("成立したら送っている最中の操作から外し、見せたと記録するまでは、見せた成立に加えない", async () => {
    const { result, submit } = open();
    await submit();

    expect(sendingSubmissions.size).toBe(0);
    expect(shownCompletions.size).toBe(0);

    act(() => result.current.form.completion?.onShown());

    expect([...shownCompletions]).toEqual([OWN_REF]);
  });

  it("送っている最中の操作を、別の画面で成立したものと取り違えない", async () => {
    const answer = Promise.withResolvers<StoppedReply>();
    send.mockReturnValue(answer.promise);
    await open().submit();

    expect([...sendingSubmissions]).toEqual([OWN_REF]);

    await settled(() => answer.resolve(stoppedReply("collided")));
  });

  it("別の画面の成立を知ったうえで続けると、その成立を前提に含めて、止めた送信を送る", async () => {
    const outdated = { ...UNRECORDED_VIEW, marks: ["ref-elsewhere"] };
    reserve.mockResolvedValueOnce(stoppedReply("outdated", outdated));
    const { result, submit } = open();
    const formData = await submit();

    expect(result.current.record).toMatchObject({
      halted: { stop: "outdated", formData, ref: null },
      proceeding: "new",
    });

    await settled(() => result.current.record.proceed());

    expect(reserve).toHaveBeenLastCalledWith(
      { person: PERSON, known: ["ref-elsewhere"] },
      formData,
    );
    expect(result.current.record.halted).toBeNull();
    expect(result.current.form.state).toEqual(DONE);
  });

  it("止めた後に別の画面でさらに成立していたら、続けてももう一度止まり、増えた成立を示す", async () => {
    const marked = (...marks: readonly string[]) => ({ ...UNRECORDED_VIEW, marks });
    reserve.mockResolvedValueOnce(stoppedReply("outdated", marked("ref-first")));
    const { reopen, result, submit } = open();
    const formData = await submit();
    reopen(openedWith(marked("ref-first", "ref-second")));
    reserve.mockResolvedValueOnce(stoppedReply("outdated", marked("ref-first", "ref-second")));
    await settled(() => result.current.record.proceed());

    expect(reserve).toHaveBeenLastCalledWith({ person: PERSON, known: ["ref-first"] }, formData);
    expect(send).not.toHaveBeenCalled();
    expect(result.current.record.proceeding).toBe("new");
  });

  it.each<{
    label: string;
    opened: readonly string[];
    reply: SendReply<State>;
    known: readonly string[];
  }>([
    {
      label: "続けるときに認めるのは、画面が見せた成立と、止めた返事が示した成立だけ",
      opened: [],
      reply: { status: "failed", state: LOST, view: null },
      known: ["ref-shown", "ref-elsewhere"],
    },
    {
      label: "続けるときに、止めたときに送っている最中だった操作は、成立していても認めない",
      opened: [],
      reply: { status: "completed", state: DONE, ref: "ref-sending", proof: "proof" },
      known: ["ref-shown", "ref-elsewhere"],
    },
    {
      label: "続けるときも、画面を開いたときから知っていた成立は認める",
      opened: ["ref-sending"],
      reply: { status: "failed", state: LOST, view: null },
      known: ["ref-shown", "ref-elsewhere", "ref-sending"],
    },
  ])("$label", async ({ opened, reply, known }) => {
    const answer = Promise.withResolvers<SendReply<State>>();
    reserve.mockResolvedValueOnce({ status: "reserved", ref: "ref-sending", attempt: "attempt" });
    send.mockReturnValueOnce(answer.promise);
    await open().submit();
    const outdated = { ...UNRECORDED_VIEW, marks: ["ref-elsewhere"] };
    reserve.mockResolvedValueOnce(stoppedReply("outdated", outdated));
    const { result, submit } = open(openedWith({ ...UNRECORDED_VIEW, marks: opened }));
    act(() => result.current.record.acknowledge("ref-shown"));
    await submit();

    expect(reserve.mock.lastCall?.[0].known).toContain("ref-sending");

    await settled(() => answer.resolve(reply));
    await settled(() => result.current.record.proceed());

    expect(reserve).toHaveBeenCalledTimes(3);
    expect(new Set(reserve.mock.lastCall?.[0].known)).toEqual(new Set(known));
    expect(new Set(send.mock.lastCall?.[0].known)).toEqual(new Set(known));
  });

  it("続けるときに認める成立は、止めた送信の前提と、止めた返事が示した成立より増えない", async () => {
    const outdated = { ...UNRECORDED_VIEW, marks: ["ref-elsewhere"] };
    reserve.mockResolvedValueOnce(stoppedReply("outdated", outdated));
    const { result, submit } = open();
    act(() => result.current.record.acknowledge("ref-shown"));
    await submit();
    reserve.mockResolvedValueOnce({ status: "reserved", ref: "ref-later", attempt: "attempt" });
    const later = open();
    await later.submit();
    act(() => later.result.current.form.completion?.onShown());

    expect([...shownCompletions]).toContain("ref-later");

    await settled(() => result.current.record.proceed());

    expect(reserve).toHaveBeenCalledTimes(3);
    expect(reserve.mock.lastCall?.[0].known).toEqual(["ref-shown", "ref-elsewhere"]);
    expect(send.mock.lastCall?.[0].known).toEqual(["ref-shown", "ref-elsewhere"]);
  });

  it("続けた送信を、記録した後に止められたら、送るときにも同じ成立だけを了承したことにする", async () => {
    const view = { ...UNRECORDED_VIEW, marks: ["ref-first"] };
    reserve.mockResolvedValueOnce(stoppedReply("outdated", view));
    send.mockResolvedValueOnce(stoppedReply("outdated", { ...view, marks: ["ref-second"] }));
    const { result, submit } = open();
    await submit();
    await settled(() => result.current.record.proceed());

    expect(send.mock.lastCall?.[0].known).toEqual(["ref-first"]);

    await settled(() => result.current.record.proceed());

    expect(reserve.mock.lastCall?.[0].known).toEqual(["ref-first", "ref-second"]);
  });

  it("結果の分からない自分の送信を押し直すと、送り直しとして記録を求める", async () => {
    leaveOpen();
    const { submit } = open();
    await submit();

    expect(reserve.mock.lastCall?.[0]).toEqual({ person: PERSON, known: [] });

    await submit();

    expect(reserve.mock.lastCall?.[0]).toEqual({ person: PERSON, known: [], isResend: true });
  });

  it("結果が決まった後に押すと、新しい送信として記録を求める", async () => {
    send.mockResolvedValue({ status: "failed", state: REFUSED, settled: SETTLED, view: null });
    const { submit } = open();
    await submit();
    await submit();

    expect(reserve).toHaveBeenCalledTimes(2);
    expect(reserve.mock.lastCall?.[0]).toEqual({ person: PERSON, known: [] });
  });

  it("記録が残らない失敗なら、画面の分類では結果が定まらなくても、次を新しいキーで新しく送る", async () => {
    send.mockResolvedValue({
      status: "failed",
      state: LOST,
      settled: SETTLED,
      view: UNRECORDED_VIEW,
    });
    const { result, submit } = open();
    const { idempotencyKey } = result.current.form;
    await submit();

    expect(result.current.form).toMatchObject({ state: LOST, outcomeOpen: false });
    expect(result.current.form.idempotencyKey).not.toBe(idempotencyKey);

    await submit();

    expect(reserve.mock.lastCall?.[0]).toEqual({ person: PERSON, known: [] });
  });

  it.each([
    { label: "記録を片付けた失敗の後は、新しいキー", settled: SETTLED, keys: 2 },
    { label: "片付けた印の無い失敗の後は、同じキー", settled: undefined, keys: 1 },
  ])("$labelを form に載せて押し直す", async ({ settled: mark, keys }) => {
    send.mockResolvedValue({ status: "failed", state: LOST, settled: mark, view: null });
    render(
      <SubmissionRecordProvider
        actions={actions}
        opened={openedWith()}
        operation="transfer"
        ports={ports}
      >
        <KeyedForm />
      </SubmissionRecordProvider>,
    );
    const button = screen.getByRole("button", { name: "送る" });
    await settled(() => button.click());
    await settled(() => button.click());

    const sent = send.mock.calls.map(([, formData]) => formData?.get(IDEMPOTENCY_KEY_FIELD));
    expect(sent).toHaveLength(2);
    expect(new Set(sent).size).toBe(keys);
  });

  it("結果の分からない送信の送り直しが、片付けた印の無い拒否で終わったら、キーを保ち、次も送り直しにする", async () => {
    leaveOpen();
    const { result, submit } = open();
    await submit();
    const { idempotencyKey } = result.current.form;
    send.mockResolvedValue({
      status: "failed",
      state: failedActionState({ formError: "権限", kind: ErrorKind.PERMISSION_DENIED }),
      view: null,
    });
    await submit();

    expect(result.current.form).toMatchObject({ idempotencyKey, outcomeOpen: true });

    await submit();

    expect(reserve.mock.lastCall?.[0]).toEqual({ person: PERSON, known: [], isResend: true });
  });

  it("止めた送信を続けたことが描かれる前に押しても、続けた送信だけを送る", async () => {
    reserve.mockResolvedValueOnce(stoppedReply("outdated"));
    const { result, submit } = open();
    const formData = await submit();
    await settled(() => {
      result.current.record.proceed();
      startTransition(() => result.current.form.dispatch(new FormData()));
    });

    expect(reserve).toHaveBeenCalledTimes(2);
    expect(reserve.mock.lastCall?.[1]).toBe(formData);
  });

  it("送信中になったことが描かれる前に続けて送っても、1 回目だけを送る", async () => {
    leaveOpen();
    const { result } = open();
    const first = new FormData();
    await settled(() =>
      startTransition(() => {
        result.current.form.dispatch(first);
        result.current.form.dispatch(new FormData());
      }),
    );

    expect(reserve).toHaveBeenCalledOnce();
    expect(reserve.mock.lastCall?.[1]).toBe(first);
  });

  it("送り直しを、記録が無いことで止められたら、送らずにその理由を示す", async () => {
    leaveOpen();
    const { result, submit } = open();
    await submit();
    reserve.mockResolvedValueOnce(stoppedReply("record-missing", UNRECORDED_VIEW));
    await submit();

    expect(result.current.record).toMatchObject({
      halted: { stop: "record-missing" },
      proceeding: null,
    });
    expect(send).toHaveBeenCalledOnce();
  });

  it("自分の送信の送り直しを止められたら、続けると送り直しになる", async () => {
    leaveOpen();
    const { result, submit } = open();
    await submit();
    reserve.mockResolvedValueOnce(stoppedReply("outdated", sentView({ ref: OWN_REF })));
    const formData = await submit();

    expect(result.current.record.proceeding).toBe("resend");

    await settled(() => result.current.record.proceed());

    expect(reserve).toHaveBeenLastCalledWith(
      { person: PERSON, known: [], isResend: true },
      formData,
    );
  });

  it("止めた返事に 2 つの操作が並んでいれば、続けられない", async () => {
    reserve.mockResolvedValueOnce(stoppedReply("outdated", PARALLEL_VIEW));
    const { result, submit } = open();
    await submit();

    expect(result.current.record.proceeding).toBeNull();
  });

  it("古い画面として止めた送信を取り下げると、続けられなくする", async () => {
    reserve.mockResolvedValueOnce(stoppedReply("outdated"));
    const { result, submit } = open();
    await submit();
    act(() => result.current.record.withdraw());
    await settled(() => result.current.record.proceed());

    expect(result.current.record.halted).toBeNull();
    expect(reserve).toHaveBeenCalledOnce();
  });

  it("続けられない理由で止めた送信は、取り下げても理由を残す", async () => {
    reserve.mockResolvedValueOnce(stoppedReply("collided"));
    const { result, submit } = open();
    await submit();
    act(() => result.current.record.withdraw());

    expect(result.current.record.halted?.stop).toBe("collided");
  });

  it("成立の知らせが届かず、次の送信が自分の成立で止まったら、その成立を案内する", async () => {
    const { result, submit } = open();
    await submit();
    const view = { ...completedView(), ref: OWN_REF };
    reserve.mockResolvedValueOnce(stoppedReply("unsettled", view));
    await submit();

    expect(result.current.record).toMatchObject({ halted: { stop: "unsettled" }, view });
  });

  it("止めた送信をやめると、止めた理由を消して、送らない", async () => {
    reserve.mockResolvedValueOnce(stoppedReply("outdated"));
    const { result, submit } = open();
    await submit();
    act(() => result.current.record.dismiss());
    await settled(() => result.current.record.proceed());

    expect(result.current.record.halted).toBeNull();
    expect(reserve).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "確かめて成立したら",
      (record: ReturnType<typeof useSubmissionRecord>) => {
        complete();
        record.confirm(OWN_REF);
      },
    ],
    [
      "終わらせたら",
      (record: ReturnType<typeof useSubmissionRecord>) => {
        end.mockResolvedValue({ status: "ended", view: UNRECORDED_VIEW });
        record.end([OWN_REF]);
      },
    ],
  ])(
    "結果の分からなかった自分の送信を%s、結果を消して、次を新しいキーで送る",
    async (_, release) => {
      leaveOpen();
      const { result, submit } = open();
      await submit();
      const { idempotencyKey } = result.current.form;

      expect(result.current.form).toMatchObject({ state: LOST, outcomeOpen: true });

      await settled(() => release(result.current.record));

      expect(result.current.form).toMatchObject({ state: INITIAL, outcomeOpen: false });
      expect(result.current.form.idempotencyKey).not.toBe(idempotencyKey);
    },
  );

  it("ほかの操作が片付いても、自分の送信の結果とキーを保つ", async () => {
    leaveOpen();
    end.mockResolvedValue({ status: "ended", view: UNRECORDED_VIEW });
    const { result, submit } = open();
    await submit();
    const { idempotencyKey } = result.current.form;
    await settled(() => result.current.record.end([PREVIOUS_REF]));

    expect(result.current.form).toMatchObject({ state: LOST, idempotencyKey });
  });

  // ----- 異常系 -----
  it("結果が分からなければ、同じキーを保ち、結果の分からない操作として配る", async () => {
    leaveOpen();
    const { result, submit } = open();
    const { idempotencyKey } = result.current.form;
    await submit();

    expect(result.current.form).toMatchObject({ state: LOST, completion: null, idempotencyKey });
    expect(result.current.record.view).toEqual(sentView({ ref: OWN_REF }));
    expect(sendingSubmissions.size).toBe(0);
  });

  it("状態の変わらない失敗では、前の状態を保つ", async () => {
    send.mockResolvedValue({ status: "failed", state: REFUSED, settled: SETTLED, view: null });
    const { result, submit } = open(openedWith(sentView()));
    await submit();

    expect(result.current.form.state).toEqual(REFUSED);
    expect(result.current.record.view).toEqual(sentView());
  });

  it("記録する前に断られたら、送らずに、その理由を結果にし、前に止めた理由を消す", async () => {
    reserve.mockResolvedValueOnce(stoppedReply("collided"));
    const { result, submit } = open();
    await submit();
    reserve.mockResolvedValueOnce({ status: "rejected", state: REFUSED });
    await submit();

    expect(send).not.toHaveBeenCalled();
    expect(result.current.form.state).toEqual(REFUSED);
    expect(result.current.record.halted).toBeNull();
  });

  it("止められた送信は結果にせず、止めた理由と状態を配る", async () => {
    reserve.mockResolvedValueOnce({ status: "rejected", state: REFUSED });
    reserve.mockResolvedValueOnce(stoppedReply("unsettled", sentView()));
    const { result, submit } = open();
    await submit();
    const { idempotencyKey } = result.current.form;
    const formData = await submit();

    expect(result.current.form).toMatchObject({ state: INITIAL, completion: null, idempotencyKey });
    expect(result.current.record).toMatchObject({
      halted: { stop: "unsettled", formData },
      view: sentView(),
    });
  });

  it.each(["person-changed", "person-unidentified"] as const)(
    "%s で止められたら、記録の前でも後でも、いまの人を 1 度ずつ訊く",
    async (stop) => {
      reserve.mockResolvedValueOnce(stoppedReply(stop, null));
      send.mockResolvedValueOnce(stoppedReply(stop, null));
      const { submit } = open();

      await submit();
      expect(refused).toHaveBeenCalledOnce();

      await submit();
      expect(refused).toHaveBeenCalledTimes(2);
    },
  );

  it("確かめる操作と終わらせる操作を、人が違うとして止められたら、いまの人を 1 度ずつ訊く", async () => {
    reserve.mockResolvedValueOnce(stoppedReply("person-changed", null));
    end.mockResolvedValueOnce(stoppedReply("person-changed", null));
    const { result } = open(openedWith(sentView()));

    await settled(() => result.current.record.confirm(PREVIOUS_REF));
    expect(refused).toHaveBeenCalledOnce();

    await settled(() => result.current.record.end([PREVIOUS_REF]));
    expect(refused).toHaveBeenCalledTimes(2);
  });

  it("終わらせる操作を、ログインの理由の印を付けて止められたら、いまの人を 1 度だけ訊く", async () => {
    end.mockResolvedValueOnce({ ...stoppedReply("record-missing", null), viewerRefused: true });
    const { result } = open(openedWith(sentView()));

    await settled(() => result.current.record.end([PREVIOUS_REF]));

    expect(refused).toHaveBeenCalledOnce();
    expect(result.current.record.halted?.stop).toBe("record-missing");
  });

  it.each([
    {
      by: "新しい送信",
      title: "ログインの理由なら、いまの人を 1 度ずつ訊く",
      state: LAPSED,
      times: 1,
    },
    {
      by: "新しい送信",
      title: "外してあっても、ログインの理由の印があれば、いまの人を 1 度ずつ訊く",
      state: withoutFailureKind(LAPSED),
      times: 1,
    },
    { by: "新しい送信", title: "ほかの理由なら、訊かない", state: REFUSED, times: 0 },
    {
      by: "確かめる送信",
      title: "ログインの理由なら、いまの人を 1 度ずつ訊く",
      state: LAPSED,
      times: 1,
    },
    { by: "確かめる送信", title: "ほかの理由なら、訊かない", state: REFUSED, times: 0 },
  ])("$byが断られた分類が、$title", async ({ by, state, times }) => {
    reserve.mockResolvedValueOnce({ status: "rejected", state });
    send.mockResolvedValueOnce({ status: "failed", state, view: null });
    const { result, submit } = open(openedWith(sentView()));
    const refuse = () =>
      by === "新しい送信" ? submit() : settled(() => result.current.record.confirm(PREVIOUS_REF));

    await refuse();
    expect(refused).toHaveBeenCalledTimes(times);

    await refuse();
    expect(send).toHaveBeenCalledOnce();
    expect(refused).toHaveBeenCalledTimes(times * 2);
  });

  it.each(Object.values(STOPS_APART_FROM_VIEWER))(
    "人と関わりのない理由（$stop）で止められたら、訊かない",
    async (reply) => {
      reserve.mockResolvedValueOnce(reply);
      const { submit } = open();

      await submit();

      expect(refused).not.toHaveBeenCalled();
    },
  );

  it("記録した後に止められたら、送っている最中の操作から外す", async () => {
    send.mockResolvedValue(stoppedReply("collided"));
    const { result, submit } = open();
    await submit();

    expect(result.current.record.halted?.stop).toBe("collided");
    expect(sendingSubmissions.size).toBe(0);
  });

  it.each(["already-completed", "already-ended"] as const)(
    "いまのキーの操作が %s で止められたら、次を新しいキーで送る",
    async (stop) => {
      reserve.mockResolvedValueOnce(stoppedReply(stop));
      const { result, submit } = open();
      const { idempotencyKey } = result.current.form;
      await submit();

      expect(result.current.form.idempotencyKey).not.toBe(idempotencyKey);
    },
  );

  it("送信そのものが失敗したら、境界へ投げ、送っている最中の操作から外す", async () => {
    const onError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const lost = new Error("届きません");
    send.mockRejectedValue(lost);
    const { submit } = open();
    await submit();

    expect(onError).toHaveBeenCalledWith(
      expect.anything(),
      lost,
      expect.anything(),
      expect.anything(),
    );
    expect(sendingSubmissions.size).toBe(0);
  });

  it("送る form が無くなった後に続けても、何も送らない", async () => {
    reserve.mockResolvedValueOnce(stoppedReply("outdated"));
    const { result, submit, unmount } = open();
    await submit();
    const { proceed } = result.current.record;
    unmount();
    await settled(proceed);

    expect(reserve).toHaveBeenCalledOnce();
  });
});
