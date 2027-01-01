// @vitest-environment jsdom

import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { type ReactNode, startTransition } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { createHeldValue, type HeldContent } from "@/model/held-submission/held-value";
import type { PersonalView, PersonalViews } from "@/model/viewer";

import type { HeldDeliver, HeldOpening, HeldPorts } from "./held-desk";
import { heldLedger } from "./held-ledger";
import { PersonalContent, PersonalWatch } from "./personal-content";
import {
  HeldPortsProvider,
  type HeldSubmissionOptions,
  useHeldRemoval,
  useHeldSubmission,
} from "./use-held-submission";

vi.mock("@/model/held-submission/operations", () => ({
  heldOperationRule: () => ({ sender: "member", hasTarget: false }),
}));

const CONTENT: HeldContent = [["body", "いま送る文"]];
const EARLIER: HeldContent = [["body", "前に送った文"]];
const EARLIER_KEY = "00000000-0000-4000-8000-000000000001";
const OPENED: HeldOpening = { kind: "opened", key: EARLIER_KEY, content: EARLIER };
const SUCCESS = succeededActionState<void>(undefined);

/** form の action と同じく、transition の中で送り、終わるまで待つ。 */
const press = (send: () => Promise<void>) =>
  act(
    () =>
      new Promise<void>((resolve) => {
        startTransition(async () => {
          await send();
          resolve();
        });
      }),
  );

/** どの区画にも同じ見え方を配る。 */
const EVERY_REGION = (isShown: boolean): PersonalViews => {
  const view: PersonalView = { kind: isShown ? "shown" : "hidden" };

  return { views: Object.assign(new Map(), { get: () => view }), reasons: new Set() };
};

/** 確かめられない間だけ、確かめ直すボタンを出す画面。 */
function Recheckable(props: HeldSubmissionOptions<void, string>) {
  const { formProps, isUnverifiable, recheck } = useHeldSubmission(props);

  return (
    <>
      {isUnverifiable ? (
        <button onClick={recheck} type="button">
          もう一度確かめる
        </button>
      ) : null}
      <form {...formProps} aria-label="送信">
        <input aria-label="本文" />
      </form>
      <input aria-label="検索" />
    </>
  );
}

let units = 0;

