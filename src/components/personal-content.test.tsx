// @vitest-environment jsdom

import { render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, type ReactNode, useEffect, useLayoutEffect } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { ErrorKind } from "@/errors/error-kind";
import {
  type ActionState,
  failedActionState,
  idleActionState,
  succeededActionState,
} from "@/model/action-state";
import type { PersonalView, ViewedAs, ViewerHearing, ViewerQuestion } from "@/model/viewer";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./design-system/overlay/dialog/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./design-system/overlay/dropdown-menu/dropdown-menu";
import {
  PersonalContent,
  type PersonalEnclosure,
  type PersonalVisibility,
  PersonalWatch,
  useDiscardReasons,
  usePersonalEnclosure,
  usePersonalVisibility,
  useRecheckOnRefusal,
  useRefusedResultRecheck,
  useScreenRecheck,
  useViewerRecheck,
} from "./personal-content";
import { createRefusalRegion, REFUSED_FOR_VIEWER } from "./personal-content.fixture";
import { type PersonalFocus, runWhenElementShown, usePersonalFocus } from "./personal-layer";

const PERSON: ViewerQuestion = { viewer: "a", viewedAs: "person", attempt: null };
const SHOWN: PersonalView = { kind: "shown" };
const READY: PersonalView = { kind: "ready" };
const HIDDEN: PersonalView = { kind: "hidden" };
const DISCARDED: PersonalView = { kind: "discarded", reason: "changed" };

const FIELD = <input aria-label="本文" />;
const OPEN_DIALOG = (
  <Dialog defaultOpen>
    <DialogContent>
      <DialogTitle>確認</DialogTitle>
      <DialogDescription>内容を確かめる</DialogDescription>
      <input aria-label="理由" />
    </DialogContent>
  </Dialog>
);

/** 区画と、その外の検索欄を描く。見え方と中身は後から替えられる。 */
function show({ question = PERSON, pair = "x", content = FIELD } = {}) {
  const watcher = {
    arrive: vi.fn<(id: string, drawing: unknown, element: Element) => void>(),
    leave: vi.fn<(id: string) => void>(),
    isShown: vi.fn<(id: string) => boolean>(() => true),
    reveal: vi.fn<(id: string) => boolean>(() => true),
    isConfirmed: vi.fn<(id: string) => boolean>(() => true),
    hear: vi.fn((_id: string, _hearing: ViewerHearing) => ({
      ask: vi.fn(),
      refuse: vi.fn(),
      look: vi.fn(),
      stop: vi.fn(),
    })),
  };
  const draw = (view: PersonalView, next = { question, pair }) => (
    <PersonalWatch
      views={{
        views: new Map(watcher.arrive.mock.calls.map(([id]) => [id, view])),
        reasons: new Set(),
      }}
      watcher={watcher}
    >
      <PersonalContent {...next.question} pair={next.pair}>
        {content}
      </PersonalContent>
      <input aria-label="検索" />
    </PersonalWatch>
  );
  const { rerender, unmount } = render(draw(SHOWN));

  return {
    watcher,
    unmount,
    turn: (view: PersonalView, next?: { question: ViewerQuestion; pair: string }) =>
      rerender(draw(view, next)),
  };
}

/** 裏に残せる画面に、区画を 1 つ描く。 */
function showBehind(content: ReactNode = FIELD) {
  const arrive = vi.fn<(id: string, drawing: unknown, element: Element) => void>();
  const watcher = {
    arrive,
    leave: vi.fn(),
    reveal: vi.fn<(id: string) => boolean>(() => true),
    isShown: () => true,
    isConfirmed: () => true,
    hear: vi.fn(),
  };
  const draw = (mode: "visible" | "hidden", view: PersonalView) => (
    <PersonalWatch
      views={{ views: new Map(arrive.mock.calls.map(([id]) => [id, view])), reasons: new Set() }}
      watcher={watcher}
    >
      <Activity mode={mode}>
        <PersonalContent {...PERSON} pair="x">
          {content}
        </PersonalContent>
      </Activity>
    </PersonalWatch>
  );
  const { rerender } = render(draw("visible", SHOWN));

  return {
    watcher,
    turn: (mode: "visible" | "hidden", view: PersonalView) => rerender(draw(mode, view)),
  };
}

/** 立場の違う区画を描く。見え方は、立場ごとに後から替えられる。 */
function showEach(content: ReactNode) {
  const arrive =
    vi.fn<(id: string, drawing: { readonly question: ViewerQuestion }, element: Element) => void>();
  const watcher = {
    arrive,
    leave: vi.fn(),
    isShown: () => true,
    reveal: () => true,
    isConfirmed: () => true,
    hear: vi.fn(),
  };
  const draw = (views: Partial<Record<ViewedAs, PersonalView>>) => (
    <PersonalWatch
      views={{
        views: new Map(
          arrive.mock.calls.map(([id, { question }]) => [id, views[question.viewedAs] ?? SHOWN]),
        ),
        reasons: new Set(),
      }}
      watcher={watcher}
    >
      {content}
    </PersonalWatch>
  );
  const { rerender } = render(draw({}));

  return (views: Partial<Record<ViewedAs, PersonalView>>) => rerender(draw(views));
}

/** 要素で出来事を起こす。止められていれば false を返す。 */
const fire = (element: Element, type: string) =>
  element.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));

