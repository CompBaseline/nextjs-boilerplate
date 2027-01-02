// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";
import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { SCREEN_VIEWER_HEADER } from "@/model/viewer";

import {
  type ResyncCause,
  STREAM_STOP_REASON,
  type StreamConnection,
  type StreamState,
} from "./connection";
import { toStreamCursor } from "./cursor";
import { openStream, type StreamDeps, type StreamSourceHandlers } from "./subscription";

/** 画面を開いた人の値。 */
const VIEWER = "person-reference-00001";
const TICKET_PATH = "/api/resource/stream-ticket";

const STREAM_URL = "https://api.example.test/v1/streams/s1?ticket=raw";

const schema = z.object({
  type: z.literal("message.created"),
  payload: z.object({ id: z.string() }),
});

type ParsedEvent = z.infer<typeof schema>;

function envelope(sequence: number, type = "message.created"): string {
  return JSON.stringify({
    eventId: `e${sequence}`,
    streamId: "s1",
    sequence: String(sequence),
    type,
    occurredAt: "2026-09-01T12:00:00Z",
    schemaVersion: 1,
    payload: { id: `m${sequence}` },
  });
}

function control(action: string, retryAfterMs?: number): string {
  return JSON.stringify({ action, reason: "SERVER_DRAINING", retryAfterMs });
}

/** 時計・乱数・待機・接続を手元で進められる購読を組み立てる。 */
function harness(
  options: {
    readonly cursor?: number | null;
    readonly connection?: StreamDeps["requestConnection"];
    readonly hidden?: boolean;
    readonly onState?: (state: StreamState) => void;
    readonly onEvents?: () => void;
  } = {},
) {
  const timers = new Map<
    number,
    { readonly run: () => void; readonly delayMs: number; readonly dueAt: number }
  >();
  const sources: { url: string; handlers: StreamSourceHandlers; closed: boolean }[] = [];
  const states: StreamState[] = [];
  const received: ParsedEvent[][] = [];
  const reached: string[] = [];
  /** 上へ伝えた順。 */
  const told: string[] = [];

  let nextTimerId = 1;
  let clock = 0;
  let hidden = options.hidden ?? false;
  const causes: ResyncCause[] = [];
  let refusals = 0;
  let visible: (() => void) | null = null;
  let watches = 0;

  const requestConnection = vi.fn<StreamDeps["requestConnection"]>(
    options.connection ?? (async () => ({ url: STREAM_URL, expiresAt: 10_000 })),
  );

  const subscription = openStream<ParsedEvent>({
    ticketPath: TICKET_PATH,
    viewer: VIEWER,
    cursor: options.cursor === null ? null : toStreamCursor(options.cursor ?? 0),
    schema,
    onEvents: (events, cursor) => {
      received.push([...events]);
      reached.push(cursor);
      told.push("events");
      options.onEvents?.();
    },
    onState: (state) => {
      states.push(state);
      told.push(state.kind);
      options.onState?.(state);
    },
    onResync: (cause) => {
      causes.push(cause);
      told.push("resync");
    },
    onRefused: () => {
      refusals += 1;
      told.push("refused");
    },
    deps: {
      requestConnection,
      createSource: (url, handlers) => {
        const source = { url, handlers, closed: false };

        sources.push(source);

        return {
          close: () => {
            source.closed = true;
          },
        };
      },
      setTimer: (run, delayMs) => {
        const id = nextTimerId;

        nextTimerId += 1;
        timers.set(id, { run, delayMs, dueAt: clock + delayMs });

        return () => {
          timers.delete(id);
        };
      },
      random: () => 0.5,
      now: () => clock,
      isHidden: () => hidden,
      onVisible: (listener) => {
        visible = listener;
        watches += 1;

        return () => {
          visible = null;
        };
      },
    },
  });

  return {
    subscription,
    requestConnection,
    sources,
    states,
    received,
    reached,
    told,
    resyncs: () => causes.length,
    causes: () => causes,
    refusals: () => refusals,
    /** 見えるのを待つ登録をした回数。 */
    watches: () => watches,
    latest: () => sources.at(-1),
    /** 溜まっている待機をすべて進める。待機が無ければ何もしない。 */
    runTimers: () => {
      for (const [id, timer] of [...timers]) {
        timers.delete(id);
        timer.run();
      }
    },
    /** 時計を進め、その間に明ける待機を、明ける順に動かす。 */
    advance: (ms: number) => {
      const until = clock + ms;

      for (;;) {
        const next = [...timers]
          .filter(([, { dueAt }]) => dueAt <= until)
          .sort(([, left], [, right]) => left.dueAt - right.dueAt)
          .at(0);

        if (next === undefined) {
          break;
        }

        const [id, timer] = next;

        timers.delete(id);
        clock = timer.dueAt;
        timer.run();
      }

      clock = until;
    },
    delays: () => [...timers.values()].map((timer) => timer.delayMs),
    hide: () => {
      hidden = true;
    },
    show: () => {
      hidden = false;
      visible?.();
    },
  };
}

/** 発券の往復（microtask）を消化する。 */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** ブラウザの `EventSource` の代わり。組み立てと登録された listener だけを覚える。 */
class FakeEventSource {
  static instances: FakeEventSource[] = [];

  readonly listeners = new Map<string, ((event: Event) => void)[]>();

  closed = false;

  readonly url: string;

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close(): void {
    this.closed = true;
  }