/** 1 つのタブと、そこで開く画面。タブが成立や順番を覚えるので、単位を毎回新しくする。 */
function openTab() {
  units += 1;
  const person = String(units).padStart(22, "p");
  const heldKey = `held-submission:${person}:plain`;
  const items = new Map<string, string>();
  const tab = { pair: "a", target: "one", isShown: true };
  const refuse = vi.fn();
  const watcher = {
    arrive: () => undefined,
    leave: () => undefined,
    isShown: () => tab.isShown,
    reveal: () => tab.isShown,
    isConfirmed: () => tab.isShown,
    hear: () => ({ ask: () => undefined, refuse, look: () => undefined, stop: () => undefined }),
  };
  const sweptListeners = new Set<(key: string) => void>();
  const open = vi.fn<HeldPorts["open"]>(() => Promise.resolve({ kind: "withheld" }));
  const seal = vi.fn<HeldPorts["seal"]>(({ key }) =>
    Promise.resolve({ key: heldKey, value: createHeldValue(0, `${person}/${key}`) }),
  );
  const readItem = vi.fn<HeldPorts["readItem"]>((key) => ({
    kind: "read",
    value: items.get(key) ?? null,
  }));
  const removeItem = vi.fn<HeldPorts["removeItem"]>((key, expected) => {
    if (items.get(key) === expected) items.delete(key);

    return true;
  });
  const ports: HeldPorts = {
    readPair: () => tab.pair,
    readItem,
    writeItem: (key, value) => {
      items.set(key, value);

      return true;
    },
    removeItem,
    seal,
    open,
  };
  const outside = {
    ports,
    subscribeSwept: (listener: (key: string) => void) => {
      sweptListeners.add(listener);

      return () => void sweptListeners.delete(listener);
    },
  };
  const deliver = vi.fn<HeldDeliver<void, string>>(() => Promise.resolve(SUCCESS));
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <HeldPortsProvider {...outside} pair={tab.pair}>
      {children}
    </HeldPortsProvider>
  );
  /** 人ごとの中身の区画に入れる。 */
  const region = ({ children }: { readonly children: ReactNode }) => (
    <PersonalWatch views={EVERY_REGION(tab.isShown)} watcher={watcher}>
      <PersonalContent attempt={null} pair="a" viewer="viewer" viewedAs="person">
        {wrapper({ children })}
      </PersonalContent>
    </PersonalWatch>
  );

  return {
    tab,
    items,
    refuse,
    heldKey,
    open,
    seal,
    readItem,
    removeItem,
    deliver,
    outside,
    wrapper,
    sweptListeners,
    putEarlier: () => items.set(heldKey, JSON.stringify(createHeldValue(0, `${person}/earlier`))),
    show: ({ around = wrapper, keepsCompleted = false } = {}) =>
      renderHook(
        () =>
          useHeldSubmission<void>({
            operation: "plain",
            target: tab.target,
            seat: { person, heldKey },
            conflict: "in-progress",
            keepsCompleted,
            deliver,
          }),
        { wrapper: around },
      ),
    region,
    /** 確かめられなかった画面を区画に入れて開き、「もう一度確かめる」に focus を置く。 */
    showUnverifiable: async () => {
      items.set(heldKey, JSON.stringify(createHeldValue(0, `${person}/earlier`)));
      const held = {
        operation: "plain",
        target: tab.target,
        seat: { person, heldKey },
        conflict: "in-progress",
        deliver,
      } as const;
      const { rerender } = render(<Recheckable {...held} />, { wrapper: region });
      const button = await screen.findByRole("button", { name: "もう一度確かめる" });
      button.focus();

      return {
        button,
        form: screen.getByRole("form", { name: "送信" }),
        /** 区画の見え方と、ログインの印の組を変える。 */
        turn: (change: Partial<typeof tab>) =>
          act(async () => {
            Object.assign(tab, change);
            rerender(<Recheckable {...held} />);
          }),
      };
    },
  };
}

/** 押した後に起きること。 */
type PressOptions = {
  readonly removes?: boolean;
  readonly afterwards?: () => void;
};

/** 前の送信が戻った画面。 */
async function showRestored() {
  const unit = openTab();
  unit.putEarlier();
  unit.open.mockResolvedValue(OPENED);
  const view = unit.show();
  await waitFor(() => expect(view.result.current.fill).toEqual({ content: EARLIER }));

  return { ...unit, ...view };
}

/** 押すと消えるボタンと、focus を受ける form を置いた画面。 */
async function showPressable(operation: "recheck" | "revise") {
  const unit = openTab();
  unit.putEarlier();
  unit.open.mockResolvedValue(operation === "revise" ? OPENED : { kind: "withheld" });
  const { result } = unit.show();
  await waitFor(() =>
    expect(
      operation === "revise" ? result.current.outcomeOpen : result.current.isUnverifiable,
    ).toBe(true),
  );

  const button = document.body.appendChild(document.createElement("button"));
  const form = document.body.appendChild(document.createElement("form"));
  onTestFinished(() => {
    button.remove();
    form.remove();
  });
  form.tabIndex = result.current.formProps.tabIndex;
  result.current.formProps.ref.current = form;
  button.focus();

  return {
    button,
    form,
    press: ({ removes = true, afterwards = () => undefined }: PressOptions = {}) =>
      act(async () => {
        result.current[operation]({ currentTarget: button });
        if (removes) button.remove();
        afterwards();
      }),
  };
}