/** 描くたびに、読んだ見え方を渡す。 */
function Probe({ onDrawn }: { readonly onDrawn: (visibility: PersonalVisibility) => void }) {
  const visibility = usePersonalVisibility();
  useLayoutEffect(() => onDrawn(visibility));

  return null;
}

/** 描かれたら、区画の照会を聞いて、1 度だけ訊く。 */
function Hearer({ hearing }: { readonly hearing: ViewerHearing }) {
  const { hear } = usePersonalVisibility();
  useEffect(() => {
    const { ask, look, stop } = hear(hearing);
    ask();
    look();

    return stop;
  }, [hear, hearing]);

  return null;
}

/** 囲んでいる区画の、フォーカスの口を外へ渡す。 */
function FocusProbe({ onRead }: { readonly onRead: (focus: PersonalFocus) => void }) {
  const focus = usePersonalFocus();
  useLayoutEffect(() => onRead(focus), [focus, onRead]);

  return null;
}

/** 現れるたびに、フォーカスを移す処理を渡す。 */
function Mover({ onShown }: { readonly onShown: (isDelayed: boolean) => void }) {
  const { runWhenShown } = usePersonalFocus();
  useLayoutEffect(() => runWhenShown(onShown), [onShown, runWhenShown]);

  return null;
}

/** フォーカスの口を受け取る中身と、最初に受け取った口を読む関数を作る。 */
function focusProbe() {
  const onRead = vi.fn<(focus: PersonalFocus) => void>();
  const read = () => {
    const [focus] = onRead.mock.calls[0] ?? [];
    if (focus === undefined) throw new Error("まだ描いていません");

    return focus;
  };

  return { onRead, read, probe: <FocusProbe onRead={onRead} /> };
}

const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const hiddenCount = () => document.querySelectorAll('[data-personal="hidden"]').length;

describe("PersonalWatch", () => {
  it("中の区画だけを見張る側とつなぎ、知らせた見え方を、その区画だけに当てる", () => {
    const arrive = vi.fn<(id: string, drawing: unknown, element: Element) => void>();
    const watcher = {
      arrive,
      leave: vi.fn(),
      isShown: () => true,
      reveal: () => true,
      isConfirmed: () => true,
      hear: vi.fn(),
    };
    const region = (name: string) => (
      <PersonalContent {...PERSON} pair="x">
        <input aria-label={name} />
      </PersonalContent>
    );
    const draw = (views: ReadonlyMap<string, PersonalView>) => (
      <>
        {region("外の欄")}
        <PersonalWatch views={{ views, reasons: new Set() }} watcher={watcher}>
          {region("隠す欄")}
          {region("残す欄")}
        </PersonalWatch>
      </>
    );
    const { rerender } = render(draw(new Map()));
    const arrived = arrive.mock.calls.map(([id, , element]) => ({ id, element }));
    const target = arrived.find(({ element }) => element.contains(field("隠す欄")));

    expect(arrived).toHaveLength(2);
    expect(arrived.some(({ element }) => element.contains(field("外の欄")))).toBe(false);

    rerender(draw(new Map([[target?.id ?? "", HIDDEN]])));

    const isHidden = (name: string) => field(name).closest('[data-personal="hidden"]') !== null;
    expect(["外の欄", "隠す欄", "残す欄"].map(isHidden)).toEqual([false, true, false]);
  });
});

describe("useDiscardReasons", () => {
  it("見張りの中では配られた理由を、外では空を返す", () => {
    const reasons = new Set(["changed"] as const);
    const watcher = {
      arrive: vi.fn(),
      leave: vi.fn(),
      isShown: () => true,
      reveal: () => true,
      isConfirmed: () => true,
      hear: vi.fn(),
    };

    expect(renderHook(useDiscardReasons).result.current.size).toBe(0);
    expect(
      renderHook(useDiscardReasons, {
        wrapper: ({ children }) => (
          <PersonalWatch views={{ views: new Map(), reasons }} watcher={watcher}>
            {children}
          </PersonalWatch>
        ),
      }).result.current,
    ).toBe(reasons);
  });
});