  emit(type: string, event: Event): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

/** 発券の中継が返す応答。 */
function ticketResponse(expiresAt = "2100-01-01T00:00:00.000Z"): Response {
  return new Response(JSON.stringify({ url: STREAM_URL, expiresAt }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  FakeEventSource.instances = [];
});

describe("openStream", () => {
  // ----- 繋ぎにいくとき -----
  it("開始位置を載せて繋ぐ", async () => {
    const stream = harness({ cursor: 4 });

    await settle();

    expect(stream.latest()?.url).toContain("after=4");
  });

  it("開始位置を持たないときは、発券が束ねた位置から始める", async () => {
    const stream = harness({ cursor: null });

    await settle();

    expect(stream.latest()?.url).not.toContain("after=");
  });

  it("繋がったことを状態として伝える", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();

    expect(stream.states.at(-1)).toEqual({ kind: "open" });
  });

  it("発券を待つあいだに位置が変わっても、接続を 2 本にしない", async () => {
    const pending: { release: ((connection: StreamConnection) => void) | null } = { release: null };
    const stream = harness({
      connection: () =>
        new Promise<StreamConnection>((resolve) => {
          pending.release = resolve;
        }),
    });

    await settle();
    stream.subscription.resume(toStreamCursor(9));
    pending.release?.({ url: STREAM_URL, expiresAt: 10_000 });
    await settle();

    expect(stream.requestConnection).toHaveBeenCalledTimes(1);
    expect(stream.sources).toHaveLength(1);
    expect(stream.latest()?.url).toContain("after=9");

    stream.subscription.close();
  });

  it.each([
    { title: "位置を持つ購読", cursor: 0 },
    { title: "位置を持たない購読", cursor: null },
  ])(
    "$titleは、接続を始める知らせの中で位置を変えても、その位置から開いた接続の知らせを受け取る",
    async ({ cursor }) => {
      const onConnecting = vi.fn();
      const stream = harness({
        cursor,
        onState: ({ kind }) => {
          if (kind === "connecting") onConnecting();
        },
      });
      onConnecting.mockImplementationOnce(() => stream.subscription.resume(toStreamCursor(9)));
      await settle();

      stream.latest()?.handlers.onOpen();

      expect(stream.sources).toHaveLength(1);
      expect(stream.latest()?.url).toContain("after=9");
      expect(stream.states.at(-1)).toEqual({ kind: "open" });
    },
  );

  it("接続を始める知らせの中で閉じたら、接続を開かない", async () => {
    const onConnecting = vi.fn();
    const stream = harness({
      onState: ({ kind }) => {
        if (kind === "connecting") onConnecting();
      },
    });
    onConnecting.mockImplementationOnce(() => stream.subscription.close());
    await settle();

    expect(stream.sources).toHaveLength(0);
  });

  it("発券を待つあいだに閉じたら、後から発券が届いても繋がない", async () => {
    const pending = Promise.withResolvers<StreamConnection>();
    const stream = harness({ connection: () => pending.promise });
    await settle();

    stream.subscription.close();
    pending.resolve({ url: STREAM_URL, expiresAt: 10_000 });
    await settle();

    expect(stream.sources).toHaveLength(0);
  });

  it.each([
    { title: "一時の不調", kind: ErrorKind.UNAVAILABLE },
    { title: "未ログイン", kind: ErrorKind.UNAUTHENTICATED },
  ])(
    "発券を待つあいだに閉じたら、後から$titleで落ちても、何も知らせず張り直さない",
    async ({ kind }) => {
      const pending = Promise.withResolvers<StreamConnection>();
      const stream = harness({ connection: () => pending.promise });
      await settle();
      const before = stream.states.length;

      stream.subscription.close();
      pending.reject(createAppError(kind));
      await settle();

      expect(stream.states).toHaveLength(before);
      expect(stream.delays()).toEqual([]);
    },
  );

  // ----- 繋がっているとき -----
  it("窓を閉じてから、整列した event を流す", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(2));
    stream.latest()?.handlers.onEvent(envelope(1));

    expect(stream.received).toEqual([]);
    expect(stream.delays()).toHaveLength(1);

    stream.runTimers();

    expect(stream.received.at(0)?.map((event) => event.payload.id)).toEqual(["m1", "m2"]);
    expect(stream.reached).toEqual(["2"]);
  });

  it("契約に無い種別の event を上へ流さない", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(1, "message.unknown"));
    stream.runTimers();

