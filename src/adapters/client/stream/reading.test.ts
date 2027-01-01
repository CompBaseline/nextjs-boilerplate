import { describe, expect, it } from "vitest";

import { STREAM_STOP_REASON } from "./connection";
import { toStreamCursor } from "./cursor";
import {
  decideReading,
  decideRefusal,
  type Held,
  type ReadingEvent,
  type Refusal,
  startReading,
} from "./reading";

type Event = { readonly id: string };

const THREE = toStreamCursor(3);
const FIRST: Held<Event> = { kind: "events", events: [{ id: "m4" }], cursor: toStreamCursor(4) };
const SECOND: Held<Event> = { kind: "events", events: [{ id: "m5" }], cursor: toStreamCursor(5) };
const RESYNC: Held<Event> = { kind: "resync" };
const OVERFLOW: Held<Event> = { kind: "overflow" };

const OPEN: ReadingEvent<Event> = { kind: "changed", state: { kind: "open" } };
const DETACHED: ReadingEvent<Event> = { kind: "detached" };
const REFUSED: ReadingEvent<Event> = { kind: "refused" };
const CONFIRMING: ReadingEvent<Event> = { kind: "confirming" };
const CONFIRMED: ReadingEvent<Event> = { kind: "confirmed" };

/** 1 つの答えで確かめた物を、渡し終えるまでの出来事。 */
function passed(...held: readonly Held<Event>[]): readonly ReadingEvent<Event>[] {
  return [
    { kind: "ready", held },
    { kind: "delivered", held },
  ];
}

/** 出来事を順に当て、最後の出来事で決まったことを返す。 */
function lastOf(initial: ReturnType<typeof startReading>, events: readonly ReadingEvent<Event>[]) {
  return events.reduce<ReturnType<typeof decideReading<Event>>>(
    ({ state }, event) => decideReading(state, event),
    { state: initial, acts: [] },
  );
}

const POSITIONED = startReading(THREE, true);
const UNPOSITIONED = startReading(null, true);

describe("startReading", () => {
  it.each([
    { cursor: THREE, isPositioned: true },
    { cursor: null, isPositioned: false },
  ])("位置（$cursor）を持つかを覚え、抜けの無い所から始める", ({ cursor, isPositioned }) => {
    expect(startReading(cursor, false)).toEqual({
      cursor,
      isPositioned,
      isTraceable: false,
      gap: "none",
      isHeldBack: false,
      isConnected: false,
    });
  });
});

