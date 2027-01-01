import { describe, expect, it } from "vitest";

import { ErrorKind } from "@/errors/error-kind";

import {
  type ConnectionEvent,
  decideConnection,
  isCurrentSource,
  STREAM_STOP_REASON,
  type StreamConnection,
  startConnection,
} from "./connection";
import { STREAM_ORIGIN, toStreamCursor } from "./cursor";
import { CONTROL_ACTION, type ControlEvent } from "./envelope";

const CONNECTION: StreamConnection = {
  url: "https://api.example.test/v1/streams/s1?ticket=raw",
  expiresAt: 100,
};

const START = { kind: "start", isHidden: false, now: 0 } as const;
const ISSUED: ConnectionEvent = { kind: "issued", connection: CONNECTION, isHidden: false };
const ANNOUNCED: ConnectionEvent = { kind: "announced", connection: CONNECTION };
const OPENED: ConnectionEvent = { kind: "opened", generation: 1 };

function directed(
  action: ControlEvent["action"],
  retryAfterMs?: number,
  generation = 1,
): ConnectionEvent {
  return {
    kind: "directed",
    generation,
    control: { action, reason: "SERVER_DRAINING", retryAfterMs },
  };
}

/** 出来事を順に当て、最後の出来事で決まったことを返す。 */
function lastOf(isPositioned: boolean, events: readonly ConnectionEvent[]) {
  return events.reduce<ReturnType<typeof decideConnection>>(
    ({ state }, event) => decideConnection(state, event),
    { state: startConnection(isPositioned), acts: [] },
  );
}

/** 開いた接続を 1 本持つまでの出来事。 */
const LIVE = [START, ISSUED, ANNOUNCED, OPENED] as const;

/** 新しい発券での接続が、`generation` の番号で始まり、開く前に落ちるまでの出来事。 */
function failing(generation: number): readonly ConnectionEvent[] {
  return [START, ISSUED, ANNOUNCED, { kind: "lost", generation }];
}

describe("startConnection", () => {
  it.each([true, false])(
    "開始位置を持つか（%s）を、そのまま最初の接続へ渡すかにする",
    (isPositioned) => {
      expect(startConnection(isPositioned)).toMatchObject({
        isPositioned,
        isAnchored: isPositioned,
        ticket: null,
        isClosed: false,
      });
    },
  );
});

describe("isCurrentSource", () => {
  it("いまの接続の番号だけを受け取る", () => {
    const { state } = lastOf(true, LIVE);

    expect(isCurrentSource(state, 1)).toBe(true);
    expect(isCurrentSource(state, 0)).toBe(false);
  });

  it("閉じた後は、いまの接続の番号でも受け取らない", () => {
    const { state } = lastOf(true, [...LIVE, { kind: "closed" }]);

    expect(isCurrentSource(state, 1)).toBe(false);
  });
});