    expect(stream.received).toEqual([]);
  });

  it("封筒として読めない本文で購読を止めない", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent("{");
    stream.latest()?.handlers.onEvent(envelope(1));
    stream.runTimers();

    expect(stream.received.at(0)?.map((event) => event.payload.id)).toEqual(["m1"]);
  });

  it("読めない制御指示を無視する", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onControl("{");

    expect(stream.latest()?.closed).toBe(false);
  });

  // ----- 正本を取り直すとき -----
  it("窓を越えて遅れた event を見つけたら、正本の取り直しを求める", async () => {
    const stream = harness({ cursor: 5 });

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(3));

    expect(stream.resyncs()).toBe(1);
    expect(stream.latest()?.closed).toBe(true);
    expect(stream.states.at(-1)).toEqual({ kind: "reconnecting" });
  });

  it("取り直しで窓を捨てた後に窓が閉じても、上へは何も流れない", async () => {
    const stream = harness({ cursor: 5 });

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(6));
    stream.latest()?.handlers.onEvent(envelope(3));
    stream.subscription.resume(toStreamCursor(9));
    stream.runTimers();

    expect(stream.received).toEqual([]);
  });

  it("取り直しを待つあいだは張り直さない", async () => {
    const stream = harness({ cursor: 5 });

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(3));
    stream.runTimers();
    await settle();

    expect(stream.sources).toHaveLength(1);
  });

  it("取り直した位置で張り直す", async () => {
    const stream = harness({ cursor: 5 });

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(3));
    stream.subscription.resume(toStreamCursor(9));
    await settle();

    expect(stream.sources).toHaveLength(2);
    expect(stream.latest()?.url).toContain("after=9");
  });

  it("再同期の指示で、正本の取り直しを求める", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onControl(control("RESYNC"));

    expect(stream.resyncs()).toBe(1);
    expect(stream.latest()?.closed).toBe(true);
  });

  it("位置を持たない購読は、取り直しの合図を出した後も自分で張り直す", async () => {
    const stream = harness({ cursor: null });

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onControl(control("RESYNC"));
    stream.runTimers();
    await settle();

    expect(stream.resyncs()).toBe(1);
    expect(stream.sources).toHaveLength(2);
  });

  it("位置を持たない購読は、取り直しの合図の後、発券からやり直す", async () => {
    const stream = harness({ cursor: null });
    await settle();
    stream.latest()?.handlers.onOpen();

    stream.latest()?.handlers.onControl(control("RESYNC"));
    stream.runTimers();
    await settle();

    expect(stream.requestConnection).toHaveBeenCalledTimes(2);
  });

  it("位置を持たない購読は、張り直しに掴んでいた位置を持ち越さない", async () => {
    const stream = harness({ cursor: null });

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(7));
    stream.runTimers();
    stream.latest()?.handlers.onControl(control("RESYNC"));
    stream.runTimers();
    await settle();

    expect(stream.sources).toHaveLength(2);
    expect(stream.latest()?.url).toBe(STREAM_URL);
  });

  it("取り直しを待つあいだに重ねて遅れが届いても、求めるのは 1 度だけ", async () => {
    const stream = harness({ cursor: 5 });

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(3));
    stream.latest()?.handlers.onEvent(envelope(2));

    expect(stream.resyncs()).toBe(1);

    stream.subscription.close();
  });

  // ----- 張り直すとき -----
  it("続けて落ちるほど長く待ち、繋がったら最初の長さへ戻す", async () => {
    const stream = harness();
    await settle();

    stream.latest()?.handlers.onError();
    expect(stream.delays()).toEqual([750]);
    stream.runTimers();
    await settle();
    stream.latest()?.handlers.onError();
    expect(stream.delays()).toEqual([1_500]);
    stream.runTimers();
    await settle();

    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onError();

    expect(stream.delays()).toEqual([750]);
  });

  it("繋がる前に落ちたら、発券からやり直す", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onError();
    stream.runTimers();
    await settle();

    expect(stream.requestConnection).toHaveBeenCalledTimes(2);
  });

  it("繋がった後に落ちたら、期限の内側は同じ発券で張り直す", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onError();
    stream.runTimers();
    await settle();

    expect(stream.requestConnection).toHaveBeenCalledTimes(1);
    expect(stream.sources).toHaveLength(2);
  });

  it("期限の切れた発券では繋がず、取り直す", async () => {
    const stream = harness({ connection: async () => ({ url: STREAM_URL, expiresAt: -1 }) });

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onError();
    stream.runTimers();
    await settle();

    expect(stream.requestConnection).toHaveBeenCalledTimes(2);
  });

  it("流し終えた位置から張り直す", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(7));
    stream.runTimers();
    stream.latest()?.handlers.onError();
    stream.runTimers();
    await settle();

    expect(stream.latest()?.url).toContain("after=7");
  });

  it("発券が落ちただけなら、間を置いて張り直す", async () => {
    const stream = harness({
      connection: () => Promise.reject(createAppError(ErrorKind.UNAVAILABLE)),
    });

    await settle();

    expect(stream.states.at(-1)).toEqual({ kind: "reconnecting" });
    expect(stream.delays()).toHaveLength(1);
  });

  it("再認証の指示で、発券からやり直す", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onControl(control("REAUTHENTICATE"));
    stream.runTimers();
    await settle();

    expect(stream.requestConnection).toHaveBeenCalledTimes(2);
  });

  it("再接続の指示で、同じ発券のまま張り直す", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onControl(control("RECONNECT"));
    stream.runTimers();
    await settle();

    expect(stream.requestConnection).toHaveBeenCalledTimes(1);
    expect(stream.sources).toHaveLength(2);
  });

  it("待ってからの再接続の指示で、示された目安を散らして待つ", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onControl(control("RETRY_LATER", 4_000));

    expect(stream.delays()).toEqual([3_000]);
  });

  it.each([
    { target: "位置を持つ購読", cursor: 5 },
    { target: "位置を持たない購読", cursor: null },
  ])(
    "整列を待つ event があれば、$target は窓が閉じてから、流し終えた位置で張り直す",
    async ({ cursor }) => {
      const stream = harness({ cursor });

      await settle();
      stream.latest()?.handlers.onOpen();
      stream.latest()?.handlers.onEvent(envelope(6));
      stream.latest()?.handlers.onEvent(envelope(7));
      stream.latest()?.handlers.onControl(control("RETRY_LATER", 100));
      stream.advance(249);
      await settle();
      expect(stream.sources).toHaveLength(1);

      stream.advance(1);
      await settle();
      stream.latest()?.handlers.onOpen();

      expect(stream.sources).toHaveLength(2);
      expect(stream.latest()?.url).toContain("after=7");
      expect(stream.received).toEqual([
        [
          { type: "message.created", payload: { id: "m6" } },
          { type: "message.created", payload: { id: "m7" } },
        ],
      ]);
      expect(stream.resyncs()).toBe(0);
    },
  );

  it("窓が先に閉じたら、示された目安より長くは待たない", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(7));
    stream.advance(240);
    stream.latest()?.handlers.onControl(control("RETRY_LATER", 100));
    stream.advance(74);
    await settle();
    expect(stream.sources).toHaveLength(1);

    stream.advance(1);
    await settle();

    expect(stream.sources).toHaveLength(2);
    expect(stream.latest()?.url).toContain("after=7");
  });

  it("窓が閉じるのを待つ間に再開したら、接続を 2 本にしない", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(7));
    stream.latest()?.handlers.onControl(control("RETRY_LATER", 100));
    stream.advance(75);
    expect(stream.delays()).toEqual([250]);
    stream.subscription.resume(toStreamCursor(9));
    await settle();
    stream.advance(1_000);
    await settle();

    expect(stream.sources).toHaveLength(2);
    expect(stream.latest()?.url).toContain("after=9");
  });

  it.each([
    { how: "再開したら、再開した位置で 1 本だけ張る", act: "resume", urls: ["after=0", "after=9"] },
    { how: "閉じたら、張り直さない", act: "close", urls: ["after=0"] },
  ] as const)("窓を待った張り直しの前に、event を受け取った側が$how", async ({ act, urls }) => {
    const stream = harness({
      onEvents: () => {
        if (act === "close") {
          stream.subscription.close();
        } else {
          stream.subscription.resume(toStreamCursor(9));
        }
      },
    });

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(7));
    stream.latest()?.handlers.onControl(control("RETRY_LATER", 100));
    stream.advance(1_000);
    await settle();

    expect(stream.sources.map(({ url }) => url.split("&").at(-1))).toEqual(urls);
  });

  it("event を受け取った側が例外を投げても、窓を待った張り直しを始める", async () => {
    const stream = harness({
      onEvents: () => {
        throw new Error("描けません");
      },
    });

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(7));
    stream.latest()?.handlers.onControl(control("RETRY_LATER", 100));
    expect(() => stream.advance(250)).toThrow("描けません");
    await settle();

    expect(stream.sources).toHaveLength(2);
    expect(stream.latest()?.url).toContain("after=7");
  });

  it("世代の変わった接続から届いた制御指示は効かせない", async () => {
    const stream = harness();

    await settle();

    const stale = stream.latest();

    stream.subscription.resume(toStreamCursor(9));
    await settle();

    const fresh = stream.latest();

    stale?.handlers.onControl(control("STOP"));

    expect(stream.states.at(-1)?.kind).not.toBe("stopped");
    expect(fresh?.closed).toBe(false);

    stream.subscription.close();
  });

  it.each<{ title: string; notify: (handlers: StreamSourceHandlers | undefined) => void }>([
    { title: "繋がった知らせ", notify: (handlers) => handlers?.onOpen() },
    { title: "event", notify: (handlers) => handlers?.onEvent(envelope(10)) },
    { title: "落ちた知らせ", notify: (handlers) => handlers?.onError() },
    { title: "遅れた event", notify: (handlers) => handlers?.onEvent(envelope(3)) },
  ])("世代の変わった接続から届いた$titleは効かせない", async ({ notify }) => {
    const stream = harness({ cursor: 5 });
    await settle();
    const stale = stream.latest();
    stream.subscription.resume(toStreamCursor(9));
    await settle();
    stream.told.length = 0;

    notify(stale?.handlers);

    expect(stream.told).toEqual([]);
    expect(stream.delays()).toEqual([]);
    expect(stream.sources.map(({ closed }) => closed)).toEqual([true, false]);
  });

  it("閉じた接続から遅れて届いた知らせは、次の接続を待つ間も効かせない", async () => {
    const stream = harness();
    await settle();
    const closed = stream.latest();
    closed?.handlers.onOpen();
    closed?.handlers.onError();
    const before = stream.states.length;

    closed?.handlers.onError();
    closed?.handlers.onEvent(envelope(1));
    closed?.handlers.onControl(control("STOP"));

    expect(stream.delays()).toEqual([750]);
    expect(stream.states).toHaveLength(before);
  });

  it("世代の変わった接続から届いた event は、いまの接続の event に混ぜない", async () => {
    const stream = harness({ cursor: 5 });
    await settle();
    const stale = stream.latest();
    stream.subscription.resume(toStreamCursor(9));
    await settle();

    stale?.handlers.onEvent(envelope(10));
    stream.latest()?.handlers.onEvent(envelope(11));
    stream.runTimers();

    expect(stream.received.flat().map(({ payload }) => payload.id)).toEqual(["m11"]);
  });

  it.each([
    { how: "一時の失敗", error: ErrorKind.UNAVAILABLE },
    { how: "打ち切る失敗", error: ErrorKind.UNAUTHENTICATED },
  ])("発券の$howを知らせた先が、その場で再開しても、つなぐのは 1 本にする", async ({ error }) => {
    const requestConnection = vi
      .fn<StreamDeps["requestConnection"]>()
      .mockRejectedValueOnce(createAppError(error))
      .mockResolvedValue({ url: STREAM_URL, expiresAt: 10_000 });
    let isResumed = false;
    const stream = harness({
      connection: requestConnection,
      onState: ({ kind }) => {
        if (isResumed || kind === "connecting") return;

        isResumed = true;
        stream.subscription.resume(toStreamCursor(9));
      },
    });
    await settle();

    expect(stream.delays()).toEqual([]);
    expect(stream.sources).toHaveLength(1);
  });

  // ----- 整列の窓に残っているとき -----
  /** 開いた接続に 1 件が届き、窓がまだ閉じていない購読。 */
  async function buffering(cursor: number | null) {
    const stream = harness({ cursor });
    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(6));
    stream.told.length = 0;

    return stream;
  }

  it("打ち切りの指示では、止まったと伝えた後に、残っていた分を渡す", async () => {
    const stream = await buffering(5);

    stream.latest()?.handlers.onControl(control("STOP"));

    expect(stream.told).toEqual(["stopped"]);
    expect(stream.delays()).toEqual([250]);

    stream.runTimers();

    expect(stream.told).toEqual(["stopped", "events"]);
    expect(stream.reached).toEqual(["6"]);
    expect(stream.delays()).toEqual([]);
  });

  it("位置を持つ購読の取り直しの指示では、再接続中と伝えて求めた後に、残っていた分を渡す", async () => {
    const stream = await buffering(5);

    stream.latest()?.handlers.onControl(control("RESYNC"));

    expect(stream.told).toEqual(["reconnecting", "resync"]);
    expect(stream.delays()).toEqual([250]);

    stream.runTimers();

    expect(stream.told).toEqual(["reconnecting", "resync", "events"]);
    expect(stream.reached).toEqual(["6"]);
    expect(stream.delays()).toEqual([]);
  });

  it("位置を持たない購読の取り直しの指示では、残っていた分を捨てて、つなぎ直しを予約する", async () => {
    const stream = await buffering(null);
    stream.runTimers();
    stream.latest()?.handlers.onEvent(envelope(7));
    stream.told.length = 0;

    stream.latest()?.handlers.onControl(control("RESYNC"));

    expect(stream.told).toEqual(["reconnecting", "resync"]);
    expect(stream.delays()).toEqual([250, 750]);

    stream.runTimers();
    await settle();

    expect(stream.reached).toEqual(["6"]);
    expect(stream.requestConnection).toHaveBeenCalledTimes(2);
    expect(stream.sources).toHaveLength(2);
    expect(stream.latest()?.url).toBe(STREAM_URL);

    stream.latest()?.handlers.onOpen();

    expect(stream.causes()).toEqual(["required", "reconnected"]);
  });

  it("再開では、残っていた分を捨てて、すぐにつなぐ", async () => {
    const stream = await buffering(5);

    stream.subscription.resume(toStreamCursor(9));
    await settle();

    expect(stream.told).toEqual(["connecting"]);
    expect(stream.latest()?.url).toContain("after=9");
    expect(stream.delays()).toEqual([250]);

    stream.runTimers();

    expect(stream.received).toEqual([]);
  });

  it("閉じたら、残っていた分も、窓を閉じる予約も捨てる", async () => {
    const stream = await buffering(5);

    stream.subscription.close();

    expect(stream.delays()).toEqual([]);
    expect(stream.told).toEqual([]);
  });

  // ----- 再開したとき -----
  it("打ち切られた後の再開は、待たずにつなぐ", async () => {
    const stream = harness();
    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onControl(control("STOP"));

    stream.subscription.resume(toStreamCursor(9));
    await settle();

    expect(stream.states.at(-1)).toEqual({ kind: "connecting" });
    expect(stream.sources).toHaveLength(2);
    expect(stream.latest()?.url).toContain("after=9");
  });

  it("つなぎ直しを待つ間の再開は、予約を消してすぐにつなぎ、次の待ち時間も初回に戻す", async () => {
    const stream = harness();
    await settle();
    for (const expected of [750, 1_500]) {
      stream.latest()?.handlers.onError();
      expect(stream.delays()).toEqual([expected]);
      stream.runTimers();
      await settle();
    }
    stream.latest()?.handlers.onError();
    expect(stream.delays()).toEqual([3_000]);

    stream.subscription.resume(toStreamCursor(9));
    await settle();

    expect(stream.delays()).toEqual([]);
    expect(stream.sources).toHaveLength(4);

    stream.latest()?.handlers.onError();

    expect(stream.delays()).toEqual([750]);
  });

  // ----- 止まったとき -----
  it("発券が unauthenticated なら打ち切る", async () => {
    const stream = harness({
      connection: () => Promise.reject(createAppError(ErrorKind.UNAUTHENTICATED)),
    });

    await settle();

    expect(stream.states.at(-1)).toEqual({
      kind: "stopped",
      reason: STREAM_STOP_REASON.unauthenticated,
    });
  });

  it("発券が permission-denied なら打ち切る", async () => {
    const stream = harness({
      connection: () => Promise.reject(createAppError(ErrorKind.PERMISSION_DENIED)),
    });

    await settle();

    expect(stream.states.at(-1)).toEqual({
      kind: "stopped",
      reason: STREAM_STOP_REASON.permissionDenied,
    });
  });

  it("画面を開いた人が変わっていたら、張り直さずに打ち切る", async () => {
    const connection = vi.fn(() => Promise.reject(createAppError(ErrorKind.VIEWER_CHANGED)));
    const stream = harness({ connection });

    await settle();

    expect(stream.states.at(-1)).toEqual({
      kind: "stopped",
      reason: STREAM_STOP_REASON.viewerChanged,
    });
    expect(stream.delays()).toEqual([]);
    expect(connection).toHaveBeenCalledOnce();
    expect(stream.latest()).toBeUndefined();
  });

  it("再発券が、画面を開いた人が変わったことで断られたら、つなぎ直さずに打ち切る", async () => {
    const connection = vi
      .fn<StreamDeps["requestConnection"]>()
      .mockResolvedValueOnce({ url: STREAM_URL, expiresAt: -1 })
      .mockRejectedValue(createAppError(ErrorKind.VIEWER_CHANGED));
    const stream = harness({ connection });
    await settle();
    stream.latest()?.handlers.onOpen();

    stream.latest()?.handlers.onError();
    stream.runTimers();
    await settle();

    expect(stream.requestConnection.mock.calls).toEqual([
      [TICKET_PATH, VIEWER, expect.any(AbortSignal)],
      [TICKET_PATH, VIEWER, expect.any(AbortSignal)],
    ]);
    expect(stream.sources).toHaveLength(1);
    expect(stream.delays()).toEqual([]);
    expect(stream.states.at(-1)).toEqual({
      kind: "stopped",
      reason: STREAM_STOP_REASON.viewerChanged,
    });
  });

  it("購読する対象が無いなら打ち切る", async () => {
    const stream = harness({
      connection: () => Promise.reject(createAppError(ErrorKind.NOT_FOUND)),
    });

    await settle();

    expect(stream.states.at(-1)).toEqual({
      kind: "stopped",
      reason: STREAM_STOP_REASON.absent,
    });
  });

  it("打ち切りの指示で、自分から閉じて止まる", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onControl(control("STOP"));

    expect(stream.latest()?.closed).toBe(true);
    expect(stream.states.at(-1)).toEqual({
      kind: "stopped",
      reason: STREAM_STOP_REASON.server,
    });
  });

  it("打ち切った後は張り直さない", async () => {
    const stream = harness({
      connection: () => Promise.reject(createAppError(ErrorKind.UNAUTHENTICATED)),
    });

    await settle();
    stream.runTimers();
    await settle();

    expect(stream.requestConnection).toHaveBeenCalledTimes(1);
  });

  it("打ち切った後は、待機が明けても繋ぎにいかない", async () => {
    const stream = harness({
      connection: () => Promise.reject(createAppError(ErrorKind.PERMISSION_DENIED)),
    });

    await settle();
    stream.runTimers();
    await settle();

    expect(stream.sources).toHaveLength(0);
  });

  it("打ち切りの後に同じ接続から落下が届いても、張り直さない", async () => {
    const stream = harness();

    await settle();

    const source = stream.latest();

    source?.handlers.onOpen();
    source?.handlers.onControl(control("STOP"));
    source?.handlers.onError();

    expect(stream.states.at(-1)).toEqual({
      kind: "stopped",
      reason: STREAM_STOP_REASON.server,
    });
    expect(stream.delays()).toHaveLength(0);

    stream.subscription.close();
  });

  it("閉じた後に発券の失敗が返っても、状態を流さない", async () => {
    const pending: { reject: ((reason: unknown) => void) | null } = { reject: null };
    const stream = harness({
      connection: () =>
        new Promise<StreamConnection>((_resolve, reject) => {
          pending.reject = reject;
        }),
    });

    await settle();

    const before = stream.states.length;

    stream.subscription.close();
    pending.reject?.(createAppError(ErrorKind.UNAUTHENTICATED));
    await settle();

    expect(stream.states).toHaveLength(before);
  });

  // ----- 画面が見えていないとき -----
  it("画面が見えていないあいだは繋がない", async () => {
    const stream = harness({ hidden: true });

    await settle();

    expect(stream.requestConnection).not.toHaveBeenCalled();
  });

  it("見えた直後に接続開始の通知で閉じたら、発券を始めない", () => {
    const onConnecting = vi.fn();
    const stream = harness({
      hidden: true,
      onState: ({ kind }) => {
        if (kind === "connecting") onConnecting();
      },
    });
    onConnecting.mockImplementationOnce(() => stream.subscription.close());

    stream.show();

    expect(onConnecting).toHaveBeenCalledOnce();
    expect(stream.requestConnection).not.toHaveBeenCalled();
  });

  it("発券を待つあいだに隠れたら、見えるまで繋がず、その発券で繋ぐ", async () => {
    const pending = Promise.withResolvers<StreamConnection>();
    const stream = harness({ connection: () => pending.promise });
    await settle();
    stream.hide();
    pending.resolve({ url: STREAM_URL, expiresAt: 10_000 });
    await settle();
    expect(stream.sources).toHaveLength(0);

    stream.show();
    await settle();

    expect(stream.sources).toHaveLength(1);
    expect(stream.requestConnection).toHaveBeenCalledOnce();
  });

  it("見えるのを待つ間に再開しても、重ねて待たず、見えたらその位置で 1 本だけ繋ぐ", async () => {
    const stream = harness({ hidden: true });
    await settle();
    stream.subscription.resume(toStreamCursor(9));
    expect(stream.watches()).toBe(1);

    stream.show();
    await settle();

    expect(stream.sources).toHaveLength(1);
    expect(stream.latest()?.url).toContain("after=9");
  });

  it("見えたら繋ぐ", async () => {
    const stream = harness({ hidden: true });

    await settle();
    stream.show();
    await settle();

    expect(stream.requestConnection).toHaveBeenCalledTimes(1);
  });

  // ----- 位置を渡さずに張り直したとき -----
  it("1 件も受け取らずに落ちたら、つながり直した後に、正本の取り直しを 1 度だけ求める", async () => {
    const stream = harness({ cursor: null });
    await settle();
    stream.latest()?.handlers.onOpen();
    expect(stream.resyncs()).toBe(0);

    stream.latest()?.handlers.onError();
    stream.runTimers();
    await settle();
    expect(stream.resyncs()).toBe(0);
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onOpen();

    expect(stream.resyncs()).toBe(1);
  });

  it("見えるまで待ってからつながったときも、正本の取り直しを求める", async () => {
    const stream = harness({ cursor: null, hidden: true });
    await settle();
    stream.show();
    await settle();
    stream.latest()?.handlers.onOpen();

    expect(stream.resyncs()).toBe(1);
  });

  it("流し終えた位置から張り直したなら、正本の取り直しを求めない", async () => {
    const stream = harness({ cursor: null });
    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(7));
    stream.runTimers();
    stream.latest()?.handlers.onError();
    stream.runTimers();
    await settle();
    stream.latest()?.handlers.onOpen();

    expect(stream.latest()?.url).toContain("after=7");
    expect(stream.resyncs()).toBe(0);
  });

  // ----- 開く前に断られ続けたとき -----
  /** いまの接続を開く前に落とし、次の接続が始まるまで進める。 */
  async function refuse(stream: ReturnType<typeof harness>): Promise<void> {
    stream.latest()?.handlers.onError();
    stream.runTimers();
    await settle();
  }

  it("新しい発券で 3 回続けて断られたら知らせ、取り直しは求めずに張り直しを続ける", async () => {
    const stream = harness({ cursor: 4 });
    await settle();

    await refuse(stream);
    await refuse(stream);
    expect(stream.refusals()).toBe(0);
    await refuse(stream);

    expect(stream.refusals()).toBe(1);
    expect(stream.resyncs()).toBe(0);
    expect(stream.sources).toHaveLength(4);
    expect(stream.latest()?.url).toContain("after=4");
  });

  it("途中でつながったら、数え直す", async () => {
    const stream = harness();
    await settle();
    await refuse(stream);
    await refuse(stream);
    stream.latest()?.handlers.onOpen();
    await refuse(stream);

    await refuse(stream);
    await refuse(stream);
    await refuse(stream);
    expect(stream.refusals()).toBe(0);
    await refuse(stream);

    expect(stream.refusals()).toBe(1);
  });

  it("発券の失敗は数えない", async () => {
    const connection = vi.fn<StreamDeps["requestConnection"]>(async () => ({
      url: STREAM_URL,
      expiresAt: 10_000,
    }));
    const stream = harness({ connection });
    await settle();
    await refuse(stream);
    connection.mockRejectedValueOnce(createAppError(ErrorKind.UNAVAILABLE));
    await refuse(stream);
    stream.runTimers();
    await settle();
    expect(stream.sources).toHaveLength(3);
    expect(stream.refusals()).toBe(0);

    await refuse(stream);

    expect(stream.refusals()).toBe(1);
  });

  it("発券を待つ間に隠れても、見えてから初めて使う発券なら数える", async () => {
    const stream = harness();
    await settle();
    await refuse(stream);
    stream.latest()?.handlers.onError();
    stream.runTimers();
    stream.hide();
    await settle();
    expect(stream.sources).toHaveLength(2);
    stream.show();
    await settle();

    await refuse(stream);

    expect(stream.refusals()).toBe(1);
  });

  it("位置を持たない購読は、断られ続けたら掴んでいた位置を捨て、つながったら、つながり直したことを理由に添えて取り直しを求める", async () => {
    const stream = harness({ cursor: null });
    await settle();
    stream.latest()?.handlers.onOpen();
    stream.latest()?.handlers.onEvent(envelope(7));
    stream.runTimers();
    await refuse(stream);
    expect(stream.latest()?.url).toContain("after=7");

    await refuse(stream);
    await refuse(stream);
    await refuse(stream);
    await refuse(stream);
    expect(stream.refusals()).toBe(1);
    expect(stream.latest()?.url).toBe(STREAM_URL);
    stream.latest()?.handlers.onOpen();

    expect(stream.causes()).toEqual(["reconnected"]);
  });

  it("サーバーが指示した取り直しは、指示を理由に添えて求める", async () => {
    const stream = harness({ cursor: null });
    await settle();
    stream.latest()?.handlers.onOpen();

    stream.latest()?.handlers.onControl(control("RESYNC"));

    expect(stream.causes()).toEqual(["required"]);
  });

  // ----- 閉じた後 -----
  it("閉じたら接続も閉じる", async () => {
    const stream = harness();

    await settle();
    stream.subscription.close();

    expect(stream.latest()?.closed).toBe(true);
  });

  it("閉じた後は状態も event も流れない", async () => {
    const stream = harness();

    await settle();
    stream.latest()?.handlers.onOpen();

    const source = stream.latest();

    stream.subscription.close();
    source?.handlers.onEvent(envelope(1));
    stream.runTimers();

    const statesAfterClose = stream.states.length;

    source?.handlers.onOpen();

    expect(stream.received).toEqual([]);
    expect(stream.states).toHaveLength(statesAfterClose);
  });

  it("閉じた後に届いた遅延では、取り直しを求めない", async () => {
    const stream = harness({ cursor: 5 });

    await settle();
    stream.latest()?.handlers.onOpen();

    const source = stream.latest();

    stream.subscription.close();
    source?.handlers.onEvent(envelope(3));

    expect(stream.resyncs()).toBe(0);
  });

  it("閉じた後に接続が落ちても、張り直しを仕掛けない", async () => {
    const stream = harness();

    await settle();

    const source = stream.latest();

    stream.subscription.close();
    source?.handlers.onError();

    expect(stream.delays()).toEqual([]);
  });

  it("閉じた後の再開を受け付けない", async () => {
    const stream = harness();

    await settle();
    stream.subscription.close();
    stream.subscription.resume(toStreamCursor(3));
    await settle();

    expect(stream.sources).toHaveLength(1);
  });

  describe("道具を差し替えないとき", () => {
    /** 道具を差し替えずに購読を開く。ブラウザ側の既定がそのまま動く。 */
    function openWithBrowserDefaults(
      onEvents: (events: readonly ParsedEvent[]) => void = () => undefined,
      onState: (state: StreamState) => void = () => undefined,
      onRefused: () => void = () => undefined,
    ) {
      return openStream<ParsedEvent>({
        ticketPath: TICKET_PATH,
        viewer: VIEWER,
        cursor: toStreamCursor(4),
        schema,
        onEvents,
        onState,
        onResync: () => undefined,
        onRefused,
      });
    }

    it("発券が期限切れになるたびに打ち切り、3 回続くと知らせる", async () => {
      vi.useFakeTimers();
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const fetchImpl = vi
        .fn<typeof fetch>(() => new Promise(() => undefined))
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              globalThis.setTimeout(() => resolve(ticketResponse()), 31_000);
            }),
        )
        .mockImplementationOnce(() => new Promise(() => undefined))
        .mockImplementationOnce(() => new Promise(() => undefined))
        .mockResolvedValueOnce(ticketResponse());
      vi.stubGlobal("fetch", fetchImpl);
      vi.stubGlobal("EventSource", FakeEventSource);
      const refused = vi.fn();
      const subscription = openWithBrowserDefaults(undefined, undefined, refused);

      await vi.advanceTimersByTimeAsync(30_000);
      expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(750 + 59_999);
      expect(fetchImpl.mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
      expect(FakeEventSource.instances).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1 + 1_500 + 119_999);
      expect(refused).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(refused).toHaveBeenCalledOnce();
      expect(fetchImpl.mock.calls[2]?.[1]?.signal?.aborted).toBe(true);

      await vi.advanceTimersByTimeAsync(3_000);
      expect(FakeEventSource.instances).toHaveLength(1);
      subscription.close();
    });

    it("開かない接続を閉じて発券からやり直し、開いた接続には期限を適用しない", async () => {
      vi.useFakeTimers();
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const fetchImpl = vi.fn<typeof fetch>(async () => ticketResponse());
      vi.stubGlobal("fetch", fetchImpl);
      vi.stubGlobal("EventSource", FakeEventSource);
      const onState = vi.fn();
      const subscription = openWithBrowserDefaults(undefined, onState);

      await vi.advanceTimersByTimeAsync(29_999);
      const first = FakeEventSource.instances[0];
      expect(first?.closed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(first?.closed).toBe(true);
      expect(onState).toHaveBeenLastCalledWith({ kind: "reconnecting" });
      first?.emit("open", new Event("open"));
      expect(onState).toHaveBeenLastCalledWith({ kind: "reconnecting" });

      await vi.advanceTimersByTimeAsync(750);
      const second = FakeEventSource.instances[1];
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      second?.emit("open", new Event("open"));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(second?.closed).toBe(false);
      expect(onState).toHaveBeenLastCalledWith({ kind: "open" });
      subscription.close();
    });

    it("3 回目の期限切れで張り直しを知らせた直後に閉じたら、受信停止を知らせない", async () => {
      vi.useFakeTimers();
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const fetchImpl = vi.fn<typeof fetch>(() => new Promise(() => undefined));
      vi.stubGlobal("fetch", fetchImpl);
      const refused = vi.fn();
      let reconnects = 0;
      const subscription = openWithBrowserDefaults(
        undefined,
        ({ kind }) => {
          if (kind !== "reconnecting") return;

          reconnects += 1;
          if (reconnects === 3) subscription.close();
        },
        refused,
      );

      await vi.advanceTimersByTimeAsync(30_000 + 750 + 60_000 + 1_500 + 120_000 + 3_000);

      expect(reconnects).toBe(3);
      expect(refused).not.toHaveBeenCalled();
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    });

    it("購読を閉じると待機中の発券を取り消し、張り直さない", async () => {
      vi.useFakeTimers();
      const fetchImpl = vi.fn<typeof fetch>(() => new Promise(() => undefined));
      vi.stubGlobal("fetch", fetchImpl);
      vi.stubGlobal("EventSource", FakeEventSource);
      const onState = vi.fn();
      const subscription = openWithBrowserDefaults(undefined, onState);

      subscription.close();
      expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(fetchImpl).toHaveBeenCalledOnce();
      expect(onState.mock.calls).toEqual([[{ kind: "connecting" }]]);
    });

    it("発券の中継を POST で叩き、返った URL へ開始位置を載せて繋ぐ", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => ticketResponse());

      vi.stubGlobal("fetch", fetchImpl);
      vi.stubGlobal("EventSource", FakeEventSource);

      const subscription = openWithBrowserDefaults();

      await settle();

      expect(fetchImpl.mock.calls[0]?.[0]).toBe(TICKET_PATH);
      expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
      expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get(SCREEN_VIEWER_HEADER)).toBe(
        VIEWER,
      );
      expect(FakeEventSource.instances[0]?.url).toContain("after=4");

      subscription.close();
    });

    it("期限が日時として読めない発券では繋がず、張り直しを待つ", async () => {
      vi.stubGlobal("fetch", async () => ticketResponse("invalid"));
      vi.stubGlobal("EventSource", FakeEventSource);

      const states: StreamState[] = [];
      const subscription = openStream<ParsedEvent>({
        ticketPath: TICKET_PATH,
        viewer: VIEWER,
        cursor: toStreamCursor(4),
        schema,
        onEvents: () => undefined,
        onState: (state) => states.push(state),
        onResync: () => undefined,
        onRefused: () => undefined,
      });

      await settle();

      expect(FakeEventSource.instances).toHaveLength(0);
      expect(states.at(-1)).toEqual({ kind: "reconnecting" });

      subscription.close();
    });

    it("届いた本文を整列して上へ流す", async () => {
      vi.stubGlobal("fetch", async () => ticketResponse());
      vi.stubGlobal("EventSource", FakeEventSource);

      const received: ParsedEvent[][] = [];
      const subscription = openWithBrowserDefaults((events) => received.push([...events]));

      await settle();

      const source = FakeEventSource.instances[0];

      source?.emit("open", new Event("open"));
      source?.emit("message", new MessageEvent("message", { data: envelope(5) }));

      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(received.at(0)).toHaveLength(1);

      subscription.close();
    });

    it("1 件だけ届いても、250 ミリ秒たつまでは渡さない", async () => {
      vi.stubGlobal("fetch", async () => ticketResponse());
      vi.stubGlobal("EventSource", FakeEventSource);
      const received: ParsedEvent[][] = [];
      const subscription = openWithBrowserDefaults((events) => received.push([...events]));
      await settle();
      const source = FakeEventSource.instances[0];
      source?.emit("open", new Event("open"));
      vi.useFakeTimers();

      source?.emit("message", new MessageEvent("message", { data: envelope(5) }));
      vi.advanceTimersByTime(249);

      expect(received).toEqual([]);

      vi.advanceTimersByTime(1);

      expect(received).toHaveLength(1);

      subscription.close();
    });

    it("本文を持たない event を上へ流さない", async () => {
      vi.stubGlobal("fetch", async () => ticketResponse());
      vi.stubGlobal("EventSource", FakeEventSource);

      const received: ParsedEvent[][] = [];
      const subscription = openWithBrowserDefaults((events) => received.push([...events]));

      await settle();

      const source = FakeEventSource.instances[0];

      source?.emit("open", new Event("open"));
      source?.emit("message", new Event("message"));

      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(received).toEqual([]);

      subscription.close();
    });

    it("制御指示を読み、打ち切りの指示で自分から閉じる", async () => {
      vi.stubGlobal("fetch", async () => ticketResponse());
      vi.stubGlobal("EventSource", FakeEventSource);

      const subscription = openWithBrowserDefaults();

      await settle();

      const source = FakeEventSource.instances[0];

      source?.emit("open", new Event("open"));
      source?.emit("control", new MessageEvent("control", { data: control("STOP") }));

      expect(source?.closed).toBe(true);

      subscription.close();
    });

    it("開いたことと、落ちたことを、購読の状態へ伝える", async () => {
      vi.stubGlobal("fetch", async () => ticketResponse());
      vi.stubGlobal("EventSource", FakeEventSource);
      const states: string[] = [];
      const subscription = openWithBrowserDefaults(undefined, ({ kind }) => states.push(kind));
      await settle();
      const source = FakeEventSource.instances[0];
      states.length = 0;

      source?.emit("open", new Event("open"));
      source?.emit("error", new Event("error"));

      expect(states).toEqual(["open", "reconnecting"]);

      subscription.close();
    });

    it("接続が落ちたら、その接続を閉じる", async () => {
      vi.stubGlobal("fetch", async () => ticketResponse());
      vi.stubGlobal("EventSource", FakeEventSource);

      const subscription = openWithBrowserDefaults();

      await settle();

      const source = FakeEventSource.instances[0];

      source?.emit("error", new Event("error"));

      expect(source?.closed).toBe(true);

      subscription.close();
    });

    it("画面が見えていないあいだは繋がず、見えたら繋ぐ", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => ticketResponse());

      vi.stubGlobal("fetch", fetchImpl);
      vi.stubGlobal("EventSource", FakeEventSource);

      const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
      const subscription = openWithBrowserDefaults();

      await settle();

      expect(fetchImpl).not.toHaveBeenCalled();

      hidden.mockReturnValue(false);
      document.dispatchEvent(new Event("visibilitychange"));
      await settle();

      expect(fetchImpl).toHaveBeenCalledOnce();

      subscription.close();
    });

    it("見えないまま通知が来ても繋ぎにいかない", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => ticketResponse());

      vi.stubGlobal("fetch", fetchImpl);
      vi.stubGlobal("EventSource", FakeEventSource);
      vi.spyOn(document, "hidden", "get").mockReturnValue(true);

      const subscription = openWithBrowserDefaults();

      await settle();
      document.dispatchEvent(new Event("visibilitychange"));
      await settle();

      expect(fetchImpl).not.toHaveBeenCalled();

      subscription.close();
    });

    it("閉じた後は、待機も可視性の登録も残さない", async () => {
      vi.stubGlobal("fetch", async () => ticketResponse());
      vi.stubGlobal("EventSource", FakeEventSource);

      const removeEventListener = vi.spyOn(document, "removeEventListener");
      const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
      const subscription = openWithBrowserDefaults();

      await settle();
      subscription.close();
      hidden.mockReturnValue(false);
      document.dispatchEvent(new Event("visibilitychange"));

      expect(removeEventListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    });
  });
});