describe("decideReading", () => {
  // ----- 確かめた物を渡すとき -----
  it("届いた物を 1 度にまとめて渡し、最後の位置を覚える", () => {
    const { state, acts } = lastOf(POSITIONED, [{ kind: "ready", held: [FIRST, SECOND] }]);

    expect(acts).toEqual([
      { kind: "deliver", events: [{ id: "m4" }, { id: "m5" }], isRetaking: false },
    ]);
    expect(state.cursor).toBe("5");
  });

  it("位置を持たない購読は、渡しても位置を覚えない", () => {
    expect(lastOf(UNPOSITIONED, passed(FIRST)).state.cursor).toBeNull();
  });

  it.each([
    { how: "取り直しの求め", initial: POSITIONED, held: [RESYNC, FIRST] },
    { how: "位置を持たない購読であふれた印", initial: UNPOSITIONED, held: [FIRST, OVERFLOW] },
  ])("$howが一緒にあれば、取り直すことを添えて渡す", ({ initial, held }) => {
    expect(lastOf(initial, [{ kind: "ready", held }]).acts).toEqual([
      { kind: "deliver", events: [{ id: "m4" }], isRetaking: true },
    ]);
  });

  it("前に求めた正本がまだ届いていなければ、取り直すことを添えて渡す", () => {
    expect(
      lastOf(UNPOSITIONED, [...passed(RESYNC), CONFIRMING, { kind: "ready", held: [FIRST] }]).acts,
    ).toEqual([{ kind: "deliver", events: [{ id: "m4" }], isRetaking: true }]);
  });

  it("新着が無ければ、渡さず、位置も変えない", () => {
    const { state, acts } = lastOf(POSITIONED, [{ kind: "ready", held: [RESYNC] }]);

    expect(acts).toEqual([]);
    expect(state.cursor).toBe(THREE);
  });

  it("新着だけなら、渡した後は何もしない", () => {
    expect(lastOf(POSITIONED, passed(FIRST)).acts).toEqual([]);
  });

  it("位置を持つ購読であふれたら、渡し終えた位置からつなぎ直す", () => {
    expect(lastOf(POSITIONED, passed(FIRST, OVERFLOW)).acts).toEqual([
      { kind: "rejoin", cursor: "4" },
    ]);
  });

  it.each([
    { how: "位置を持たない購読であふれたとき", initial: UNPOSITIONED, held: [OVERFLOW] },
    {
      how: "取り直しの求めとあふれた印が重なったとき",
      initial: POSITIONED,
      held: [RESYNC, OVERFLOW],
    },
    { how: "取り直しの求めがいくつもあるとき", initial: POSITIONED, held: [RESYNC, FIRST, RESYNC] },
  ])("$howは、正本を 1 度だけ取り直す", ({ initial, held }) => {
    expect(lastOf(initial, passed(...held)).acts).toEqual([{ kind: "retake" }]);
  });

  it("位置を渡された後は、位置を持たずに始めた購読も、あふれたらその位置からつなぎ直す", () => {
    const cursor = toStreamCursor(9);

    expect(
      lastOf(UNPOSITIONED, [{ kind: "resumed", cursor }, ...passed(FIRST, OVERFLOW)]).acts,
    ).toEqual([{ kind: "rejoin", cursor }]);
  });

  // ----- 求めた正本が届くまで -----
  it("位置を持たない購読は、新しい正本が描かれるまで、本人と分かるたびに求め直す", () => {
    const asked = lastOf(UNPOSITIONED, [...passed(RESYNC), CONFIRMING, CONFIRMED]);

    expect(asked.acts).toEqual([{ kind: "retake" }]);
    expect(lastOf(asked.state, [CONFIRMING, CONFIRMED]).acts).toEqual([{ kind: "retake" }]);
    expect(
      lastOf(asked.state, [{ kind: "rendered", isTraceable: true }, CONFIRMING, CONFIRMED]).acts,
    ).toEqual([]);
  });

  it("本人と分かった分に求めがあれば、渡し終えた後に重ねて求めない", () => {
    expect(
      lastOf(UNPOSITIONED, [...passed(RESYNC), CONFIRMING, ...passed(RESYNC), CONFIRMED]).acts,
    ).toEqual([]);
  });

  it.each([
    { how: "位置を持つ購読", initial: POSITIONED },
    { how: "描いた印の分からない購読", initial: startReading(null, false) },
  ])("$howは、1 度求めたら、求め直さない", ({ initial }) => {
    expect(lastOf(initial, [...passed(RESYNC), CONFIRMING, CONFIRMED]).acts).toEqual([]);
  });

  it("途中から描いた印が分かるようになったら、その後の求めは、描かれるまで求め直す", () => {
    expect(
      lastOf(startReading(null, false), [
        { kind: "rendered", isTraceable: true },
        ...passed(RESYNC),
        CONFIRMING,
        CONFIRMED,
      ]).acts,
    ).toEqual([{ kind: "retake" }]);
  });

  it("描いても、まだ求めていない抜けは残す", () => {
    const { acts } = lastOf(UNPOSITIONED, [
      DETACHED,
      { kind: "rendered", isTraceable: true },
      OPEN,
    ]);

    expect(acts).toEqual([{ kind: "hold-resync" }]);
  });

  // ----- 購読の状態が変わったとき -----
  it("離れた後につながったら、位置を持たない購読だけが、取り直しの求めを 1 度ためる", () => {
    const { state, acts } = lastOf(UNPOSITIONED, [DETACHED, OPEN]);

    expect(acts).toEqual([{ kind: "hold-resync" }]);
    expect(decideReading(state, OPEN).acts).toEqual([{ kind: "recover" }]);
    expect(lastOf(POSITIONED, [DETACHED, OPEN]).acts).toEqual([
      { kind: "turn-refusal", event: { kind: "caught-up" } },
      { kind: "recover" },
    ]);
  });

  it("求めた正本を確かめている間につながったら、取り直しの求めをためる", () => {
    expect(lastOf(UNPOSITIONED, [...passed(RESYNC), CONFIRMING, OPEN]).acts).toEqual([
      { kind: "hold-resync" },
    ]);
  });

  it.each([
    STREAM_STOP_REASON.unauthenticated,
    STREAM_STOP_REASON.permissionDenied,
    STREAM_STOP_REASON.viewerChanged,
  ])("%s で打ち切られたら、いまの人に断られたと伝える", (reason) => {
    expect(
      lastOf(POSITIONED, [{ kind: "changed", state: { kind: "stopped", reason } }]).acts,
    ).toEqual([{ kind: "refuse" }]);
  });

  it.each([
    { kind: "stopped", reason: STREAM_STOP_REASON.server },
    { kind: "stopped", reason: STREAM_STOP_REASON.absent },
    { kind: "connecting" },
    { kind: "reconnecting" },
  ] as const)("$kind $reason では、何もしない", (state) => {
    expect(lastOf(POSITIONED, [{ kind: "changed", state }]).acts).toEqual([]);
  });

  it("つながっている間だけ、つながっていると覚える", () => {
    const { state } = lastOf(POSITIONED, [OPEN]);

    expect(state.isConnected).toBe(true);
    expect(
      decideReading(state, { kind: "changed", state: { kind: "reconnecting" } }).state.isConnected,
    ).toBe(false);
    expect(decideReading(state, DETACHED).state.isConnected).toBe(false);
  });

  it("サーバーが指示した取り直しは、断られ続けた後でもためる", () => {
    expect(lastOf(UNPOSITIONED, [REFUSED, { kind: "missed", cause: "required" }]).acts).toEqual([
      { kind: "hold-resync" },
    ]);
  });

  it("つながり直すまでに抜けたら、取り直しの求めをためる", () => {
    expect(lastOf(UNPOSITIONED, [{ kind: "missed", cause: "reconnected" }]).acts).toEqual([
      { kind: "hold-resync" },
    ]);
  });

  // ----- 断られ続けたとき -----
  it("断られ続けたと知らされたら、抜けを自分では埋めずに伝える", () => {
    const { state, acts } = lastOf(UNPOSITIONED, [DETACHED, REFUSED]);

    expect(acts).toEqual([{ kind: "turn-refusal", event: { kind: "refused" } }]);
    expect(state).toMatchObject({ gap: "none", isHeldBack: true });
  });

  it.each<{ how: string; events: readonly ReadingEvent<Event>[] }>([
    { how: "閉じていた後につながったとき", events: [REFUSED, DETACHED, OPEN] },
    {
      how: "つながり直すまでに抜けたとき",
      events: [REFUSED, { kind: "missed", cause: "reconnected" }],
    },
  ])("断られ続けた後は、$howも、取り直さずに伝え続ける", ({ events }) => {
    const { state, acts } = lastOf(UNPOSITIONED, events);

    expect(acts).toEqual([
      { kind: "turn-refusal", event: { kind: "refused" } },
      { kind: "recover" },
    ]);
    expect(state.gap).toBe("none");
  });

  it("断られ続けた後に求めた取り直しは、本人と分かっても求め直さない", () => {
    expect(lastOf(UNPOSITIONED, [REFUSED, ...passed(RESYNC), CONFIRMING, CONFIRMED]).acts).toEqual(
      [],
    );
  });

  it("断られ続けた分が無くなったと描いたら、また自分で埋める", () => {
    expect(
      lastOf(UNPOSITIONED, [
        REFUSED,
        { kind: "held-back", isHeldBack: false },
        { kind: "missed", cause: "reconnected" },
      ]).acts,
    ).toEqual([{ kind: "hold-resync" }]);
  });
});