describe("usePersonalVisibility", () => {
  it("区画の外では、いつも見えていると答える", () => {
    const { isShown, readIsShown, readIsConfirmed } =
      renderHook(usePersonalVisibility).result.current;

    expect([isShown, readIsShown(), readIsConfirmed()]).toEqual([true, true, true]);
  });

  it("見張りの外の区画では、いつも見えていて、確かめ終えていると答える", () => {
    const answers: boolean[] = [];
    const keep = ({ isShown, readIsShown, readIsConfirmed }: PersonalVisibility) =>
      void answers.push(isShown, readIsShown(), readIsConfirmed());
    render(
      <PersonalContent {...PERSON} pair="x">
        <Probe onDrawn={keep} />
      </PersonalContent>,
    );

    expect(answers).toEqual([true, true, true]);
  });

  it("描いた見え方と、いまの見え方を、別々に答える", () => {
    const visibility = { current: { isShown: false, readIsShown: () => false } };
    const keep = (read: PersonalVisibility) => {
      visibility.current = read;
    };
    const { watcher, turn } = show({ content: <Probe onDrawn={keep} /> });
    expect(visibility.current.isShown).toBe(true);

    watcher.isShown.mockReturnValue(false);

    expect(visibility.current.isShown).toBe(true);
    expect(visibility.current.readIsShown()).toBe(false);
    expect(watcher.isShown).toHaveBeenLastCalledWith(watcher.arrive.mock.calls[0]?.[0]);

    const { readIsShown } = visibility.current;
    turn(HIDDEN);

    expect(visibility.current.isShown).toBe(false);
    expect(visibility.current.readIsShown).toBe(readIsShown);
  });

  it("外側の区画が見えなければ、内側の区画も見えていないと答える", () => {
    const seen: boolean[] = [];
    const keep = ({ isShown, readIsShown }: PersonalVisibility) =>
      void seen.push(isShown, readIsShown());
    const { watcher, turn } = show({
      content: (
        <PersonalContent {...PERSON} pair="x">
          <Probe onDrawn={keep} />
        </PersonalContent>
      ),
    });
    const outer = watcher.arrive.mock.calls.at(-1)?.[0];
    watcher.isShown.mockImplementation((id) => id !== outer);

    turn(HIDDEN);

    expect(seen.slice(-2)).toEqual([false, false]);
  });

  it.each([
    { scene: "区画の外", draw: (probe: ReactNode) => probe },
    {
      scene: "見張りの外の区画",
      draw: (probe: ReactNode) => (
        <PersonalContent {...PERSON} pair="x">
          {probe}
        </PersonalContent>
      ),
    },
  ])("$sceneでは、訊いたらその場で確かめられたと答える", ({ draw }) => {
    const hearing = { onAsked: vi.fn(), onConfirmed: vi.fn(), onDropped: vi.fn() };
    render(draw(<Hearer hearing={hearing} />));

    expect(hearing.onAsked).toHaveBeenCalledExactlyOnceWith(0);
    expect(hearing.onConfirmed).toHaveBeenCalledExactlyOnceWith(0);
    expect(hearing.onDropped).not.toHaveBeenCalled();
  });

  it("区画の照会の行方を、その区画の番号で聞く", () => {
    const hearing = { onAsked: vi.fn(), onConfirmed: vi.fn(), onDropped: vi.fn() };
    const { watcher, unmount } = show({ content: <Hearer hearing={hearing} /> });
    const [id, heard] = watcher.hear.mock.calls[0] ?? [];
    const handle = watcher.hear.mock.results[0]?.value;

    expect(id).toBe(watcher.arrive.mock.calls[0]?.[0]);
    expect(handle?.ask).toHaveBeenCalledOnce();

    heard?.onAsked(1);
    heard?.onConfirmed(1);
    heard?.onDropped(2);
    expect(hearing.onAsked).toHaveBeenCalledExactlyOnceWith(1);
    expect(hearing.onConfirmed).toHaveBeenCalledExactlyOnceWith(1);
    expect(hearing.onDropped).toHaveBeenCalledExactlyOnceWith(2);

    unmount();
    expect(handle?.stop).toHaveBeenCalledOnce();
  });

  it("外側の区画も確かめ終えていれば、まだ見せていなくても、確かめられたと知らせる", () => {
    const hearing = { onAsked: vi.fn(), onConfirmed: vi.fn(), onDropped: vi.fn() };
    const { watcher } = show({
      content: (
        <PersonalContent {...PERSON} pair="x">
          <Hearer hearing={hearing} />
        </PersonalContent>
      ),
    });
    watcher.isShown.mockReturnValue(false);

    watcher.hear.mock.calls[0]?.[1].onConfirmed(1);

    expect(hearing.onConfirmed).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("外側の区画を確かめ終えていなければ、内側で確かめられても、確かめられなかったと知らせる", () => {
    const hearing = { onAsked: vi.fn(), onConfirmed: vi.fn(), onDropped: vi.fn() };
    const { watcher } = show({
      content: (
        <PersonalContent {...PERSON} pair="x">
          <Hearer hearing={hearing} />
        </PersonalContent>
      ),
    });
    const inner = watcher.hear.mock.calls[0]?.[0];
    watcher.isConfirmed.mockImplementation((id) => id === inner);

    watcher.hear.mock.calls[0]?.[1].onConfirmed(1);

    expect(hearing.onConfirmed).not.toHaveBeenCalled();
    expect(hearing.onDropped).toHaveBeenCalledExactlyOnceWith(1);
  });
});

/** いまの人を確かめさせる関数を、外へ渡す。 */
function RecheckProbe({ onRead }: { readonly onRead: (recheck: () => void) => void }) {
  const recheck = useViewerRecheck();
  useLayoutEffect(() => onRead(recheck));

  return null;
}

describe("useViewerRecheck", () => {
  it("呼ぶたびに、その区画が断られたことを 1 度だけ伝え、聞き続けない", () => {
    const onRead = vi.fn<(recheck: () => void) => void>();
    const { watcher } = show({ content: <RecheckProbe onRead={onRead} /> });
    expect(watcher.hear).not.toHaveBeenCalled();

    onRead.mock.lastCall?.[0]();

    expect(watcher.hear).toHaveBeenCalledOnce();
    const [id, hearing] = watcher.hear.mock.calls[0] ?? [];
    const handle = watcher.hear.mock.results[0]?.value;
    expect(id).toBe(watcher.arrive.mock.calls[0]?.[0]);
    expect(handle?.refuse).toHaveBeenCalledOnce();
    expect(handle?.ask).not.toHaveBeenCalled();
    expect(handle?.stop).toHaveBeenCalledOnce();
    expect(() => hearing?.onDropped(1)).not.toThrow();
  });

  it("見え方が替わっても、返す関数は替わらない", () => {
    const onRead = vi.fn<(recheck: () => void) => void>();
    const { turn } = show({ content: <RecheckProbe onRead={onRead} /> });
    turn(HIDDEN);

    expect(new Set(onRead.mock.calls.map(([recheck]) => recheck)).size).toBe(1);
  });

  it("区画の外では、訊いても何も起きない", () => {
    const { result } = renderHook(useViewerRecheck);

    expect(() => result.current()).not.toThrow();
  });
});

/** 届いた結果を渡す画面。 */
function Receiver({ state }: { readonly state: ActionState<unknown> }) {
  useRefusedResultRecheck(state);

  return null;
}

describe("useRefusedResultRecheck", () => {
  /** 結果を渡す区画を描く。結果は後から替えられる。 */
  function receive(initialProps: ActionState<unknown>) {
    const { wrapper, countRefusals } = createRefusalRegion();
    const { rerender } = renderHook(useRefusedResultRecheck, { initialProps, wrapper });

    return { countRefusals, rerender };
  }

  it("ログインの理由で断られた結果が届くたびに 1 度だけ確かめさせ、描き直しただけでは確かめさせない", () => {
    const { countRefusals, rerender } = receive(idleActionState());
    expect(countRefusals()).toBe(0);

    rerender(REFUSED_FOR_VIEWER);
    rerender(REFUSED_FOR_VIEWER);
    expect(countRefusals()).toBe(1);

    rerender({ ...REFUSED_FOR_VIEWER });
    expect(countRefusals()).toBe(2);
  });

  it("ほかの理由の失敗と、成立では、確かめさせない", () => {
    const { countRefusals, rerender } = receive(idleActionState());

    rerender(failedActionState({ formError: "送れません", kind: ErrorKind.UNAVAILABLE }));
    rerender(succeededActionState(null));

    expect(countRefusals()).toBe(0);
  });

  it("最初に描いたときに既にあった結果では、確かめさせない", () => {
    expect(receive(REFUSED_FOR_VIEWER).countRefusals()).toBe(0);
  });

  it("隠れて戻った画面に残っている結果では、もう一度は確かめさせない", () => {
    const { wrapper, countRefusals } = createRefusalRegion();
    const draw = (mode: "visible" | "hidden", state: ActionState<unknown>) => (
      <Activity mode={mode}>
        <Receiver state={state} />
      </Activity>
    );
    const { rerender } = render(draw("visible", idleActionState()), { wrapper });
    rerender(draw("visible", REFUSED_FOR_VIEWER));

    rerender(draw("hidden", REFUSED_FOR_VIEWER));
    rerender(draw("visible", REFUSED_FOR_VIEWER));

    expect(countRefusals()).toBe(1);
  });
});

/** 描かれた区画の写しで包む関数を、外へ渡す。 */
function EnclosureProbe({ onRead }: { readonly onRead: (enclose: PersonalEnclosure) => void }) {
  const enclose = usePersonalEnclosure();
  useLayoutEffect(() => onRead(enclose));

  return null;
}

describe("usePersonalEnclosure", () => {
  it("区画の外では、渡した物をそのまま返す", () => {
    const content = <p>写し</p>;

    expect(renderHook(usePersonalEnclosure).result.current(content, vi.fn())).toBe(content);
  });

  it("元の区画の外に描いても、外側と内側の区画で同じ順に包み、捨てられたら知らせる", () => {
    const admin: ViewerQuestion = { viewer: "a", viewedAs: "admin", attempt: null };
    let enclose: PersonalEnclosure = () => null;
    const keep = (read: PersonalEnclosure) => {
      enclose = read;
    };
    const original = show({
      content: (
        <PersonalContent {...admin} pair="y">
          <EnclosureProbe onRead={keep} />
        </PersonalContent>
      ),
    });
    original.unmount();
    const [innerId, outerId] = original.watcher.arrive.mock.calls.map(([id]) => id);
    const arrive = vi.fn<(id: string, drawing: unknown, element: Element) => void>();
    const watcher = {
      arrive,
      leave: vi.fn(),
      isShown: () => true,
      reveal: () => true,
      isConfirmed: () => true,
      hear: vi.fn(),
    };
    const onDiscard = vi.fn();
    const draw = (view: PersonalView) => (
      <PersonalWatch
        views={{ views: new Map(arrive.mock.calls.map(([id]) => [id, view])), reasons: new Set() }}
        watcher={watcher}
      >
        {enclose(<p>写し</p>, onDiscard)}
      </PersonalWatch>
    );
    const { rerender } = render(draw(SHOWN));
    const [inner, outer] = arrive.mock.calls;

    expect(inner?.[1]).toEqual({ question: admin, pair: "y", origin: innerId });
    expect(outer?.[1]).toEqual({ question: PERSON, pair: "x", origin: outerId });
    expect(inner?.[2].contains(screen.getByText("写し"))).toBe(true);
    expect(outer?.[2].contains(inner?.[2] ?? null)).toBe(true);

    rerender(draw(HIDDEN));
    expect(onDiscard).not.toHaveBeenCalled();

    rerender(draw(DISCARDED));

    expect(onDiscard).toHaveBeenCalledOnce();
    expect(screen.queryByText("写し")).not.toBeInTheDocument();
  });
});

describe("PersonalContent", () => {
  // ----- 見せているとき -----
  it("中身を描き、誰の、どの組のものかを知らせる", () => {
    const { watcher } = show();

    expect(field("本文")).toBeInTheDocument();
    expect(watcher.arrive).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      { question: PERSON, pair: "x", origin: null },
      expect.any(HTMLElement),
    );
    expect(hiddenCount()).toBe(0);
  });

  it("見張りの外でも、サーバーで描くときも、中身を描く", () => {
    const content = (
      <PersonalContent {...PERSON} pair="x">
        <p>中身</p>
      </PersonalContent>
    );
    render(content).unmount();
    vi.stubGlobal("document", undefined);
    const html = renderToStaticMarkup(content);
    vi.unstubAllGlobals();

    expect(html).toContain("中身");
  });

  it("中身を取り直したら、同じ区画として知らせ、入力を残す", async () => {
    const { watcher, turn } = show();
    await userEvent.type(field("本文"), "abc");

    turn(SHOWN, { question: PERSON, pair: "y" });

    const [first, second] = watcher.arrive.mock.calls;
    expect(second?.[0]).toBe(first?.[0]);
    expect(second?.[1]).toEqual({ question: PERSON, pair: "y", origin: null });
    expect(field("本文")).toHaveValue("abc");
  });

  it("同じ組のまま描き直されても、描いた印が替われば、取り直したと知らせて中へ配る", () => {
    const onDrawn = vi.fn<(visibility: PersonalVisibility) => void>();
    const arrive = vi.fn();
    const watcher = {
      arrive,
      leave: vi.fn(),
      isShown: () => true,
      reveal: () => true,
      isConfirmed: () => true,
      hear: vi.fn(),
    };
    const draw = (renderId: string) => (
      <PersonalWatch views={{ views: new Map(), reasons: new Set() }} watcher={watcher}>
        <PersonalContent {...PERSON} pair="x" renderId={renderId}>
          <PersonalContent {...PERSON} pair="x">
            <Probe onDrawn={onDrawn} />
          </PersonalContent>
        </PersonalContent>
      </PersonalWatch>
    );
    const { rerender } = render(draw("1"));
    rerender(draw("1"));
    expect(arrive).toHaveBeenCalledTimes(2);

    rerender(draw("2"));

    expect(arrive).toHaveBeenCalledTimes(3);
    expect(arrive).toHaveBeenLastCalledWith(
      expect.any(String),
      { question: PERSON, pair: "x", renderId: "2", origin: null },
      expect.any(HTMLElement),
    );
    expect(onDrawn.mock.lastCall?.[0].renderId).toBe("2");
  });

  it("問いが替わったら、別の要素の区画として作り直す", async () => {
    const { watcher, turn } = show();
    await userEvent.type(field("本文"), "abc");

    turn(SHOWN, { question: { ...PERSON, viewedAs: "admin" }, pair: "x" });

    const [first, second] = watcher.arrive.mock.calls;
    expect(first?.[2].isConnected).toBe(false);
    expect(second?.[2].isConnected).toBe(true);
    expect(field("本文")).toHaveValue("");
  });

  it("外れたら知らせ、層の描き先も片付ける", () => {
    const { watcher, unmount } = show();
    const count = document.body.childElementCount;
    unmount();

    expect(watcher.leave).toHaveBeenCalledExactlyOnceWith(watcher.arrive.mock.calls[0]?.[0]);
    expect(document.body.childElementCount).toBe(count - 1);
  });

  // ----- 見えなくしているとき -----
  it("中身を残したまま隠し、中への操作を止める。外の操作は通す", async () => {
    const { turn } = show();
    await userEvent.type(field("本文"), "abc");
    turn(HIDDEN);

    expect(field("本文").closest('[data-personal="hidden"]')).not.toBeNull();
    await userEvent.type(field("本文"), "def");
    await userEvent.type(field("検索"), "ghi");

    expect(field("本文")).toHaveValue("abc");
    expect(field("検索")).toHaveValue("ghi");
  });

  it("開いているダイアログも一緒に隠し、閉じさせない", async () => {
    const { turn } = show({ content: OPEN_DIALOG });
    turn(HIDDEN);

    expect(field("理由").closest('[data-personal="hidden"]')).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    turn(SHOWN);

    expect(field("理由")).toBeInTheDocument();
    expect(hiddenCount()).toBe(0);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByLabelText("理由")).toBeNull();
  });

  it("開いているメニューと、その中のサブメニューも一緒に隠し、捨てたら外す", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    onTestFinished(() => void vi.unstubAllGlobals());
    const { turn } = show({
      content: (
        <DropdownMenu defaultOpen>
          <DropdownMenuTrigger>操作</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>複製</DropdownMenuItem>
            <DropdownMenuSub defaultOpen>
              <DropdownMenuSubTrigger>書き出し</DropdownMenuSubTrigger>
              <DropdownMenuPortal>
                <DropdownMenuSubContent>
                  <DropdownMenuItem>PDF</DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    });
    const items = [screen.getByText("複製"), screen.getByText("PDF")];
    turn(HIDDEN);

    for (const item of items) expect(item.closest('[data-personal="hidden"]')).not.toBeNull();

    turn(DISCARDED);

    for (const item of items) expect(item).not.toBeInTheDocument();
  });

  it("戻したら、隠したときの欄へフォーカスを返し、続けて打てる", async () => {
    const { turn } = show();
    await userEvent.type(field("本文"), "abc");
    turn(HIDDEN);
    field("本文").blur();
    turn(SHOWN);

    expect(field("本文")).toHaveFocus();
    await userEvent.keyboard("def");
    expect(field("本文")).toHaveValue("abcdef");
  });

  it("見せる直前に確かめ直し、見えていないはずなら、隠したまま操作も止め、次の知らせで戻す", async () => {
    const { watcher, turn } = show();
    await userEvent.type(field("本文"), "abc");
    turn(HIDDEN);
    field("本文").blur();
    watcher.reveal.mockReturnValue(false);
    turn(SHOWN);

    expect(field("本文").closest('[data-personal="hidden"]')).not.toBeNull();
    expect(fire(field("本文"), "click")).toBe(false);

    watcher.reveal.mockReturnValue(true);
    turn(SHOWN);

    expect(hiddenCount()).toBe(0);
    expect(fire(field("本文"), "click")).toBe(true);
    expect(field("本文")).toHaveFocus();
    expect(field("本文")).toHaveValue("abc");
  });

  it("見せてよくなったら見せるが、見せた知らせが届くまでは、見えていると伝えない", () => {
    const onDrawn = vi.fn<(visibility: PersonalVisibility) => void>();
    const { turn } = show({ content: <Probe onDrawn={onDrawn} /> });
    turn(HIDDEN);
    turn(READY);

    expect(hiddenCount()).toBe(0);
    expect(onDrawn.mock.lastCall?.[0].isShown).toBe(false);

    turn(SHOWN);

    expect(onDrawn.mock.lastCall?.[0].isShown).toBe(true);
  });

  it("同じ時に見せてよくなった区画も、断られた区画だけを隠したままにする", () => {
    const { watcher, turn } = show({
      content: (
        <PersonalContent {...PERSON} pair="x">
          <p>内側</p>
        </PersonalContent>
      ),
    });
    const inner = watcher.arrive.mock.calls[0]?.[0];
    turn(HIDDEN);
    expect(hiddenCount()).toBe(4);
    watcher.reveal.mockImplementation((id) => id !== inner);

    turn(READY);

    expect(hiddenCount()).toBe(2);
    expect(screen.getByText("内側").closest('[data-personal="hidden"]')).not.toBeNull();
  });

  it("裏に残された画面へ戻ったときは、隠した跡が無くても訊き、断られたら隠す", () => {
    const { watcher, turn } = showBehind();
    turn("hidden", READY);
    expect(hiddenCount()).toBe(0);
    watcher.reveal.mockReturnValue(false);

    turn("visible", READY);

    expect(hiddenCount()).toBe(2);
    expect(fire(field("本文"), "click")).toBe(false);
  });

  it("隠したまま外れたら、操作を止める受け手をすべて外す", () => {
    const { turn, unmount } = show();
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    onTestFinished(() => {
      added.mockRestore();
      removed.mockRestore();
    });
    turn(HIDDEN);
    expect(added).toHaveBeenCalledWith("click", expect.any(Function), expect.anything());

    unmount();

    const isCapturing = (options: unknown) =>
      typeof options === "object" && options !== null && "capture" in options && options.capture;
    const isRemoved = ([type, listener, options]: readonly unknown[]) =>
      removed.mock.calls.some(
        (call) =>
          call[0] === type && call[1] === listener && isCapturing(call[2]) === isCapturing(options),
      );
    expect(added.mock.calls.filter((call) => !isRemoved(call))).toEqual([]);
  });

  it("隠している間に外の欄へ移っていたら、フォーカスを動かさない", () => {
    const { turn } = show();
    field("本文").focus();
    turn(HIDDEN);
    field("検索").focus();
    turn(SHOWN);

    expect(field("検索")).toHaveFocus();
  });

  it("外の区画だけが隠れても、中の区画と、そこで開いたダイアログは見えない。戻れば見える", () => {
    const onDrawn = vi.fn<(visibility: PersonalVisibility) => void>();
    const turn = showEach(
      <PersonalContent {...PERSON} pair="x">
        <PersonalContent {...PERSON} pair="x" viewedAs="admin">
          <Probe onDrawn={onDrawn} />
          {OPEN_DIALOG}
        </PersonalContent>
      </PersonalContent>,
    );
    turn({ person: HIDDEN });

    expect(onDrawn.mock.lastCall?.[0].isShown).toBe(false);
    expect(field("理由").closest('[data-personal="hidden"]')).not.toBeNull();

    turn({});

    expect(onDrawn.mock.lastCall?.[0].isShown).toBe(true);
    expect(field("理由").closest("[data-personal]")).toBeNull();
  });

  it.each(["submit", "beforeinput", "click"])(
    "中の %s は、隠している間だけ、受け手へ届く前に止める",
    (type) => {
      const { turn } = show();
      const heard = vi.fn();
      field("本文").addEventListener(type, heard);
      turn(HIDDEN);

      expect(fire(field("本文"), type)).toBe(false);
      expect(heard).not.toHaveBeenCalled();

      turn(SHOWN);

      expect(fire(field("本文"), type)).toBe(true);
      expect(heard).toHaveBeenCalledOnce();
    },
  );

  it("ダイアログを開いたまま隠している間は、外への操作も止める", () => {
    const { turn } = show({ content: OPEN_DIALOG });
    expect(fire(field("検索"), "click")).toBe(true);

    turn(HIDDEN);

    expect(fire(field("検索"), "click")).toBe(false);
  });

  it("2 つの区画のうち 1 つだけが戻ったら、残りへの操作は止めたままにする", () => {
    const turn = showEach(
      <>
        <PersonalContent {...PERSON} pair="x">
          <input aria-label="先に戻る" />
        </PersonalContent>
        <PersonalContent {...PERSON} pair="x" viewedAs="admin">
          <input aria-label="残る" />
        </PersonalContent>
      </>,
    );
    turn({ person: HIDDEN, admin: HIDDEN });
    turn({ admin: HIDDEN });

    expect(fire(field("先に戻る"), "click")).toBe(true);
    expect(fire(field("残る"), "click")).toBe(false);
  });

  // ----- 中でフォーカスを移すとき -----
  it("見えていれば、渡された処理をその場で行う", () => {
    const { probe, read } = focusProbe();
    show({ content: probe });
    const move = vi.fn();
    read().runWhenShown(move);

    expect(move.mock.calls).toEqual([[false]]);
  });

  it("隠れている間は預かり、見せ直したら、フォーカスを戻した後に 1 度だけ行う", () => {
    const { onRead, probe, read } = focusProbe();
    const { turn } = show({
      content: (
        <>
          {FIELD}
          {probe}
        </>
      ),
    });
    field("本文").focus();
    turn(HIDDEN);
    field("本文").blur();
    const move = vi.fn((_isDelayed: boolean) => document.activeElement);
    read().runWhenShown(move);
    expect(move).not.toHaveBeenCalled();

    turn(READY);
    turn(SHOWN);

    expect(move.mock.calls).toEqual([[true]]);
    expect(move).toHaveReturnedWith(field("本文"));
    expect(onRead).toHaveBeenCalledOnce();
  });

  it("見せる直前に断られたら預かったままにし、見せられたときに行う", () => {
    const { probe, read } = focusProbe();
    const { watcher, turn } = show({ content: probe });
    turn(HIDDEN);
    const move = vi.fn();
    read().runWhenShown(move);
    watcher.reveal.mockReturnValue(false);
    turn(SHOWN);
    expect(move).not.toHaveBeenCalled();

    watcher.reveal.mockReturnValue(true);
    turn(SHOWN);

    expect(move.mock.calls).toEqual([[true]]);
  });

  it("違う人の中身に替わったら、前の人の操作で預かった処理も、後から渡された処理も行わない", () => {
    const { probe, read } = focusProbe();
    const { turn } = show({ content: probe });
    const previous = read();
    turn(HIDDEN);
    const held = vi.fn();
    previous.runWhenShown(held);

    turn(SHOWN, { question: { ...PERSON, viewer: "b" }, pair: "y" });
    const late = vi.fn();
    previous.runWhenShown(late);
    turn(HIDDEN, { question: { ...PERSON, viewer: "b" }, pair: "y" });
    turn(SHOWN, { question: { ...PERSON, viewer: "b" }, pair: "y" });

    expect(held).not.toHaveBeenCalled();
    expect(late).not.toHaveBeenCalled();
  });

  it("捨てたら、預かった処理も、後から渡された処理も行わない", () => {
    const { probe, read } = focusProbe();
    const { turn } = show({ content: probe });
    const discarded = read();
    turn(HIDDEN);
    const held = vi.fn();
    discarded.runWhenShown(held);
    turn(DISCARDED);
    const late = vi.fn();
    discarded.runWhenShown(late);

    turn(SHOWN);

    expect(held).not.toHaveBeenCalled();
    expect(late).not.toHaveBeenCalled();
  });

  it("隠れたまま画面が裏へ回ったら、戻っても、預かった処理を行わない", () => {
    const { probe, read } = focusProbe();
    const { turn } = showBehind(probe);
    turn("visible", HIDDEN);
    const move = vi.fn();
    read().runWhenShown(move);
    turn("hidden", HIDDEN);

    turn("visible", SHOWN);

    expect(move).not.toHaveBeenCalled();
  });

  it("画面が裏へ回った後に届いた処理は、戻っても行わない", () => {
    const { probe, read } = focusProbe();
    const { turn } = showBehind(probe);
    turn("hidden", SHOWN);
    const move = vi.fn();
    read().runWhenShown(move);

    turn("visible", SHOWN);

    expect(move).not.toHaveBeenCalled();
  });

  it("画面が裏から戻ったときに中身が渡した処理は、見えた後に行う", () => {
    const move = vi.fn();
    const { turn } = showBehind(<Mover onShown={move} />);
    turn("hidden", SHOWN);

    turn("visible", SHOWN);

    expect(move.mock.calls).toEqual([[false], [true]]);
  });

  it("区画の外から中の要素へ移す処理も、見えなければ預かり、見えたら行う", () => {
    const { turn } = show();
    turn(HIDDEN);
    const move = vi.fn();
    runWhenElementShown(field("本文"), move);
    expect(move).not.toHaveBeenCalled();

    turn(SHOWN);

    expect(move.mock.calls).toEqual([[true]]);
  });

  it("外側の区画が隠れていれば、内側の区画が見せてよくなっても預かり、両方が見えたら行う", () => {
    const { probe, read } = focusProbe();
    const turn = showEach(
      <PersonalContent {...PERSON} pair="x">
        <PersonalContent {...PERSON} pair="x" viewedAs="admin">
          {probe}
        </PersonalContent>
      </PersonalContent>,
    );
    turn({ person: HIDDEN, admin: HIDDEN });
    const move = vi.fn();
    read().runWhenShown(move);
    turn({ person: HIDDEN });
    expect(move).not.toHaveBeenCalled();

    turn({});

    expect(move.mock.calls).toEqual([[true]]);
  });

  it("外側の区画だけが隠れていても預かり、見えたら、預かった後だと伝えて行う", () => {
    const { probe, read } = focusProbe();
    const turn = showEach(
      <PersonalContent {...PERSON} pair="x">
        <PersonalContent {...PERSON} pair="x" viewedAs="admin">
          {probe}
        </PersonalContent>
      </PersonalContent>,
    );
    turn({ person: HIDDEN });
    const move = vi.fn();
    read().runWhenShown(move);
    expect(move).not.toHaveBeenCalled();

    turn({});

    expect(move.mock.calls).toEqual([[true]]);
  });

  it("外側の区画が預かっている間に内側の区画を捨てたら、外側が見えても行わない", () => {
    const { probe, read } = focusProbe();
    const turn = showEach(
      <PersonalContent {...PERSON} pair="x">
        <PersonalContent {...PERSON} pair="x" viewedAs="admin">
          {probe}
        </PersonalContent>
      </PersonalContent>,
    );
    turn({ person: HIDDEN });
    const move = vi.fn();
    read().runWhenShown(move);
    turn({ person: HIDDEN, admin: DISCARDED });

    turn({ admin: DISCARDED });

    expect(move).not.toHaveBeenCalled();
  });

  it("隠したためにフォーカスを失っていれば失う前の要素を、外へ移っていれば移った先を答える", () => {
    const { probe, read } = focusProbe();
    const { turn } = show({
      content: (
        <>
          {FIELD}
          {probe}
        </>
      ),
    });
    field("本文").focus();
    expect(read().readFocused()).toBe(field("本文"));

    turn(HIDDEN);
    field("本文").blur();
    expect(read().readFocused()).toBe(field("本文"));

    field("検索").focus();
    expect(read().readFocused()).toBe(field("検索"));
  });

  it("隠す前から中にフォーカスが無ければ、隠した後も、フォーカスが無いことを答える", () => {
    const { probe, read } = focusProbe();
    const { turn } = show({ content: probe });

    turn(HIDDEN);

    expect(read().readFocused()).toBe(document.body);
  });

  // ----- 捨てたとき -----
  it.each([
    { title: "見せていた", before: SHOWN },
    { title: "隠していた", before: HIDDEN },
  ])(
    "$title 中身を、開いていたダイアログごと外し、操作を止めたままにしない",
    async ({ before }) => {
      const { turn } = show({ content: OPEN_DIALOG });
      turn(before);
      turn(DISCARDED);

      expect(screen.queryByLabelText("理由")).toBeNull();
      expect(hiddenCount()).toBe(0);
      await userEvent.type(field("検索"), "abc");
      expect(field("検索")).toHaveValue("abc");
    },
  );
});