describe("decideConnection", () => {
  // ----- 始めるとき -----
  it("口を持たなければ発券する", () => {
    const { state, acts } = lastOf(true, [START]);

    expect(acts).toEqual([{ kind: "notify", state: { kind: "connecting" } }, { kind: "issue" }]);
    expect(state.isStarting).toBe(true);
  });

  it("画面が見えていなければ、見えるまで待つ", () => {
    const { state, acts } = lastOf(true, [{ ...START, isHidden: true }]);

    expect(acts).toEqual([{ kind: "start-when-visible" }]);
    expect(state).toMatchObject({ isDelayed: true, isStarting: false });
  });

  it("発券を待つ間は、2 本目を始めない", () => {
    expect(lastOf(true, [START, START]).acts).toEqual([]);
  });

  it.each([
    { now: 99, act: "announce" },
    { now: 100, act: "issue" },
  ])("口の期限が 100 で、時刻が $now なら $act する", ({ now, act }) => {
    const { acts } = lastOf(true, [...LIVE, { kind: "lost", generation: 1 }, { ...START, now }]);

    expect(acts).toContainEqual(expect.objectContaining({ kind: act }));
  });

  it.each([true, false])(
    "つなぐことを知らせ終えたら、いまの番号と、開始位置を渡すか（%s）を添えて開く",
    (isAnchored) => {
      const { state, acts } = lastOf(isAnchored, [START, ISSUED, ANNOUNCED]);

      expect(acts).toEqual([{ kind: "open", url: CONNECTION.url, generation: 1, isAnchored }]);
      expect(state.isStarting).toBe(false);
    },
  );

  it("発券できたら、前の接続を捨てて知らせ、開くまで 2 本目を始めない", () => {
    const { state, acts } = lastOf(true, [START, ISSUED]);

    expect(acts).toEqual([{ kind: "close-source" }, { kind: "announce", connection: CONNECTION }]);
    expect(decideConnection(state, START)).toEqual({ state, acts: [] });
  });

  it("知らせた先がその場で再開したら、再開した後の番号と位置で開く", () => {
    const { acts } = lastOf(false, [
      START,
      ISSUED,
      { kind: "resumed", cursor: toStreamCursor(9) },
      START,
      ANNOUNCED,
    ]);

    expect(acts).toEqual([{ kind: "open", url: CONNECTION.url, generation: 2, isAnchored: true }]);
  });

  it("発券を待つ間に隠れたら、見えるまで待ち、見えたらその発券でつなぐ", () => {
    const { state, acts } = lastOf(true, [START, { ...ISSUED, isHidden: true }]);

    expect(acts).toEqual([{ kind: "start-when-visible" }]);
    expect(state).toMatchObject({ isDelayed: true, isStarting: false });
    expect(decideConnection(state, START).acts).toContainEqual({
      kind: "announce",
      connection: CONNECTION,
    });
  });

  it.each([
    { how: "打ち切られたら", action: CONTROL_ACTION.stop },
    { how: "取り直しを待つことになったら", action: CONTROL_ACTION.resync },
  ])(
    "次の発券を待つ間に、いまの接続から$how、発券の結果ではつながず、予約もしない",
    ({ action }) => {
      const { state } = lastOf(true, [...LIVE, { ...START, now: 100 }, directed(action)]);

      const connection = { ...CONNECTION, expiresAt: 200 };
      const issued = decideConnection(state, { kind: "issued", connection, isHidden: false });
      const refused = decideConnection(state, { kind: "refused", error: undefined });

      expect(issued.acts).toEqual([]);
      expect(issued.state).toMatchObject({
        isStarting: false,
        ticket: { connection, isUsed: false },
      });
      expect(refused.acts).toEqual([]);
      expect(refused.state).toMatchObject({ isStarting: false, ticket: null });
    },
  );

  // ----- 発券が断られたとき -----
  it.each([
    { error: ErrorKind.UNAUTHENTICATED, reason: STREAM_STOP_REASON.unauthenticated },
    { error: ErrorKind.PERMISSION_DENIED, reason: STREAM_STOP_REASON.permissionDenied },
    { error: ErrorKind.VIEWER_CHANGED, reason: STREAM_STOP_REASON.viewerChanged },
    { error: ErrorKind.NOT_FOUND, reason: STREAM_STOP_REASON.absent },
  ])("$error で断られたら、$reason として打ち切り、もう始めない", ({ error, reason }) => {
    const { state, acts } = lastOf(true, [START, { kind: "refused", error }]);

    expect(acts).toEqual([
      { kind: "cancel-reconnect" },
      { kind: "close-source" },
      { kind: "notify", state: { kind: "stopped", reason } },
    ]);
    expect(decideConnection(state, START).acts).toEqual([]);
  });

  it.each([ErrorKind.UNAVAILABLE, undefined])("%s の失敗なら、張り直しを予約する", (error) => {
    const { state, acts } = lastOf(true, [START, { kind: "refused", error }]);

    expect(acts).toEqual([
      { kind: "reconnect-later", attempt: 0, hintMs: undefined },
      { kind: "notify", state: { kind: "reconnecting" } },
    ]);
    expect(state).toMatchObject({ isStarting: false, isDelayed: true, attempt: 1 });
  });

  // ----- 開いたとき -----
  it("開いたら、続けて張り直した回数を戻す", () => {
    const { state, acts } = lastOf(true, [START, { kind: "refused", error: undefined }, ...LIVE]);

    expect(acts).toEqual([{ kind: "notify", state: { kind: "open" } }]);
    expect(state).toMatchObject({ attempt: 0, isDelayed: false, isOpened: true });
  });

  it("待ちを挟み、開始位置を渡せずに開いたら、取り直しを 1 度だけ求める", () => {
    const { state, acts } = lastOf(false, [{ ...START, isHidden: true }, ...LIVE]);

    expect(acts).toEqual([
      { kind: "notify", state: { kind: "open" } },
      { kind: "ask-resync", cause: "reconnected" },
    ]);
    expect(decideConnection(state, OPENED).acts).toEqual([
      { kind: "notify", state: { kind: "open" } },
    ]);
  });

  it("待ちを挟まずに開いたら、開始位置を渡していなくても取り直しを求めない", () => {
    expect(lastOf(false, LIVE).acts).toEqual([{ kind: "notify", state: { kind: "open" } }]);
  });

  // ----- event が届いたとき -----
  it("窓へ入れたら、窓を閉じる予約をする", () => {
    expect(lastOf(true, [...LIVE, { kind: "admitted", generation: 1 }]).acts).toEqual([
      { kind: "flush-later" },
    ]);
  });

  it("位置を持たない購読も、1 件を取り出した後は、開始位置を渡してつなぐ", () => {
    const { acts } = lastOf(false, [
      ...LIVE,
      { kind: "drained" },
      { kind: "lost", generation: 1 },
      START,
      ANNOUNCED,
    ]);

    expect(acts).toContainEqual(expect.objectContaining({ kind: "open", isAnchored: true }));
  });

  it.each([
    { how: "遅れた event", event: { kind: "late", generation: 1 } as const },
    { how: "取り直しの指示", event: directed(CONTROL_ACTION.resync) },
  ])("位置を持つ購読は、$howで取り直しを求め、再開まで始めず、重ねて求めない", ({ event }) => {
    const { state, acts } = lastOf(true, [...LIVE, event]);

    expect(acts).toEqual([
      { kind: "cancel-reconnect" },
      { kind: "close-source" },
      { kind: "notify", state: { kind: "reconnecting" } },
      { kind: "ask-resync", cause: "required" },
    ]);
    expect(decideConnection(state, event).acts).toEqual([]);
    expect(decideConnection(state, START).acts).toEqual([]);
  });

  it("位置を持たない購読は、取り直しを求めるときに位置と発券を捨て、張り直しも予約する", () => {
    const { state, acts } = lastOf(false, [
      ...LIVE,
      { kind: "drained" },
      { kind: "late", generation: 1 },
    ]);

    expect(acts).toEqual([
      { kind: "cancel-reconnect" },
      { kind: "close-source" },
      { kind: "rewind", cursor: STREAM_ORIGIN },
      { kind: "reconnect-later", attempt: 0, hintMs: undefined },
      { kind: "notify", state: { kind: "reconnecting" } },
      { kind: "ask-resync", cause: "required" },
    ]);
    expect(state).toMatchObject({ isAnchored: false, ticket: null });
  });

  // ----- 指示か落下で張り直すとき -----
  it.each([
    { action: CONTROL_ACTION.reconnect, next: "announce" },
    { action: CONTROL_ACTION.retryLater, next: "announce" },
    { action: CONTROL_ACTION.reauthenticate, next: "issue" },
  ])("$action の指示では、目安を添えて予約し、次は $next する", ({ action, next }) => {
    const { state, acts } = lastOf(true, [...LIVE, directed(action, 4_000)]);

    expect(acts).toEqual([
      { kind: "close-source" },
      { kind: "reconnect-later", attempt: 0, hintMs: 4_000 },
      { kind: "notify", state: { kind: "reconnecting" } },
    ]);
    expect(decideConnection(state, START).acts).toContainEqual(
      expect.objectContaining({ kind: next }),
    );
  });

  it("打ち切りの指示で止まり、その後に落ちても予約しない", () => {
    const { state, acts } = lastOf(true, [...LIVE, directed(CONTROL_ACTION.stop)]);

    expect(acts.at(-1)).toEqual({
      kind: "notify",
      state: { kind: "stopped", reason: STREAM_STOP_REASON.server },
    });
    expect(decideConnection(state, { kind: "lost", generation: 1 }).acts).toEqual([]);
  });

  it.each([
    { how: "開く前", events: [START, ISSUED, ANNOUNCED], next: "issue" },
    { how: "開いた後", events: LIVE, next: "announce" },
  ])("$howに落ちたら予約し、次は $next する", ({ events, next }) => {
    const { state, acts } = lastOf(true, [...events, { kind: "lost", generation: 1 }]);

    expect(acts.map(({ kind }) => kind)).toEqual(["close-source", "reconnect-later", "notify"]);
    expect(decideConnection(state, START).acts).toContainEqual(
      expect.objectContaining({ kind: next }),
    );
  });

  it("落ちた接続から続けて届いた物では、重ねて予約しない", () => {
    const { state } = lastOf(true, [...LIVE, { kind: "lost", generation: 1 }]);

    expect(decideConnection(state, { kind: "lost", generation: 1 })).toEqual({ state, acts: [] });
  });

  // ----- 待ち時間が明けたとき -----
  it("窓に何も残っていなければ、待ち時間が明けたら始める", () => {
    expect(lastOf(true, [{ kind: "waited", isPending: false }]).acts).toEqual([{ kind: "start" }]);
  });

  it("窓に残っていれば、窓を閉じてから 1 度だけ始める", () => {
    const waited = lastOf(true, [{ kind: "waited", isPending: true }]);
    const flushed = decideConnection(waited.state, { kind: "flushed" });

    expect(waited.acts).toEqual([]);
    expect(flushed.acts).toEqual([{ kind: "start" }]);
    expect(decideConnection(flushed.state, { kind: "flushed" }).acts).toEqual([]);
  });

  it("窓を待つ間に再開したら、窓を閉じても重ねて始めない", () => {
    expect(
      lastOf(true, [
        { kind: "waited", isPending: true },
        { kind: "resumed", cursor: toStreamCursor(9) },
        { kind: "flushed" },
      ]).acts,
    ).toEqual([]);
  });

  // ----- 開く前に断られ続けたとき -----
  const TWICE = [...failing(1), ...failing(3)];

  it("新しい発券で 3 回続けて落ちたら知らせ、張り直しは続ける", () => {
    expect(lastOf(true, TWICE).acts).not.toContainEqual({ kind: "tell-refused" });
    const { state, acts } = lastOf(true, [...TWICE, ...failing(5)]);

    expect(acts).toEqual([
      { kind: "close-source" },
      { kind: "reconnect-later", attempt: 2, hintMs: undefined },
      { kind: "notify", state: { kind: "reconnecting" } },
      { kind: "tell-refused" },
    ]);
    expect(state.isAnchored).toBe(true);
    expect(lastOf(true, [...TWICE, ...failing(5), ...failing(7)]).acts).toContainEqual({
      kind: "tell-refused",
    });
  });

  it("位置を持たない購読は、知らせるときに掴んでいた位置を捨てる", () => {
    const { state, acts } = lastOf(false, [{ kind: "drained" }, ...TWICE, ...failing(5)]);

    expect(acts).toContainEqual({ kind: "rewind", cursor: STREAM_ORIGIN });
    expect(state.isAnchored).toBe(false);
  });

  it("使ったことのある発券での失敗は数えない", () => {
    const { state, acts } = lastOf(true, [
      ...TWICE.slice(0, 4),
      START,
      ISSUED,
      ANNOUNCED,
      directed(CONTROL_ACTION.reconnect, undefined, 3),
      START,
      ANNOUNCED,
      { kind: "lost", generation: 5 },
    ]);

    expect(acts).toContainEqual(expect.objectContaining({ kind: "reconnect-later" }));
    expect(state.refusals).toBe(1);
  });

  it("途中で開いたら、数え直す", () => {
    const { state } = lastOf(true, [
      ...TWICE,
      START,
      ISSUED,
      ANNOUNCED,
      { kind: "opened", generation: 5 },
    ]);

    expect(state.refusals).toBe(0);
  });

  // ----- 再開と終わり -----
  it("再開では、止まった印も、待ちも、回数も戻し、渡された位置から仕切り直す", () => {
    const cursor = toStreamCursor(9);
    const { state, acts } = lastOf(false, [
      START,
      { kind: "refused", error: undefined },
      START,
      { kind: "refused", error: ErrorKind.NOT_FOUND },
      { kind: "resumed", cursor },
    ]);

    expect(acts).toEqual([
      { kind: "cancel-reconnect" },
      { kind: "close-source" },
      { kind: "rewind", cursor },
    ]);
    expect(state).toMatchObject({ isHalted: false, attempt: 0, isAnchored: true });
    expect(decideConnection(state, START).acts).toContainEqual(
      expect.objectContaining({ kind: "issue" }),
    );
  });

  it("再開すると、取り直しを待つのをやめる", () => {
    const { state } = lastOf(true, [
      ...LIVE,
      { kind: "late", generation: 1 },
      { kind: "resumed", cursor: toStreamCursor(9) },
    ]);

    expect(decideConnection(state, START).acts).toContainEqual(
      expect.objectContaining({ kind: "announce" }),
    );
  });

  it.each<ConnectionEvent>([
    { kind: "opened", generation: 0 },
    { kind: "late", generation: 0 },
    { kind: "admitted", generation: 0 },
    { kind: "lost", generation: 0 },
    directed(CONTROL_ACTION.stop, undefined, 0),
  ])("前の接続から届いた $kind では、何も変えない", (event) => {
    const { state } = lastOf(true, LIVE);

    expect(decideConnection(state, event)).toEqual({ state, acts: [] });
  });

  it("閉じたら、予約と登録と接続を捨て、その後は何が起きても動かない", () => {
    const { state, acts } = lastOf(true, [...LIVE, { kind: "closed" }]);

    expect(acts).toEqual([
      { kind: "cancel-reconnect" },
      { kind: "release" },
      { kind: "close-source" },
    ]);
    for (const event of [
      START,
      ISSUED,
      ANNOUNCED,
      OPENED,
      { kind: "flushed" } as const,
      { kind: "resumed", cursor: STREAM_ORIGIN } as const,
    ]) {
      expect(decideConnection(state, event)).toEqual({ state, acts: [] });
    }
  });
});