describe("HeldPortsProvider", () => {
  // ----- 正常系 -----
  it("渡した口で、配下の画面が控えを開ける", async () => {
    const { heldKey, open } = await showRestored();

    expect(open).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ operation: "plain", target: "one", heldKey }),
      expect.any(AbortSignal),
    );
  });
});

describe("useHeldSubmission", () => {
  // ----- 控えが無いとき -----
  it("控えが無ければ、すぐに送れる状態で始まる", () => {
    const { result } = openTab().show();

    expect(result.current).toMatchObject({
      state: { status: "idle" },
      isPending: false,
      outcomeOpen: false,
      isChecking: false,
      isUnverifiable: false,
      fill: null,
      earlierCompletions: 0,
    });
    expect(result.current.formProps.autoComplete).toBeUndefined();
  });

  it("送った内容に封をして、キーと封だけを渡し、成立したら欄を空にする", async () => {
    const { deliver, items, seal, show } = openTab();
    const { result } = show();

    await press(() => result.current.send(CONTENT));

    expect(deliver).toHaveBeenCalledExactlyOnceWith({
      key: expect.any(String),
      seal: expect.any(String),
    });
    expect(seal.mock.calls[0]?.[0].content).toEqual(CONTENT);
    expect(result.current.state).toEqual(SUCCESS);
    expect(result.current.fill).toEqual({ content: null });
    expect(items.size).toBe(0);
  });

  it("答えを待つあいだは、送信中として伝え、ブラウザーに欄を覚えさせない", async () => {
    const { deliver, show } = openTab();
    const answer = Promise.withResolvers<typeof SUCCESS>();
    onTestFinished(() => answer.resolve(SUCCESS));
    deliver.mockReturnValue(answer.promise);
    const { result } = show();

    act(() => startTransition(() => result.current.send(CONTENT)));
    await waitFor(() => expect(deliver).toHaveBeenCalledOnce());

    expect(result.current.isPending).toBe(true);
    expect(result.current.outcomeOpen).toBe(false);
    expect(result.current.formProps.autoComplete).toBe("off");

    await act(async () => answer.resolve(SUCCESS));

    expect(result.current.isPending).toBe(false);
  });

  it("押した直後の、封を待つあいだから送信中として伝え、封ができなければ元へ戻す", async () => {
    const { deliver, seal, show } = openTab();
    const answer = Promise.withResolvers<never>();
    answer.promise.catch(() => undefined);
    onTestFinished(() => answer.reject(new TypeError("failed to fetch")));
    seal.mockReturnValue(answer.promise);
    const { result } = show();

    act(() => startTransition(() => result.current.send(CONTENT)));

    expect(result.current.isPending).toBe(true);
    expect(result.current.ignoresSend()).toBe(true);

    await act(async () => answer.reject(new TypeError("failed to fetch")));

    expect(result.current.isPending).toBe(false);
    expect(result.current.ignoresSend()).toBe(false);
    expect(deliver).not.toHaveBeenCalled();
  });

  it("送信が断られたら、送信中をやめる", async () => {
    const { deliver, show } = openTab();
    const refused = failedActionState<void>({
      formError: "断りました",
      kind: ErrorKind.VALIDATION,
    });
    deliver.mockResolvedValue(refused);
    const { result } = show();

    await press(() => result.current.send(CONTENT));

    expect(result.current).toMatchObject({ isPending: false, outcomeOpen: false, state: refused });
  });

  it.each([
    {
      title: "ログインの理由なら、いまの人を 1 度だけ訊く",
      kind: ErrorKind.VIEWER_CHANGED,
      times: 1,
    },
    { title: "ほかの理由なら、訊かない", kind: ErrorKind.UNAVAILABLE, times: 0 },
  ])("封を断られた理由が、$title。送る操作は続けられる", async ({ kind, times }) => {
    const { refuse, deliver, region, seal, show } = openTab();
    seal.mockRejectedValueOnce(createAppError(kind));
    const { result } = show({ around: region });

    await press(() => result.current.send(CONTENT));

    expect(refuse).toHaveBeenCalledTimes(times);
    expect(deliver).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ isPending: false, state: { status: "error", kind } });

    await press(() => result.current.send(CONTENT));

    expect(deliver).toHaveBeenCalledOnce();
    expect(refuse).toHaveBeenCalledTimes(times);
  });

  it("答えを待つあいだに離れて戻ったら、前の送信を理由に送信中とは伝えない", async () => {
    const { deliver, open, show } = openTab();
    const answer = Promise.withResolvers<typeof SUCCESS>();
    onTestFinished(() => answer.resolve(SUCCESS));
    deliver.mockReturnValue(answer.promise);
    open.mockResolvedValue(OPENED);
    const { result } = show();
    act(() => startTransition(() => result.current.send(CONTENT)));
    await waitFor(() => expect(deliver).toHaveBeenCalledOnce());

    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
      window.dispatchEvent(new Event("pageshow"));
    });

    await waitFor(() => expect(result.current.outcomeOpen).toBe(true));
    expect(result.current.isPending).toBe(false);

    await act(async () => answer.resolve(SUCCESS));
  });

  // ----- 控えが残っているとき -----
  it("控えを開けてもらうあいだは、確かめていることを伝える", async () => {
    const { open, putEarlier, show } = openTab();
    const answer = Promise.withResolvers<HeldOpening>();
    putEarlier();
    open.mockReturnValue(answer.promise);
    const { result } = show();

    expect(result.current.isChecking).toBe(true);

    await act(async () => answer.resolve(OPENED));

    expect(result.current.isChecking).toBe(false);
    expect(result.current.outcomeOpen).toBe(true);
  });

  it("前の送信が成立していたと分かれば、その回数を伝える", async () => {
    const { open, putEarlier, show } = openTab();
    putEarlier();
    open.mockResolvedValue({ kind: "settled" });
    const { result } = show();

    await waitFor(() => expect(result.current.earlierCompletions).toBe(1));
    expect(result.current.outcomeOpen).toBe(false);
  });

  it("前の送信の成立を知らせたと覚えたら、ほかの処理を挟まずに描く", async () => {
    const { open, putEarlier, show } = openTab();
    putEarlier();
    open.mockResolvedValue({ kind: "settled" });
    const drawn: number[] = [];
    const tell = vi.spyOn(heldLedger, "tell");
    onTestFinished(() => tell.mockRestore());
    const { result } = show();
    tell.mockImplementation(() =>
      queueMicrotask(() => drawn.push(result.current.earlierCompletions)),
    );

    await waitFor(() => expect(drawn).toEqual([1]));
  });

  it("戻した送信を送ると、前と同じキーと封で送る", async () => {
    const { deliver, result } = await showRestored();

    await press(() => result.current.send(CONTENT));

    expect(deliver).toHaveBeenCalledExactlyOnceWith({
      key: EARLIER_KEY,
      seal: expect.stringMatching(/\/earlier$/),
    });
  });

  it("やり直すと、控えを消し、欄はそのままにして、直せるようにする", async () => {
    const { items, result } = await showRestored();

    act(() => result.current.revise({ currentTarget: document.body }));

    expect(items.size).toBe(0);
    expect(result.current.outcomeOpen).toBe(false);
    expect(result.current.fill).toEqual({ content: EARLIER });
  });

  // ----- 控えを確かめられないとき -----
  it("確かめられなければ、そう伝え、もう一度確かめると開け直す", async () => {
    const { open, putEarlier, show } = openTab();
    putEarlier();
    const { result } = show();
    await waitFor(() => expect(result.current.isUnverifiable).toBe(true));
    open.mockResolvedValue(OPENED);

    await act(async () => result.current.recheck({ currentTarget: document.body }));

    await waitFor(() => expect(result.current.fill).toEqual({ content: EARLIER }));
    expect(result.current.isUnverifiable).toBe(false);
    expect(open).toHaveBeenCalledTimes(2);
  });

  // ----- 押したボタンが消えるとき -----
  it.each(["recheck", "revise"] as const)(
    "%s を押したボタンが消え、focus がどこにも無ければ、form へ移す",
    async (operation) => {
      const { form, press: pressButton } = await showPressable(operation);

      await pressButton();

      expect(form).toHaveFocus();
    },
  );

  it.each(["recheck", "revise"] as const)(
    "%s を押しても focus が乗らないブラウザーでも、ボタンが消えれば form へ移す",
    async (operation) => {
      const { button, form, press: pressButton } = await showPressable(operation);
      button.blur();

      await pressButton();

      expect(form).toHaveFocus();
    },
  );

  it("押したボタンが残っていれば、focus を動かさない", async () => {
    const { button, press: pressButton } = await showPressable("recheck");

    await pressButton({ removes: false, afterwards: () => button.blur() });

    expect(document.body).toHaveFocus();
  });

  it("押した後にほかの所へ移っていれば、focus を奪わない", async () => {
    const { press: pressButton } = await showPressable("recheck");
    const elsewhere = document.body.appendChild(document.createElement("input"));
    onTestFinished(() => elsewhere.remove());

    await pressButton({ afterwards: () => elsewhere.focus() });

    expect(elsewhere).toHaveFocus();
  });

  // ----- focus のあった要素が、隠れる間に消えるとき -----
  it("focus のあるボタンが隠れる間に消えたら、見えるまで待って form へ移す", async () => {
    const { button, form, turn } = await openTab().showUnverifiable();

    await turn({ isShown: false });

    expect(button).not.toBeInTheDocument();
    expect(document.body).toHaveFocus();

    await turn({ isShown: true });

    expect(form).toHaveFocus();
  });

  it("ボタンが消えた後にほかの所へ移っていれば、見えても focus を奪わない", async () => {
    const { turn } = await openTab().showUnverifiable();
    const elsewhere = document.body.appendChild(document.createElement("input"));
    onTestFinished(() => elsewhere.remove());

    await turn({ isShown: false });
    elsewhere.focus();
    await turn({ isShown: true });

    expect(elsewhere).toHaveFocus();

    elsewhere.blur();
    await turn({});

    expect(document.body).toHaveFocus();
  });

  it("隠れる前に focus のあった欄が残っていれば、form ではなくその欄へ戻る", async () => {
    const { turn } = await openTab().showUnverifiable();
    const search = screen.getByRole("textbox", { name: "検索" });
    search.focus();

    await turn({ isShown: false });
    search.blur();
    await turn({ isShown: true });

    expect(search).toHaveFocus();
  });

  it("見えたままログインの印の組が替わってボタンが消えたら、form へ移す", async () => {
    const { button, form, turn } = await openTab().showUnverifiable();

    await turn({ pair: "b" });

    expect(button).not.toBeInTheDocument();
    expect(form).toHaveFocus();
  });

  it("ログインの印の組をまだ読んでいなくても控えを開け、読めたときには開け直さない", async () => {
    const { open, outside, putEarlier, show } = openTab();
    putEarlier();
    open.mockResolvedValue(OPENED);
    const read: { pair: string | null } = { pair: null };
    const { result, rerender } = show({
      around: ({ children }) => (
        <HeldPortsProvider {...outside} pair={read.pair}>
          {children}
        </HeldPortsProvider>
      ),
    });
    await waitFor(() => expect(result.current.fill).toEqual({ content: EARLIER }));

    read.pair = "a";
    await act(async () => rerender());

    expect(result.current.fill).toEqual({ content: EARLIER });
    expect(open).toHaveBeenCalledOnce();
  });

  // ----- 画面を離れるとき -----
  it("ページが隠れると、その場で中身を捨て、戻ると開け直す", async () => {
    const { open, result } = await showRestored();

    window.dispatchEvent(new Event("pagehide"));

    expect(result.current.fill).toEqual({ content: null });

    await act(async () => window.dispatchEvent(new Event("pageshow")));

    await waitFor(() => expect(result.current.fill).toEqual({ content: EARLIER }));
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("成立した後も残した中身は、ページが隠れるとその場で捨て、隠れていることを伝える", async () => {
    const { result } = openTab().show({ keepsCompleted: true });
    await press(() => result.current.send(CONTENT));
    expect(result.current.state).toEqual(SUCCESS);
    expect(result.current.fill).toBeNull();
    expect(result.current.isAway).toBe(false);

    window.dispatchEvent(new Event("pagehide"));

    expect(result.current.fill).toEqual({ content: null });
    expect(result.current.isAway).toBe(true);

    await act(async () => window.dispatchEvent(new Event("pageshow")));

    expect(result.current.isAway).toBe(false);
  });

  it("画面が無くなったら、ページの出入りにも掃除の知らせにも応じない", async () => {
    const { open, sweptListeners, unmount } = await showRestored();
    expect(sweptListeners.size).toBe(1);

    unmount();
    window.dispatchEvent(new Event("pageshow"));

    expect(open).toHaveBeenCalledOnce();
    expect(sweptListeners.size).toBe(0);
  });

  // ----- 中身を隠したとき -----
  it("隠れたまま現れた画面は、見えるまで控えを開けない", async () => {
    const { open, putEarlier, region, show, tab } = openTab();
    putEarlier();
    open.mockResolvedValue(OPENED);
    tab.isShown = false;
    const { rerender, result } = show({ around: region });
    await act(async () => window.dispatchEvent(new Event("pageshow")));

    expect(open).not.toHaveBeenCalled();

    tab.isShown = true;
    rerender();

    await waitFor(() => expect(result.current.fill).toEqual({ content: EARLIER }));
  });

  it("隠すと戻した中身を捨て、見えたら開け直す", async () => {
    const { open, putEarlier, region, show, tab } = openTab();
    putEarlier();
    open.mockResolvedValue(OPENED);
    const { rerender, result } = show({ around: region });
    await waitFor(() => expect(result.current.fill).toEqual({ content: EARLIER }));

    tab.isShown = false;
    rerender();

    expect(result.current.fill).toEqual({ content: null });

    tab.isShown = true;
    rerender();

    await waitFor(() => expect(result.current.fill).toEqual({ content: EARLIER }));
    expect(open).toHaveBeenCalledTimes(2);
  });

  // ----- 画面の外が替わったとき -----
  it("ログインの印の組が替わったら、中身を捨てて、開け直してもらう", async () => {
    const { open, rerender, result, tab } = await showRestored();
    const answer = Promise.withResolvers<HeldOpening>();
    open.mockReturnValue(answer.promise);

    tab.pair = "b";
    rerender();

    expect(result.current.isChecking).toBe(true);
    expect(result.current.fill).toEqual({ content: null });
    expect(open).toHaveBeenCalledTimes(2);

    await act(async () => answer.resolve({ kind: "withheld" }));

    expect(result.current.isUnverifiable).toBe(true);
    expect(result.current.fill).toEqual({ content: null });
  });

  it("ログインの印の組が替わったら、知らせた前の成立も、確かめ終わる前に消す", async () => {
    const { open, putEarlier, show, tab } = openTab();
    putEarlier();
    open.mockResolvedValueOnce({ kind: "settled" });
    const { rerender, result } = show();
    await waitFor(() => expect(result.current.earlierCompletions).toBe(1));

    tab.pair = "b";
    rerender();

    expect(result.current.earlierCompletions).toBe(0);
  });

  it("掃除がこの控えを消したら、中身を捨てて、送れる状態に戻る", async () => {
    const { heldKey, items, result, sweptListeners } = await showRestored();

    items.delete(heldKey);
    act(() => {
      for (const listener of sweptListeners) listener(heldKey);
    });

    expect(result.current.outcomeOpen).toBe(false);
    expect(result.current.fill).toEqual({ content: null });
  });

  it("送る相手が替わったら、前の相手の中身を一度も見せずに、開け直す", async () => {
    const { open, rerender, result, tab } = await showRestored();
    const answer = Promise.withResolvers<HeldOpening>();
    open.mockReturnValue(answer.promise);

    tab.target = "two";
    rerender();

    expect(result.current.fill).toEqual({ content: null });
    expect(result.current.isChecking).toBe(true);

    await act(async () => answer.resolve({ kind: "withheld" }));

    expect(result.current.isUnverifiable).toBe(true);
  });

  it("控えの無い画面でも、送る相手が替わったら、欄を空にする合図を出したままにする", async () => {
    const { show, tab } = openTab();
    const { rerender, result } = show();
    expect(result.current.fill).toBeNull();

    tab.target = "two";
    rerender();
    await act(async () => undefined);

    expect(result.current.fill).toEqual({ content: null });
  });

  // ----- 欄をブラウザーの復元から外すとき -----
  it("戻した中身を持つあいだは、打っても、ブラウザーの復元を止めたままにする", async () => {
    const { result } = await showRestored();

    act(() => result.current.formProps.onInput());

    expect(result.current.formProps.autoComplete).toBe("off");
  });

  it("中身を捨てた後も止めたままにし、次に打たれたら戻す", async () => {
    const { result } = await showRestored();
    await press(() => result.current.send(CONTENT));

    expect(result.current.fill).toEqual({ content: null });
    expect(result.current.formProps.autoComplete).toBe("off");

    act(() => result.current.formProps.onInput());

    expect(result.current.formProps.autoComplete).toBeUndefined();
  });

  // ----- 送れないとき -----
  it("結果の分からない失敗では、内容を保ち、結果が定まらないことを伝える", async () => {
    const { deliver, show } = openTab();
    const failed = failedActionState<void>({
      formError: "いま使えません",
      kind: ErrorKind.UNAVAILABLE,
    });
    deliver.mockResolvedValue(failed);
    const { result } = show();

    await press(() => result.current.send(CONTENT));

    expect(result.current.outcomeOpen).toBe(true);
    expect(result.current.state).toEqual(failed);
    expect(result.current.fill).toBeNull();
  });

  it("Provider の外では、使えないことを例外で伝える", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(() =>
      renderHook(() =>
        useHeldSubmission<void>({
          operation: "plain",
          seat: { person: "", heldKey: "" },
          conflict: "in-progress",
          deliver: () => Promise.resolve(SUCCESS),
        }),
      ),
    ).toThrow("HeldPortsProvider の外で送信を預けようとしました");

    vi.restoreAllMocks();
  });
});

describe("useHeldRemoval", () => {
  // ----- 控えが残っているとき -----
  it("開けてもらわずに、その場で消す", () => {
    const { heldKey, items, open, putEarlier, wrapper } = openTab();
    putEarlier();

    renderHook(() => useHeldRemoval(heldKey), { wrapper });

    expect(items.size).toBe(0);
    expect(open).not.toHaveBeenCalled();
  });

  // ----- 消さないとき -----
  it("控えが無ければ、消す操作をしない", () => {
    const { heldKey, readItem, removeItem, wrapper } = openTab();

    renderHook(() => useHeldRemoval(heldKey), { wrapper });

    expect(readItem).toHaveBeenCalledWith(heldKey);
    expect(removeItem).not.toHaveBeenCalled();
  });

  it("保存キーが空なら、何も消さない", () => {
    const { items, putEarlier, wrapper } = openTab();
    putEarlier();

    renderHook(() => useHeldRemoval(""), { wrapper });

    expect(items.size).toBe(1);
  });
});