describe("decideRefusal", () => {
  it.each<{
    how: string;
    from: Refusal;
    event: Parameters<typeof decideRefusal>[1];
    to: Refusal;
  }>([
    { how: "断られ続けた", from: "none", event: { kind: "refused" }, to: "refused" },
    {
      how: "取り直す途中でまた断られた",
      from: "running",
      event: { kind: "refused" },
      to: "refused",
    },
    {
      how: "位置を引き継いでつながった",
      from: "refused",
      event: { kind: "caught-up" },
      to: "none",
    },
    {
      how: "つながった後に利用者が求めた",
      from: "refused",
      event: { kind: "asked", isConnected: true },
      to: "retaking",
    },
    {
      how: "つながる前に利用者が求めた",
      from: "refused",
      event: { kind: "asked", isConnected: false },
      to: "refused",
    },
    {
      how: "断られていないのに利用者が求めた",
      from: "none",
      event: { kind: "asked", isConnected: true },
      to: "none",
    },
    {
      how: "求めた取り直しが始まった",
      from: "retaking",
      event: { kind: "rendered", isRetaking: true, isOpen: true },
      to: "running",
    },
    {
      how: "求めた取り直しがまだ始まらない",
      from: "retaking",
      event: { kind: "rendered", isRetaking: false, isOpen: true },
      to: "retaking",
    },
    {
      how: "取り直しがまだ終わらない",
      from: "running",
      event: { kind: "rendered", isRetaking: true, isOpen: true },
      to: "running",
    },
    {
      how: "つながったまま取り直しが終わった",
      from: "running",
      event: { kind: "rendered", isRetaking: false, isOpen: true },
      to: "none",
    },
    {
      how: "切れている間に取り直しが終わった",
      from: "running",
      event: { kind: "rendered", isRetaking: false, isOpen: false },
      to: "running",
    },
    { how: "取り直す途中で閉じた", from: "running", event: { kind: "detached" }, to: "refused" },
    { how: "断られていないまま閉じた", from: "none", event: { kind: "detached" }, to: "none" },
  ])("$howとき、$from から $to へ進む", ({ from, event, to }) => {
    expect(decideRefusal(from, event)).toBe(to);
  });
});