describe("useRecheckOnRefusal", () => {
  const FAILED = failedActionState({ formError: "送れません", kind: ErrorKind.UNAVAILABLE });

  /** 決まった結果を返す操作を、区画の中で包む。 */
  function wrap(result: ActionState<unknown>) {
    const action = vi.fn(() => Promise.resolve(result));
    const { wrapper, countRefusals } = createRefusalRegion();
    const hook = renderHook(() => useRecheckOnRefusal<ActionState<unknown>>(action), { wrapper });

    return { action, countRefusals, hook };
  }

  it.each([
    { title: "ログインの理由で断られた", result: REFUSED_FOR_VIEWER, times: 2 },
    { title: "ほかの理由で失敗した", result: FAILED, times: 0 },
    { title: "成立した", result: succeededActionState(null), times: 0 },
  ])(
    "$title結果を受けたら、そのまま返し、断られるたびに確かめさせる",
    async ({ result, times }) => {
      const { action, countRefusals, hook } = wrap(result);
      const previous = idleActionState();
      const formData = new FormData();

      expect(await hook.result.current(previous, formData)).toBe(result);
      expect(await hook.result.current(previous, formData)).toBe(result);

      expect(action).toHaveBeenCalledWith(previous, formData);
      expect(countRefusals()).toBe(times);
    },
  );

  it("描き直しても、返す操作は替わらない", () => {
    const { hook } = wrap(FAILED);
    const { current } = hook.result;
    hook.rerender();

    expect(hook.result.current).toBe(current);
  });
});

describe("useScreenRecheck", () => {
  it("区画に囲まれていない所からでも、呼ぶたびに、断られたことを 1 度だけ伝える", () => {
    const { screen: wrapper, countRefusals } = createRefusalRegion();
    const { result, rerender } = renderHook(useScreenRecheck, { wrapper });
    const { current: recheck } = result;
    expect(countRefusals()).toBe(0);

    recheck();
    expect(countRefusals()).toBe(1);
    rerender();
    expect(countRefusals()).toBe(1);
    expect(result.current).toBe(recheck);
  });

  it("見張りの無い画面では、呼んでも何も起きない", () => {
    const { result } = renderHook(useScreenRecheck);

    expect(() => result.current()).not.toThrow();
  });
});
