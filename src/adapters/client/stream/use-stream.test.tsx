// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";

import type { ViewerGate, ViewerHearing } from "@/model/viewer";

import type { StreamState } from "./connection";
import type { OpenStreamOptions } from "./subscription";

const { openStream, close, resume } = vi.hoisted(() => ({
  openStream: vi.fn(),
  close: vi.fn(),
  resume: vi.fn(),
}));

vi.mock("./subscription", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./subscription")>()),
  openStream,
}));

import { toStreamCursor } from "./cursor";
import { useStream } from "./use-stream";

const schema = z.object({ type: z.literal("message.created") });

type Event = z.infer<typeof schema>;

let opened: OpenStreamOptions<Event> | undefined;

const EVENT: Event = { type: "message.created" };

/** ためる上限と同じ数の event。 */
const MANY: readonly Event[] = Array.from({ length: 200 }, () => EVENT);

/** 訊いたらその場で本人と答える口。 */
const OPEN_GATE: ViewerGate = {
  isShown: true,
  hear: ({ onAsked, onConfirmed }) => ({
    ask: () => {
      onAsked(1);
      onConfirmed(1);
    },
    refuse: () => undefined,
    look: () => undefined,
    stop: () => undefined,
  }),
};

/** 答えを後から渡せる口。 */
function heldGate() {
  const hearings: ViewerHearing[] = [];
  const ask = vi.fn();
  const refuse = vi.fn();
  const look = vi.fn();
  const stop = vi.fn();
  const hear = (hearing: ViewerHearing) => {
    hearings.push(hearing);

    return { ask, refuse, look, stop };
  };

  return {
    hearings,
    ask,
    refuse,
    look,
    stop,
    shown: { isShown: true, hear },
    hidden: { isShown: false, hear },
  };
}

/** タブが前にあるかを替えて知らせる。 */
function turnTab(state: DocumentVisibilityState): void {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  act(() => void document.dispatchEvent(new globalThis.Event("visibilitychange")));
}

function ignoreEvents(): void {}

function Probe({
  enabled = true,
  gate = OPEN_GATE,
  cursor = 3,
  onEvents = ignoreEvents,
  onResync = ignoreEvents,
  isRetaking = false,
  viewer = VIEWER,
}: {
  enabled?: boolean;
  gate?: ViewerGate;
  cursor?: number | null;
  onEvents?: (events: readonly Event[]) => void;
  onResync?: () => void;
  isRetaking?: boolean;
  viewer?: string;
}) {
  const {
    state,
    isRefused,
    retake,
    resume: resumeAt,
  } = useStream<Event>({
    ticketPath: "/api/resource/stream-ticket",
    viewer,
    gate,
    initialCursor: cursor === null ? null : toStreamCursor(cursor),
    schema,
    onEvents,
    onResync,
    isRetaking,
    enabled,
  });

  const resumeAtNine = useCallback(() => {
    resumeAt(toStreamCursor(9));
  }, [resumeAt]);

  return (
    <button data-refused={isRefused} onClick={resumeAtNine} onDoubleClick={retake} type="button">
      {state.kind}
    </button>
  );
}

/** 購読する条件を指定しない呼び出し。既定で購読が始まる。 */
function DefaultProbe() {
  const { state } = useStream<Event>({
    ticketPath: "/api/resource/stream-ticket",
    viewer: VIEWER,
    gate: OPEN_GATE,
    initialCursor: toStreamCursor(1),
    schema,
    onEvents: ignoreEvents,
    onResync: ignoreEvents,
    isRetaking: false,
  });

  return <p>{state.kind}</p>;
}

