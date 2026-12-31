import { describe, expect, it } from "vitest";

import { STREAM_STOP_REASON } from "./connection";
import { toStreamCursor } from "./cursor";
import { decideReading, type Held, type ReadingEvent, startReading } from "./reading";

type Event = { readonly id: string };

const THREE = toStreamCursor(3);
const FIRST: Held<Event> = { kind: "events", events: [{ id: "m4" }], cursor: toStreamCursor(4) };
const SECOND: Held<Event> = { kind: "events", events: [{ id: "m5" }], cursor: toStreamCursor(5) };
const RESYNC: Held<Event> = { kind: "resync" };
const OVERFLOW: Held<Event> = { kind: "overflow" };

const OPEN: ReadingEvent<Event> = { kind: "changed", state: { kind: "open" } };
const DETACHED: ReadingEvent<Event> = { kind: "detached" };
const CONFIRMING: ReadingEvent<Event> = { kind: "confirming" };
const CONFIRMED: ReadingEvent<Event> = { kind: "confirmed" };

function ready(...held: readonly Held<Event>[]): ReadingEvent<Event> {
  return { kind: "ready", held };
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
    });
  });
});

describe("decideReading", () => {
  // ----- 確かめた物を渡すとき -----
  it("届いた順に渡し、渡し終えた位置を覚える", () => {
    const { state, acts } = lastOf(POSITIONED, [ready(FIRST, SECOND)]);

    expect(acts).toEqual([
      { kind: "deliver", events: [{ id: "m4" }] },
      { kind: "deliver", events: [{ id: "m5" }] },
    ]);
    expect(state.cursor).toBe("5");
  });

  it("位置を持たない購読は、渡しても位置を覚えない", () => {
    expect(lastOf(UNPOSITIONED, [ready(FIRST)]).state.cursor).toBeNull();
  });

  it("取り直しの求めがいくつあっても、最後の 1 つで 1 度だけ求める", () => {
    expect(lastOf(POSITIONED, [ready(RESYNC, FIRST, RESYNC)]).acts).toEqual([
      { kind: "deliver", events: [{ id: "m4" }] },
      { kind: "retake" },
    ]);
  });

  it("位置を持つ購読であふれたら、渡し終えた位置からつなぎ直す", () => {
    expect(lastOf(POSITIONED, [ready(RESYNC, FIRST, OVERFLOW)]).acts).toEqual([
      { kind: "retake" },
      { kind: "deliver", events: [{ id: "m4" }] },
      { kind: "rejoin", cursor: "4" },
    ]);
  });

  it("位置を持たない購読であふれたら、ほかの求めと合わせて 1 度だけ取り直す", () => {
    expect(lastOf(UNPOSITIONED, [ready(RESYNC, FIRST, OVERFLOW)]).acts).toEqual([
      { kind: "deliver", events: [{ id: "m4" }] },
      { kind: "retake" },
    ]);
  });

  it("位置を渡された後は、位置を持たずに始めた購読も、あふれたらその位置からつなぎ直す", () => {
    const nine = toStreamCursor(9);

    expect(lastOf(UNPOSITIONED, [{ kind: "resumed", cursor: nine }, ready(OVERFLOW)]).acts).toEqual(
      [{ kind: "rejoin", cursor: nine }],
    );
  });

  // ----- 求めた正本が届くまで -----
  it("位置を持たない購読は、新しい正本が描かれるまで、本人と分かるたびに求め直す", () => {
    const asked = lastOf(UNPOSITIONED, [ready(RESYNC), CONFIRMING, CONFIRMED]);

    expect(asked.acts).toEqual([{ kind: "retake" }]);
    expect(lastOf(asked.state, [CONFIRMING, CONFIRMED]).acts).toEqual([{ kind: "retake" }]);
    expect(
      lastOf(asked.state, [{ kind: "rendered", isTraceable: true }, CONFIRMING, CONFIRMED]).acts,
    ).toEqual([]);
  });

  it("本人と分かった分に求めがあれば、渡し終えた後に重ねて求めない", () => {
    expect(
      lastOf(UNPOSITIONED, [ready(RESYNC), CONFIRMING, ready(RESYNC), CONFIRMED]).acts,
    ).toEqual([]);
  });

  it.each([
    { how: "位置を持つ購読", initial: POSITIONED },
    { how: "描いた印の分からない購読", initial: startReading(null, false) },
  ])("$howは、1 度求めたら、求め直さない", ({ initial }) => {
    expect(lastOf(initial, [ready(RESYNC), CONFIRMING, CONFIRMED]).acts).toEqual([]);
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
    expect(lastOf(POSITIONED, [DETACHED, OPEN]).acts).toEqual([{ kind: "recover" }]);
  });

  it("求めた正本を確かめている間につながったら、取り直しの求めをためる", () => {
    expect(lastOf(UNPOSITIONED, [ready(RESYNC), CONFIRMING, OPEN]).acts).toEqual([
      { kind: "hold-resync" },
    ]);
  });

  it.each([
    STREAM_STOP_REASON.unauthenticated,
    STREAM_STOP_REASON.permissionDenied,
    STREAM_STOP_REASON.viewerChanged,
  ])("%s で打ち切られたら、いまの人を訊く", (reason) => {
    expect(
      lastOf(POSITIONED, [{ kind: "changed", state: { kind: "stopped", reason } }]).acts,
    ).toEqual([{ kind: "ask" }]);
  });

  it.each([
    { kind: "stopped", reason: STREAM_STOP_REASON.server },
    { kind: "stopped", reason: STREAM_STOP_REASON.absent },
    { kind: "connecting" },
    { kind: "reconnecting" },
  ] as const)("$kind $reason では、何もしない", (state) => {
    expect(lastOf(POSITIONED, [{ kind: "changed", state }]).acts).toEqual([]);
  });
});