beforeEach(() => {
  vi.clearAllMocks();
  opened = undefined;
  openStream.mockImplementation((options: OpenStreamOptions<Event>) => {
    opened = options;

    return { close, resume };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** 画面を開いた人の値。 */
const VIEWER = "person-reference-00001";

describe("useStream", () => {
  it("開始位置と、画面を開いた人の値を渡して購読を開く", () => {
    render(<Probe cursor={5} />);

    expect(opened).toMatchObject({ cursor: "5", viewer: VIEWER });
  });

  it("条件を指定しなければ購読する", () => {
    render(<DefaultProbe />);

    expect(openStream).toHaveBeenCalledOnce();
  });

  it("購読する条件が揃うまで開かない", () => {
    render(<Probe enabled={false} />);

    expect(openStream).not.toHaveBeenCalled();
  });

  it("条件が揃った時点で購読を開く", () => {
    const { rerender } = render(<Probe enabled={false} />);

    rerender(<Probe enabled />);

    expect(openStream).toHaveBeenCalledOnce();
  });

  it("描画し直しても購読を張り直さない", () => {
    const { rerender } = render(<Probe onEvents={ignoreEvents} />);

    rerender(<Probe onEvents={ignoreEvents} />);

    expect(openStream).toHaveBeenCalledTimes(1);
  });

  it("画面を離れたら閉じる", () => {
    render(<Probe />).unmount();

    expect(close).toHaveBeenCalledOnce();
  });

  it("最新の受け取り手へ流す", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Probe onEvents={first} />);

    rerender(<Probe onEvents={second} />);
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
    expect(openStream).toHaveBeenCalledOnce();
  });

  it("取り直しの求めを、最新の受け取り手へ渡す", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Probe onResync={first} />);

    rerender(<Probe onResync={second} />);
    act(() => opened?.onResync("required"));

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
    expect(openStream).toHaveBeenCalledOnce();
  });

  it("購読の状態を画面へ返す", () => {
    render(<Probe />);

    act(() => opened?.onState({ kind: "open" } satisfies StreamState));

    expect(screen.getByRole("button")).toHaveTextContent("open");
  });

  it("開く前は繋ぎにいっている状態を返す", () => {
    render(<Probe />);

    expect(screen.getByRole("button")).toHaveTextContent("connecting");
  });

  it("取り直した位置を購読へ渡す", async () => {
    const user = userEvent.setup();

    render(<Probe />);
    await user.click(screen.getByRole("button"));

    expect(resume).toHaveBeenCalledWith("9");
  });

  it("購読が開く前の取り直しでも、開くときはその位置から始める", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Probe enabled={false} />);

    await user.click(screen.getByRole("button"));
    rerender(<Probe enabled />);

    expect(resume).not.toHaveBeenCalled();
    expect(opened?.cursor).toBe("9");
  });

  // ----- 届いた物を確かめるとき -----
  it("届いた物は、届いた後に訊いた答えを得てから、まとめて渡す", () => {
    const { ask, hearings, shown } = heldGate();
    const onEvents = vi.fn();
    render(<Probe gate={shown} onEvents={onEvents} />);

    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    hearings[0]?.onAsked(1);
    expect(ask).toHaveBeenCalledOnce();
    expect(onEvents).not.toHaveBeenCalled();

    act(() => hearings[0]?.onConfirmed(1));

    expect(onEvents).toHaveBeenCalledExactlyOnceWith([EVENT], false);
  });

  it("答えを待つ間に届いた物では重ねて訊かず、ログインの印だけを読み直す", () => {
    const { hearings, ask, look, shown } = heldGate();
    render(<Probe gate={shown} />);
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    hearings[0]?.onAsked(1);
    look.mockClear();

    act(() => opened?.onEvents([EVENT], toStreamCursor(5)));

    expect(ask).toHaveBeenCalledOnce();
    expect(look).toHaveBeenCalledOnce();
  });

  it.each([
    {
      title: "つながり直したら",
      recover: () => {
        opened?.onState({ kind: "reconnecting" });
        opened?.onState({ kind: "open" });
      },
    },
    {
      title: "回線が戻ったら",
      recover: () => void window.dispatchEvent(new globalThis.Event("online")),
    },
  ])("$title、答えの得られなかった分をもう一度訊き、本人と分かれば渡す", ({ recover }) => {
    const { hearings, ask, shown } = heldGate();
    const onEvents = vi.fn();
    render(<Probe gate={shown} onEvents={onEvents} />);
    act(recover);
    expect(ask).not.toHaveBeenCalled();

    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    hearings[0]?.onAsked(1);
    act(recover);
    expect(ask).toHaveBeenCalledOnce();

    hearings[0]?.onDropped(1);
    act(recover);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(onEvents).not.toHaveBeenCalled();

    hearings[0]?.onAsked(2);
    act(() => hearings[0]?.onConfirmed(2));

    expect(onEvents).toHaveBeenCalledExactlyOnceWith([EVENT], false);
  });

  it.each([
    {
      title: "つながり直したら",
      recover: () => opened?.onState({ kind: "open" }),
    },
    {
      title: "回線が戻ったら",
      recover: () => void window.dispatchEvent(new globalThis.Event("online")),
    },
    {
      title: "新着が届いたら",
      recover: () => opened?.onEvents([EVENT], toStreamCursor(5)),
    },
  ])("$title、期限を過ぎた照会を終えてから、残っている分を訊き直す", ({ recover }) => {
    const { hearings, ask, look, shown } = heldGate();
    render(<Probe gate={shown} />);
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    hearings[0]?.onAsked(1);
    look.mockImplementation(() => hearings[0]?.onDropped(1));

    act(recover);

    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("読み直しから始まった照会が、いま届いた新着も確かめる。重ねて訊かない", () => {
    const { hearings, ask, look, shown } = heldGate();
    const onEvents = vi.fn();
    render(<Probe gate={shown} onEvents={onEvents} />);
    look.mockImplementationOnce(() => hearings[0]?.onAsked(1));

    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    expect(ask).not.toHaveBeenCalled();
    act(() => hearings[0]?.onConfirmed(1));

    expect(onEvents).toHaveBeenCalledExactlyOnceWith([EVENT], false);
    expect(ask).not.toHaveBeenCalled();
  });

  it("取り直しの求めの答えが得られなかったときも、回線が戻ったら訊き直す。外れた後は訊かない", () => {
    const { hearings, ask, shown } = heldGate();
    const onResync = vi.fn();
    const { unmount } = render(<Probe gate={shown} onResync={onResync} />);
    act(() => opened?.onResync("required"));
    hearings[0]?.onAsked(1);
    hearings[0]?.onDropped(1);

    window.dispatchEvent(new globalThis.Event("online"));
    expect(ask).toHaveBeenCalledTimes(2);

    unmount();
    window.dispatchEvent(new globalThis.Event("online"));

    expect(ask).toHaveBeenCalledTimes(2);
    expect(onResync).not.toHaveBeenCalled();
  });

  it("取り直した位置で再開したら、前にためた物は渡さない", async () => {
    const { hearings, shown } = heldGate();
    const onEvents = vi.fn();
    render(<Probe gate={shown} onEvents={onEvents} />);
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    hearings[0]?.onAsked(1);

    await userEvent.click(screen.getByRole("button"));
    hearings[0]?.onConfirmed(1);

    expect(onEvents).not.toHaveBeenCalled();
  });

  it("取り直しの求めも、求めが届いた後に訊いた答えを得てから渡す", () => {
    const { hearings, shown } = heldGate();
    const onResync = vi.fn();
    render(<Probe gate={shown} onResync={onResync} />);
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    hearings[0]?.onAsked(1);
    act(() => opened?.onResync("required"));

    act(() => hearings[0]?.onConfirmed(1));
    expect(onResync).not.toHaveBeenCalled();

    hearings[0]?.onAsked(2);
    act(() => hearings[0]?.onConfirmed(2));

    expect(onResync).toHaveBeenCalledOnce();
  });

  it("答えを待つ間に届いた物は、次の答えまで渡さず、届いた順に渡す", () => {
    const { hearings, shown } = heldGate();
    const onEvents = vi.fn();
    const later: Event[] = [{ ...EVENT }, { ...EVENT }];
    render(<Probe gate={shown} onEvents={onEvents} />);
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    hearings[0]?.onAsked(1);
    act(() => opened?.onEvents(later.slice(0, 1), toStreamCursor(5)));
    act(() => opened?.onEvents(later.slice(1), toStreamCursor(6)));

    act(() => hearings[0]?.onConfirmed(1));
    expect(onEvents).toHaveBeenCalledExactlyOnceWith([EVENT], false);

    hearings[0]?.onAsked(2);
    act(() => hearings[0]?.onConfirmed(2));

    expect(onEvents).toHaveBeenCalledTimes(2);
    const received = onEvents.mock.calls.slice(1).flatMap(([events]) => events);
    expect(received).toHaveLength(2);
    expect(received[0]).toBe(later[0]);
    expect(received[1]).toBe(later[1]);
  });

  it("1 度の答えでまとめて渡したら、最後の位置から開き直す", () => {
    const { hearings, hidden, shown } = heldGate();
    const { rerender } = render(<Probe gate={shown} />);
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    act(() => opened?.onEvents([EVENT], toStreamCursor(5)));
    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));

    turnTab("hidden");
    rerender(<Probe gate={hidden} />);
    rerender(<Probe gate={shown} />);

    expect(openStream).toHaveBeenCalledTimes(2);
    expect(opened?.cursor).toBe("5");
  });

  // ----- ためる上限を越えたとき -----
  it("位置を持つ購読は、越える前の分を渡し、その位置からつなぎ直す", () => {
    const { hearings, shown } = heldGate();
    const onEvents = vi.fn();
    const onResync = vi.fn();
    render(<Probe gate={shown} onEvents={onEvents} onResync={onResync} />);
    act(() => opened?.onEvents(MANY, toStreamCursor(203)));
    act(() => opened?.onEvents([EVENT], toStreamCursor(204)));
    expect(resume).not.toHaveBeenCalled();

    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));

    expect(onEvents).toHaveBeenCalledExactlyOnceWith(MANY, false);
    expect(resume).toHaveBeenCalledExactlyOnceWith("203");
    expect(onResync).not.toHaveBeenCalled();
  });

  it("位置を持たない購読は、正本を取り直す", () => {
    const { hearings, shown } = heldGate();
    const onEvents = vi.fn();
    const onResync = vi.fn();
    render(<Probe cursor={null} gate={shown} onEvents={onEvents} onResync={onResync} />);
    act(() => opened?.onEvents(MANY, toStreamCursor(203)));
    act(() => opened?.onEvents([EVENT], toStreamCursor(204)));
    expect(onResync).not.toHaveBeenCalled();

    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));

    expect(onEvents).toHaveBeenCalledExactlyOnceWith(MANY, true);
    expect(onResync).toHaveBeenCalledOnce();
    expect(resume).not.toHaveBeenCalled();
  });

  it("越えた後に取り直しを求められたら、位置を持つ購読も、つなぎ直さずに正本を取り直す", () => {
    const { hearings, shown } = heldGate();
    const onEvents = vi.fn();
    const onResync = vi.fn();
    render(<Probe gate={shown} onEvents={onEvents} onResync={onResync} />);
    act(() => opened?.onEvents(MANY, toStreamCursor(203)));
    act(() => opened?.onEvents([EVENT], toStreamCursor(204)));
    act(() => opened?.onResync("required"));

    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));

    expect(onEvents).toHaveBeenCalledExactlyOnceWith(MANY, true);
    expect(onResync).toHaveBeenCalledOnce();
    expect(resume).not.toHaveBeenCalled();
  });

  // ----- 中身が見えないとき、タブが裏にあるとき -----
  it("中身が一度も見えていない間は購読せず、見えたら開く", () => {
    const { hidden, shown } = heldGate();
    const { rerender } = render(<Probe gate={hidden} />);
    expect(openStream).not.toHaveBeenCalled();

    rerender(<Probe gate={shown} />);

    expect(openStream).toHaveBeenCalledOnce();
  });

  it("中身が見えなくなっても閉じず、届いた物は渡さずにため、本人と分かったら渡す", () => {
    const { hearings, hidden, shown } = heldGate();
    const onEvents = vi.fn();
    const { rerender } = render(<Probe gate={shown} onEvents={onEvents} />);

    rerender(<Probe gate={hidden} onEvents={onEvents} />);
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    expect(close).not.toHaveBeenCalled();
    expect(onEvents).not.toHaveBeenCalled();

    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));
    rerender(<Probe gate={shown} onEvents={onEvents} />);

    expect(onEvents).toHaveBeenCalledExactlyOnceWith([EVENT], false);
    expect(openStream).toHaveBeenCalledOnce();
  });

  it("タブが裏に回っても閉じず、届いた物も取り直しの求めも渡さず、前に出た後の答えで渡す", () => {
    const { hearings, shown } = heldGate();
    const onEvents = vi.fn();
    const onResync = vi.fn();
    render(<Probe gate={shown} onEvents={onEvents} onResync={onResync} />);
    act(() => opened?.onState({ kind: "open" }));

    turnTab("hidden");
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    act(() => opened?.onResync("required"));
    turnTab("visible");
    expect(onEvents).not.toHaveBeenCalled();
    expect(onResync).not.toHaveBeenCalled();
    expect(screen.getByRole("button")).toHaveTextContent("open");

    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));

    expect(onEvents).toHaveBeenCalledExactlyOnceWith([EVENT], true);
    expect(onResync).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(openStream).toHaveBeenCalledOnce();
  });

  it("中身が捨てられたら、ためた物を渡さずに、すぐ閉じる", () => {
    const { hearings, shown, stop } = heldGate();
    const onEvents = vi.fn();
    const { unmount } = render(<Probe gate={shown} onEvents={onEvents} />);
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    hearings[0]?.onAsked(1);

    unmount();
    expect(close).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();

    hearings[0]?.onDropped(1);

    expect(onEvents).not.toHaveBeenCalled();
  });

  it("裏にある間に中身が見えなくなったら閉じ、また見えるまで開かず、渡し終えた位置から開き直す", () => {
    const { hearings, hidden, shown } = heldGate();
    const onEvents = vi.fn();
    const { rerender } = render(<Probe gate={shown} onEvents={onEvents} />);
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));

    turnTab("hidden");
    act(() => opened?.onEvents([EVENT], toStreamCursor(5)));
    rerender(<Probe gate={hidden} onEvents={onEvents} />);
    expect(close).toHaveBeenCalledOnce();

    turnTab("visible");
    expect(openStream).toHaveBeenCalledOnce();

    rerender(<Probe gate={shown} onEvents={onEvents} />);

    expect(openStream).toHaveBeenCalledTimes(2);
    expect(opened?.cursor).toBe("4");
    expect(onEvents).toHaveBeenCalledOnce();
  });

  it("ためている間に接続が張り直されても、ためた物と後から届いた物を、1 度ずつ順に渡す", () => {
    const { hearings, shown } = heldGate();
    const onEvents = vi.fn<(events: readonly Event[]) => void>();
    const events = [10, 11, 12].map((at) => ({ at, event: { ...EVENT } }));
    render(<Probe gate={shown} onEvents={onEvents} />);
    const arrive = (at: number) => {
      const found = events.filter((each) => each.at === at).map(({ event }) => event);
      act(() => opened?.onEvents(found, toStreamCursor(at)));
    };
    const askAs = (askId: number) => hearings[0]?.onAsked(askId);
    const confirm = (askId: number) => act(() => hearings[0]?.onConfirmed(askId));
    const received = () =>
      onEvents.mock.calls
        .flatMap(([passed]) => passed)
        .map((passed) => events.find(({ event }) => event === passed)?.at);
    arrive(10);
    askAs(1);
    confirm(1);
    expect(received()).toEqual([10]);

    arrive(11);
    askAs(2);
    act(() => opened?.onState({ kind: "reconnecting" }));
    act(() => opened?.onState({ kind: "open" }));
    arrive(12);
    confirm(2);
    expect(received()).toEqual([10, 11]);

    askAs(3);
    confirm(3);

    expect(received()).toEqual([10, 11, 12]);
    expect(resume).not.toHaveBeenCalled();
    expect(openStream).toHaveBeenCalledOnce();
  });

  it.each(["unauthenticated", "permission-denied", "viewer-changed"] as const)(
    "%s で打ち切られたら、届いた物が無くても、断られたことを 1 度だけ伝え、本人と分かっても張り直さない",
    (reason) => {
      const { refuse, hearings, shown } = heldGate();
      render(<Probe gate={shown} />);

      act(() => opened?.onState({ kind: "stopped", reason }));
      hearings[0]?.onAsked(1);
      act(() => hearings[0]?.onConfirmed(1));

      expect(refuse).toHaveBeenCalledOnce();
      expect(resume).not.toHaveBeenCalled();
      expect(screen.getByRole("button")).toHaveTextContent("stopped");
      expect(openStream).toHaveBeenCalledOnce();
    },
  );

  it("受け取りが失敗したら、まだ確かめていない物の位置までは進めず、取り直しもしない", () => {
    const { hearings, shown } = heldGate();
    const onResync = vi.fn();
    const onEvents = vi.fn(() => {
      throw new Error("受け取れません。");
    });
    const { rerender } = render(<Probe gate={shown} onEvents={onEvents} onResync={onResync} />);
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    act(() => opened?.onResync("required"));
    hearings[0]?.onAsked(1);
    act(() => opened?.onEvents([EVENT], toStreamCursor(5)));

    expect(() => act(() => hearings[0]?.onConfirmed(1))).toThrow("受け取れません。");
    rerender(<Probe enabled={false} gate={shown} onEvents={onEvents} onResync={onResync} />);
    rerender(<Probe gate={shown} onEvents={onEvents} onResync={onResync} />);

    expect(onEvents).toHaveBeenCalledOnce();
    expect(onResync).not.toHaveBeenCalled();
    expect(opened).toMatchObject({ cursor: "4" });
  });

  it("打ち切られる前にためた物は、本人と分かってから渡す", () => {
    const { hearings, shown } = heldGate();
    const onEvents = vi.fn();
    render(<Probe gate={shown} onEvents={onEvents} />);
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));

    act(() => opened?.onState({ kind: "stopped", reason: "server" }));

    expect(onEvents).not.toHaveBeenCalled();

    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));

    expect(onEvents).toHaveBeenCalledExactlyOnceWith([EVENT], false);
  });

  it("打ち切られた後に、ためきれなかった分を埋めるつなぎ直しは、また打ち切られても繰り返さない", () => {
    const { refuse, hearings, shown } = heldGate();
    render(<Probe gate={shown} />);
    act(() => opened?.onEvents(MANY, toStreamCursor(203)));
    act(() => opened?.onEvents([EVENT], toStreamCursor(204)));

    act(() => opened?.onState({ kind: "stopped", reason: "viewer-changed" }));
    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));
    expect(resume).toHaveBeenCalledExactlyOnceWith("203");

    act(() => opened?.onState({ kind: "stopped", reason: "viewer-changed" }));
    hearings[0]?.onAsked(2);
    act(() => hearings[0]?.onConfirmed(2));

    expect(refuse).toHaveBeenCalledTimes(2);
    expect(resume).toHaveBeenCalledOnce();
    expect(openStream).toHaveBeenCalledOnce();
  });

  it.each<{ title: string; state: StreamState }>([
    { title: "つなぎにいっている間", state: { kind: "connecting" } },
    { title: "通信が切れて、つなぎ直している間", state: { kind: "reconnecting" } },
    { title: "対象が無くて打ち切られたとき", state: { kind: "stopped", reason: "absent" } },
    { title: "サーバーが打ち切ったとき", state: { kind: "stopped", reason: "server" } },
  ])("$titleは、いまの人を訊かない", ({ state }) => {
    const { ask, refuse, look, shown } = heldGate();
    render(<Probe gate={shown} />);

    act(() => opened?.onState(state));

    expect(ask).not.toHaveBeenCalled();
    expect(refuse).not.toHaveBeenCalled();
    expect(look).not.toHaveBeenCalled();
  });

  it("サーバーで描くときは、つながずに、最初の状態を描く", () => {
    const html = renderToStaticMarkup(<Probe />);

    expect(html).toContain("connecting");
    expect(openStream).not.toHaveBeenCalled();
  });

  // ----- 位置を持たない購読 -----
  it("初めから見えていなければ、見えてつながった後に、正本を 1 度だけ取り直す", () => {
    const onResync = vi.fn();
    const hidden = { ...OPEN_GATE, isShown: false };
    const { rerender } = render(<Probe cursor={null} gate={hidden} onResync={onResync} />);
    rerender(<Probe cursor={null} onResync={onResync} />);
    expect(onResync).not.toHaveBeenCalled();

    act(() => opened?.onState({ kind: "open" }));

    expect(onResync).toHaveBeenCalledOnce();
  });

  it.each([
    { title: "描いた印の分からない中身", gate: OPEN_GATE },
    { title: "描いた印の分かる中身", gate: { ...OPEN_GATE, renderId: "1" } },
  ])("$title で閉じていた間の分は、つながり直した後に、正本を 1 度だけ取り直す", ({ gate }) => {
    const hidden = { ...gate, isShown: false };
    const onResync = vi.fn();
    const { rerender } = render(<Probe cursor={null} gate={gate} onResync={onResync} />);
    act(() => opened?.onState({ kind: "open" }));
    expect(onResync).not.toHaveBeenCalled();

    turnTab("hidden");
    rerender(<Probe cursor={null} gate={hidden} onResync={onResync} />);
    turnTab("visible");
    rerender(<Probe cursor={null} gate={gate} onResync={onResync} />);
    act(() => opened?.onState({ kind: "connecting" }));
    expect(onResync).not.toHaveBeenCalled();

    act(() => opened?.onState({ kind: "open" }));
    act(() => opened?.onState({ kind: "open" }));

    expect(onResync).toHaveBeenCalledOnce();
  });

  it.each([
    { title: "描いた印の分からない中身", renderId: undefined },
    { title: "描いた印の分かる中身", renderId: "1" },
  ])("$title で、つながり直した後の取り直しは、本人と分かるまで求めない", ({ renderId }) => {
    const { hearings, ask, hidden, shown } = heldGate();
    const onResync = vi.fn();
    const draw = (gate: ViewerGate) => (
      <Probe
        cursor={null}
        gate={renderId === undefined ? gate : { ...gate, renderId }}
        onResync={onResync}
      />
    );
    const { rerender } = render(draw(shown));
    turnTab("hidden");
    rerender(draw(hidden));
    turnTab("visible");
    rerender(draw(shown));
    expect(ask).not.toHaveBeenCalled();

    act(() => opened?.onState({ kind: "open" }));
    expect(ask).toHaveBeenCalledOnce();
    expect(onResync).not.toHaveBeenCalled();

    const hearing = hearings.at(-1);
    hearing?.onAsked(1);
    act(() => hearing?.onDropped(1));
    expect(onResync).not.toHaveBeenCalled();

    hearing?.onAsked(2);
    act(() => hearing?.onConfirmed(2));

    expect(onResync).toHaveBeenCalledOnce();
  });

  it("つながり直した知らせに取り直しの求めが続いても、正本を 1 度だけ取り直す", () => {
    const { hearings, ask, hidden, shown } = heldGate();
    const onResync = vi.fn();
    const { rerender } = render(<Probe cursor={null} gate={shown} onResync={onResync} />);
    turnTab("hidden");
    rerender(<Probe cursor={null} gate={hidden} onResync={onResync} />);
    turnTab("visible");
    rerender(<Probe cursor={null} gate={shown} onResync={onResync} />);

    act(() => opened?.onState({ kind: "open" }));
    hearings.at(-1)?.onAsked(1);
    act(() => opened?.onResync("required"));
    act(() => hearings.at(-1)?.onConfirmed(1));

    expect(ask).toHaveBeenCalledOnce();
    expect(onResync).toHaveBeenCalledOnce();
  });

  it("正本が届くまでは、本人と分かるたびに取り直し、届いたらやめる", () => {
    const { hearings, shown } = heldGate();
    const onResync = vi.fn();
    const draw = (renderId: string) => (
      <Probe cursor={null} gate={{ ...shown, renderId }} onResync={onResync} />
    );
    const confirm = (askId: number) => {
      hearings[0]?.onAsked(askId);
      act(() => hearings[0]?.onConfirmed(askId));
    };
    const { rerender } = render(draw("1"));
    act(() => opened?.onResync("required"));
    confirm(1);
    expect(onResync).toHaveBeenCalledTimes(1);

    rerender(draw("1"));
    confirm(2);
    expect(onResync).toHaveBeenCalledTimes(2);

    rerender(draw("2"));
    confirm(3);

    expect(onResync).toHaveBeenCalledTimes(2);
  });

  it("正本が届く前に新着を確かめたら、同じ答えで取り直すことを添えて渡す", () => {
    const { hearings, shown } = heldGate();
    const onEvents = vi.fn();
    const onResync = vi.fn();
    render(
      <Probe
        cursor={null}
        gate={{ ...shown, renderId: "1" }}
        onEvents={onEvents}
        onResync={onResync}
      />,
    );
    act(() => opened?.onResync("required"));
    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));

    hearings[0]?.onAsked(2);
    act(() => hearings[0]?.onConfirmed(2));

    expect(onEvents).toHaveBeenCalledExactlyOnceWith([EVENT], true);
    expect(onResync).toHaveBeenCalledTimes(2);
  });

  it("取り直している間に、また求めが届いても、1 つの答えで重ねて取り直さない", () => {
    const { hearings, shown } = heldGate();
    const onResync = vi.fn();
    render(<Probe cursor={null} gate={{ ...shown, renderId: "1" }} onResync={onResync} />);
    for (const askId of [1, 2]) {
      act(() => opened?.onResync("required"));
      hearings[0]?.onAsked(askId);
      act(() => hearings[0]?.onConfirmed(askId));
    }

    expect(onResync).toHaveBeenCalledTimes(2);
  });

  it("描いた印の分からない中身では、取り直しを 1 度だけ求める", () => {
    const { hearings, shown } = heldGate();
    const onResync = vi.fn();
    render(<Probe cursor={null} gate={shown} onResync={onResync} />);
    act(() => opened?.onResync("required"));
    for (const askId of [1, 2]) {
      hearings[0]?.onAsked(askId);
      act(() => hearings[0]?.onConfirmed(askId));
    }

    expect(onResync).toHaveBeenCalledOnce();
  });

  it("受け取った後に開き直しても、位置を渡さない", () => {
    const hidden = { ...OPEN_GATE, isShown: false };
    const { rerender } = render(<Probe cursor={null} />);
    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));

    turnTab("hidden");
    rerender(<Probe cursor={null} gate={hidden} />);
    rerender(<Probe cursor={null} />);

    expect(openStream).toHaveBeenCalledTimes(2);
    expect(opened?.cursor).toBeNull();
  });

  it("取り直しの求めを挟んで届いた新着も、1 度にまとめて順に渡してから取り直す", () => {
    const { hearings, shown } = heldGate();
    const order: string[] = [];
    const earlier: Event = { ...EVENT };
    const later: Event = { ...EVENT };
    const onEvents = vi.fn((_events: readonly Event[]) => void order.push("新着"));
    const onResync = () => void order.push("取り直し");
    render(<Probe cursor={null} gate={shown} onEvents={onEvents} onResync={onResync} />);
    act(() => {
      opened?.onEvents([earlier], toStreamCursor(4));
      opened?.onResync("required");
      opened?.onEvents([later], toStreamCursor(5));
    });

    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));

    expect(order).toEqual(["新着", "取り直し"]);
    expect(onEvents.mock.calls[0]?.[0][0]).toBe(earlier);
    expect(onEvents.mock.calls[0]?.[0][1]).toBe(later);
  });

  it("1 度の答えで確かめた取り直しの求めは、いくつ残っていても 1 度にまとめる", () => {
    const { hearings, shown } = heldGate();
    const onEvents = vi.fn();
    const onResync = vi.fn();
    render(<Probe cursor={null} gate={shown} onEvents={onEvents} onResync={onResync} />);
    act(() => {
      opened?.onResync("required");
      opened?.onEvents([EVENT], toStreamCursor(4));
      opened?.onResync("required");
    });

    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));

    expect(onEvents).toHaveBeenCalledExactlyOnceWith([EVENT], true);
    expect(onResync).toHaveBeenCalledOnce();
  });

  it("位置の無い購読は、取り直しの求めと、ためきれなかった分を、1 度の取り直しで埋める", () => {
    const { hearings, shown } = heldGate();
    const onEvents = vi.fn();
    const onResync = vi.fn();
    render(<Probe cursor={null} gate={shown} onEvents={onEvents} onResync={onResync} />);
    act(() => {
      opened?.onResync("required");
      opened?.onEvents(MANY, toStreamCursor(4));
      opened?.onEvents([EVENT], toStreamCursor(5));
    });

    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));

    expect(onEvents).toHaveBeenCalledExactlyOnceWith(MANY, true);
    expect(onResync).toHaveBeenCalledOnce();
    expect(resume).not.toHaveBeenCalled();
  });

  it("位置を持つ購読が断られ続けたら伝え、再開しただけでは戻さず、つながったら戻す", async () => {
    render(<Probe />);
    const probe = screen.getByRole("button");
    expect(probe).toHaveAttribute("data-refused", "false");

    act(() => opened?.onRefused());
    expect(probe).toHaveAttribute("data-refused", "true");
    await userEvent.click(probe);
    act(() => opened?.onState({ kind: "connecting" }));
    expect(probe).toHaveAttribute("data-refused", "true");
    act(() => opened?.onState({ kind: "open" }));

    expect(probe).toHaveAttribute("data-refused", "false");
  });

  // ----- 位置を持たない購読が断られ続けたとき -----
  /** 断られ続けたことを伝えている購読を描く。 */
  function renderRefused({ gate = OPEN_GATE }: { gate?: ViewerGate } = {}) {
    const onEvents = vi.fn();
    const onResync = vi.fn();
    let renderId = 0;
    type Drawing = { isShown?: boolean; isRetaking?: boolean; viewer?: string };
    const draw = ({ isShown = true, isRetaking = false, viewer = VIEWER }: Drawing = {}) => {
      renderId += 1;

      return (
        <Probe
          cursor={null}
          gate={{ ...gate, isShown, renderId: String(renderId) }}
          isRetaking={isRetaking}
          onEvents={onEvents}
          onResync={onResync}
          viewer={viewer}
        />
      );
    };
    const { rerender } = render(draw());
    act(() => opened?.onRefused());
    const redraw = (drawing?: Drawing) => rerender(draw(drawing));

    return {
      onEvents,
      onResync,
      redraw,
      /** 位置を引き継いでつながる。 */
      open: () => act(() => opened?.onState({ kind: "open" })),
      /** 位置を引き継げずにつながる。 */
      connect: () =>
        act(() => {
          opened?.onState({ kind: "open" });
          opened?.onResync("reconnected");
        }),
      drop: () => act(() => opened?.onState({ kind: "reconnecting" })),
      /** 閉じてから、また見えるようにする。 */
      reopen: () => {
        turnTab("hidden");
        redraw({ isShown: false });
        turnTab("visible");
        redraw();
      },
      press: () => act(() => void fireEvent.doubleClick(screen.getByRole("button"))),
      isRefused: () => screen.getByRole("button").getAttribute("data-refused") === "true",
    };
  }

  it("つながった後に押した取り直しが終わるまで伝え、終わったらやめる", () => {
    const { connect, isRefused, onResync, press, redraw } = renderRefused();
    connect();
    redraw();
    expect(isRefused()).toBe(true);

    press();
    expect(isRefused()).toBe(true);
    redraw({ isRetaking: true });
    expect(isRefused()).toBe(true);
    redraw();

    expect(isRefused()).toBe(false);
    expect(onResync).toHaveBeenCalledOnce();
  });

  it("つながる前に押した取り直しが、つながった後に終わっても、伝え続ける", () => {
    const { connect, isRefused, press, redraw } = renderRefused();
    press();
    redraw({ isRetaking: true });
    connect();

    redraw();

    expect(isRefused()).toBe(true);
  });

  it("押した取り直しの途中で、位置を引き継げずにつながり直したら、その分が終わっても伝え続ける", () => {
    const { connect, drop, isRefused, press, redraw } = renderRefused();
    connect();
    press();
    redraw({ isRetaking: true });
    drop();
    connect();

    redraw();

    expect(isRefused()).toBe(true);
  });

  it("押した取り直しの途中で切れても、位置を引き継いでつながり直したら、終わったときにやめる", () => {
    const { connect, drop, isRefused, onResync, open, press, redraw } = renderRefused();
    connect();
    press();
    redraw({ isRetaking: true });
    drop();
    open();
    redraw();
    expect(isRefused()).toBe(false);

    drop();
    open();

    expect(onResync).toHaveBeenCalledOnce();
  });

  it.each([
    { title: "位置を引き継げたら、そこでやめる", isAnchored: true },
    { title: "位置を引き継げなければ、取り直さずに伝え続ける", isAnchored: false },
  ])("切れている間に押した取り直しが終わったら伝え続け、つながり直して$title", ({ isAnchored }) => {
    const { connect, drop, isRefused, onResync, open, press, redraw } = renderRefused();
    connect();
    press();
    redraw({ isRetaking: true });
    drop();
    redraw();
    expect(isRefused()).toBe(true);

    if (isAnchored) open();
    else connect();

    expect(isRefused()).toBe(!isAnchored);
    expect(onResync).toHaveBeenCalledOnce();
  });

  it("押した取り直しが閉じている間に終わったら、また開いてつながっても、取り直さずに伝え続ける", () => {
    const { connect, isRefused, onResync, open, press, redraw, reopen } = renderRefused();
    connect();
    press();
    redraw({ isRetaking: true });
    turnTab("hidden");
    redraw({ isShown: false, isRetaking: true });
    reopen();
    expect(isRefused()).toBe(true);

    open();

    expect(isRefused()).toBe(true);
    expect(onResync).toHaveBeenCalledOnce();
  });

  it("押した取り直しが閉じるのと同時に終わったら、伝えるのをやめ、また開いてつながったときに取り直す", () => {
    const { connect, isRefused, onResync, open, press, redraw, reopen } = renderRefused();
    connect();
    press();
    redraw({ isRetaking: true });
    reopen();
    expect(isRefused()).toBe(false);

    open();

    expect(isRefused()).toBe(false);
    expect(onResync).toHaveBeenCalledTimes(2);
  });

  it("取り直している間に重ねて求めても、終わったら伝えるのをやめる", () => {
    const { connect, isRefused, onResync, press, redraw } = renderRefused();
    connect();
    press();
    redraw({ isRetaking: true });
    press();
    expect(onResync).toHaveBeenCalledTimes(2);

    redraw();

    expect(isRefused()).toBe(false);
  });

  it("断られ始める前のつながり直しを後から確かめても、伝え続け、押した取り直しが終わったらやめる", () => {
    const { hearings, ask, shown } = heldGate();
    const onResync = vi.fn();
    const draw = (isRetaking: boolean) => (
      <Probe cursor={null} gate={shown} isRetaking={isRetaking} onResync={onResync} />
    );
    const { rerender } = render(draw(false));
    const probe = screen.getByRole("button");
    act(() => {
      opened?.onState({ kind: "open" });
      opened?.onResync("reconnected");
    });
    expect(ask).toHaveBeenCalledOnce();
    hearings[0]?.onAsked(1);
    act(() => opened?.onRefused());
    act(() => {
      opened?.onState({ kind: "open" });
      opened?.onResync("reconnected");
    });

    act(() => hearings[0]?.onConfirmed(1));
    expect(onResync).toHaveBeenCalledOnce();
    expect(probe).toHaveAttribute("data-refused", "true");
    act(() => void fireEvent.doubleClick(probe));
    rerender(draw(true));
    rerender(draw(false));

    expect(onResync).toHaveBeenCalledTimes(2);
    expect(probe).toHaveAttribute("data-refused", "false");
  });

  it("本人かの答えが押した後に届いても、重ねて取り直さず、終わったらやめる", () => {
    const { hearings, shown } = heldGate();
    const { connect, isRefused, onResync, press, redraw } = renderRefused({ gate: shown });
    connect();
    hearings[0]?.onAsked(1);
    press();
    redraw({ isRetaking: true });
    act(() => hearings[0]?.onConfirmed(1));

    redraw();

    expect(onResync).toHaveBeenCalledOnce();
    expect(isRefused()).toBe(false);
  });

  it("伝えている間は、つながり直しても、閉じてまた見えても、取り直さない", () => {
    const { connect, drop, isRefused, onResync, open, reopen } = renderRefused();
    connect();
    drop();
    connect();
    reopen();
    open();

    expect(openStream).toHaveBeenCalledTimes(2);
    expect(onResync).not.toHaveBeenCalled();
    expect(isRefused()).toBe(true);
  });

  it("伝え終えた後は、位置を引き継げずにつながり直したら取り直す", () => {
    const { connect, drop, onResync, press, redraw } = renderRefused();
    connect();
    press();
    redraw({ isRetaking: true });
    redraw();
    drop();

    connect();

    expect(onResync).toHaveBeenCalledTimes(2);
  });

  it.each([
    { title: "サーバーの指示", events: 0, arrive: () => opened?.onResync("required") },
    {
      title: "ためきれなかった分",
      events: 1,
      arrive: () => {
        opened?.onEvents(MANY, toStreamCursor(4));
        opened?.onEvents([EVENT], toStreamCursor(5));
      },
    },
  ])("伝えている間も、$title では 1 度だけ取り直し、終わっても伝え続ける", ({ arrive, events }) => {
    const { hearings, shown } = heldGate();
    const { connect, isRefused, onEvents, onResync, redraw } = renderRefused({ gate: shown });
    connect();
    act(arrive);
    for (const askId of [1, 2]) {
      hearings[0]?.onAsked(askId);
      act(() => hearings[0]?.onConfirmed(askId));
    }
    expect(onEvents).toHaveBeenCalledTimes(events);
    expect(onResync).toHaveBeenCalledOnce();

    redraw({ isRetaking: true });
    redraw();

    expect(isRefused()).toBe(true);
  });

  it("伝えている間に届いた新着は、取り直しを任せずに渡し、描き直されても伝え続ける", () => {
    const { connect, isRefused, onEvents, onResync, redraw } = renderRefused();
    connect();

    act(() => opened?.onEvents([EVENT], toStreamCursor(4)));
    redraw({ isRetaking: true });
    redraw();

    expect(onEvents).toHaveBeenCalledExactlyOnceWith([EVENT], false);
    expect(onResync).not.toHaveBeenCalled();
    expect(isRefused()).toBe(true);
  });

  it("前に求めた取り直しが届いていなくても、断られ続けた後は、本人と分かっただけでは求め直さない", () => {
    const { hearings, shown } = heldGate();
    const onResync = vi.fn();
    render(<Probe cursor={null} gate={{ ...shown, renderId: "1" }} onResync={onResync} />);
    act(() => opened?.onResync("required"));
    hearings[0]?.onAsked(1);
    act(() => hearings[0]?.onConfirmed(1));
    act(() => opened?.onRefused());

    hearings[0]?.onAsked(2);
    act(() => hearings[0]?.onConfirmed(2));

    expect(onResync).toHaveBeenCalledOnce();
  });

  it("人が替わったら、断られ続けたことを持ち越さない", () => {
    const { connect, isRefused, press, redraw } = renderRefused();
    connect();
    press();

    redraw({ viewer: `${VIEWER}-2`, isRetaking: true });

    expect(isRefused()).toBe(false);
  });

  it("位置を持つ購読は、つながり直しても正本を取り直さない", () => {
    const { hidden, shown } = heldGate();
    const onResync = vi.fn();
    const { rerender } = render(<Probe gate={hidden} onResync={onResync} />);
    rerender(<Probe gate={shown} onResync={onResync} />);

    act(() => opened?.onState({ kind: "open" }));

    expect(onResync).not.toHaveBeenCalled();
  });
});
