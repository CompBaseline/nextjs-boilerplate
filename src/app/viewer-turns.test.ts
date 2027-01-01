import { describe, expect, it } from "vitest";
import type { ViewerAnswer, ViewerQuestion } from "@/model/viewer";
import {
  decideTurn,
  isSameQuestion,
  nextTurnAt,
  startTurns,
  TURN_LIMIT_MS,
  TURN_RETRY_MS,
  type TurnEvent,
  type TurnState,
  type ViewerAsk,
} from "./viewer-turns";

const PERSON: ViewerQuestion = { viewer: "a", viewedAs: "person", attempt: null };
const ADMIN: ViewerQuestion = { ...PERSON, viewedAs: "admin" };
const OTHER: ViewerQuestion = { ...PERSON, viewer: "b" };
const FIRST: ViewerQuestion = { viewer: "a", viewedAs: "registration", attempt: "1" };
const SECOND: ViewerQuestion = { ...FIRST, attempt: "2" };

/** 出来事を順に渡し、状態と、送った照会を持つ。見せてよい区画は、画面と同じように、その場で見せる。 */
class Screen {
  /** 描くのが遅れているか。true の間は、見せてよい区画も見せない。 */
  isSlow = false;
  state: TurnState;
  readonly sent: ViewerAsk[][] = [];
  /** 直前の出来事で従った、本人だという答えの照会。 */
  confirmedId: number | null = null;

  pair: string;
  now: number;

  constructor(pair = "x", isFront = true, now = 0) {
    this.pair = pair;
    this.now = now;
    this.state = startTurns({ pair, now }, isFront);
  }

  on(event: TurnEvent): this {
    const { state, asks, confirmedId } = decideTurn(this.state, event, {
      pair: this.pair,
      now: this.now,
    });
    this.state = state;
    this.confirmedId = confirmedId;
    this.sent.push([...asks]);
    if (!this.isSlow) this.draw();

    return this;
  }

  /** 画面に出ている、見せてよい区画を見せる。 */
  draw(): this {
    for (const { id, isOnScreen, view } of this.state.regions) {
      if (isOnScreen && view.kind === "ready") this.reveal(id);
    }

    return this;
  }

  /** 区画を見せようとする。そこで送った照会は、直前の出来事の分に加える。 */
  reveal(id: string): this {
    const moment = { pair: this.pair, now: this.now };
    const { state, asks } = decideTurn(this.state, { kind: "revealing", id }, moment);
    this.state = state;
    this.sent.at(-1)?.push(...asks);

    return this;
  }

  arrive(id: string, question = PERSON, pair = this.pair): this {
    return this.on({ kind: "arrived", id, question, pair, origin: null });
  }

  /** 区画 `r` の外へ描いた写しを出す。 */
  copy(id: string, pair = this.pair): this {
    return this.on({ kind: "arrived", id, question: PERSON, pair, origin: "r" });
  }

  turn(pair: string): this {
    this.pair = pair;

    return this.on({ kind: "checked" });
  }

  after(ms: number): this {
    this.now += ms;

    return this.on({ kind: "checked" });
  }

  /** `turn` 番目の出来事で送った、その問いの照会に答える。 */
  answer(turn: number, answer: ViewerAnswer, question = PERSON, validForMs?: number): this {
    const ask = this.sent[turn]?.find(
      (sent) => JSON.stringify(sent.question) === JSON.stringify(question),
    );
    if (ask === undefined) throw new Error("その出来事では、訊いていません");

    return this.on({ kind: "answered", askId: ask.id, answer, validForMs });
  }

  view(id: string) {
    const view = this.state.regions.find((region) => region.id === id)?.view;

    return view?.kind === "discarded" ? view.reason : view?.kind;
  }

  get asked(): number {
    return this.sent.flat().length;
  }
}

describe("startTurns", () => {
  it.each([true, false])("画面が前にあるかを、開いたときの値で始める: %s", (isFront) => {
    const screen = new Screen("x", isFront).arrive("r");

    expect(screen.asked).toBe(isFront ? 1 : 0);
  });
});

describe("isSameQuestion", () => {
  it.each([
    { title: "すべて同じなら同じ", other: PERSON, expected: true },
    { title: "人が違えば別", other: { ...PERSON, viewer: "b" }, expected: false },
    { title: "立場が違えば別", other: ADMIN, expected: false },
    { title: "試行が違えば別", other: { ...PERSON, attempt: "t" }, expected: false },
  ])("$title", ({ other, expected }) => {
    expect(isSameQuestion({ ...PERSON }, other)).toBe(expected);
  });
});

describe("decideTurn", () => {
  // ----- 訊くとき -----
  it("区画が現れたら訊く", () => {
    const screen = new Screen().arrive("r");

    expect(screen.view("r")).toBe("shown");
    expect(screen.sent).toEqual([[{ id: 1, question: PERSON, sentAt: 0 }]]);
  });

  it.each<TurnEvent>([
    { kind: "focused" },
    { kind: "moved" },
    { kind: "delivered" },
    { kind: "refused" },
    { kind: "arrived", id: "r", question: PERSON, pair: "x", origin: null },
  ])("$kind でも、もう一度訊く", (event) => {
    expect(new Screen().arrive("r").on(event).sent[1]).toHaveLength(1);
  });

  it("画面が前に出たとき、ページへ戻ったときに訊く", () => {
    const screen = new Screen()
      .arrive("r")
      .on({ kind: "went-back" })
      .on({ kind: "came-front" })
      .on({ kind: "page-left" })
      .on({ kind: "page-returned" });

    expect(screen.sent.map((asks) => asks.length)).toEqual([1, 0, 1, 0, 1]);
  });

  it("画面が裏にある間は、何が起きても訊かない", () => {
    const screen = new Screen("x", false)
      .arrive("r")
      .turn("y")
      .on({ kind: "focused" })
      .on({ kind: "page-left" })
      .on({ kind: "page-returned" })
      .after(TURN_LIMIT_MS * 2);

    expect(screen.asked).toBe(0);
    expect(screen.view("r")).toBe("hidden");
  });

  it("同じ問いは 1 つにまとめ、立場や試行が違えば分けて訊く", () => {
    const screen = new Screen()
      .arrive("r1")
      .arrive("r2")
      .arrive("r3", ADMIN)
      .arrive("r4", FIRST)
      .arrive("r5", SECOND);

    expect(screen.sent[1]).toHaveLength(1);
    expect(screen.sent[4]?.map(({ question }) => question)).toEqual([PERSON, ADMIN, FIRST, SECOND]);
  });

  it("裏に残された区画の分も訊き、捨てた区画と無くなった区画の分は訊かない", () => {
    const screen = new Screen()
      .arrive("r1")
      .on({ kind: "left", id: "r1" })
      .arrive("r2", ADMIN)
      .arrive("r3", FIRST)
      .on({ kind: "removed", id: "r3", unsentIds: [] })
      .answer(2, "lapsed", ADMIN)
      .on({ kind: "focused" });

    expect(screen.sent[2]).toHaveLength(2);
    expect(screen.sent[6]?.map(({ question }) => question)).toEqual([PERSON]);
  });

  // ----- 組が替わったとき -----
  it("今ある区画をすべて見えなくし、同じ人なら戻す", () => {
    const screen = new Screen().arrive("r1").arrive("r2", ADMIN).turn("y");

    expect([screen.view("r1"), screen.view("r2")]).toEqual(["hidden", "hidden"]);
    screen.answer(2, "same");
    expect([screen.view("r1"), screen.view("r2")]).toEqual(["shown", "hidden"]);
  });

  it("替わる前に送った照会の答えでは戻さない", () => {
    expect(new Screen().arrive("r").turn("y").answer(0, "same").view("r")).toBe("hidden");
  });

  it("元の組に戻っても、間に送った照会の答えでは戻さない", () => {
    expect(new Screen("").arrive("r").turn("y").turn("").answer(1, "same").view("r")).toBe(
      "hidden",
    );
  });

  it("答えと一緒に替わったことに気づいたら、その答えを使わない", () => {
    const screen = new Screen().arrive("r").turn("y");
    screen.pair = "z";

    expect(screen.answer(1, "same").view("r")).toBe("hidden");
    expect(screen.sent[2]).toHaveLength(1);
  });

  it("いまと違う組で描いた区画は、現れたときから見えなくする", () => {
    expect(new Screen("y").arrive("r", PERSON, "x").view("r")).toBe("hidden");
  });

  it("確かめ終えた区画は、裏から戻っても見せたままにする", () => {
    const screen = new Screen()
      .arrive("r")
      .turn("y")
      .answer(1, "same")
      .on({ kind: "left", id: "r" })
      .arrive("r", PERSON, "x");

    expect(screen.view("r")).toBe("shown");
  });

  it("取り直した中身が、いまと違う組で描かれていたら見えなくする", () => {
    const screen = new Screen("x").arrive("r").turn("y").answer(1, "same");

    expect(screen.arrive("r", PERSON, "w").view("r")).toBe("hidden");
  });

  it("見えない区画は、取り直しただけでは戻さない", () => {
    const screen = new Screen().arrive("r").turn("y").arrive("r");

    expect(screen.view("r")).toBe("hidden");
    expect(screen.answer(1, "same").view("r")).toBe("shown");
  });

  it.each<TurnEvent>([
    { kind: "arrived", id: "other", question: ADMIN, pair: "y", origin: null },
    { kind: "focused" },
    { kind: "moved" },
    { kind: "delivered" },
  ])("見えない間に $kind があっても、先に送った照会の答えで戻す", (event) => {
    expect(new Screen().arrive("r").turn("y").on(event).answer(1, "same").view("r")).toBe("shown");
  });

  // ----- 断られたとき -----
  it("今ある区画をすべて見えなくして訊き、同じ人なら戻す。断られる前に送った照会の答えでは戻さない", () => {
    const screen = new Screen().arrive("r1").arrive("r2", ADMIN).on({ kind: "refused" });
    expect([screen.view("r1"), screen.view("r2")]).toEqual(["hidden", "hidden"]);

    screen.answer(0, "same").answer(1, "same", ADMIN);
    expect([screen.view("r1"), screen.view("r2")]).toEqual(["hidden", "hidden"]);
    screen.answer(2, "same");
    expect([screen.view("r1"), screen.view("r2")]).toEqual(["shown", "hidden"]);
  });

  it("確かめている間にまた断られたら、最後に断られた後に送った照会の答えだけで戻す", () => {
    const screen = new Screen().arrive("r").on({ kind: "refused" }).on({ kind: "refused" });
    screen.copy("copy").answer(1, "same");
    expect([screen.view("r"), screen.view("copy")]).toEqual(["hidden", "hidden"]);

    screen.answer(2, "same");

    expect([screen.view("r"), screen.view("copy")]).toEqual(["shown", "shown"]);
  });

  it("確かめている間にまた断られても、前に送った照会で別の人だと分かれば捨てる", () => {
    const screen = new Screen().arrive("r").on({ kind: "refused" }).on({ kind: "refused" });

    expect(screen.answer(1, "changed").view("r")).toBe("changed");
  });

  it("初めて断られた区画があっても、前に送った照会で別の人だと分かれば、見せたままの区画も捨てる", () => {
    const screen = new Screen().arrive("r").on({ kind: "refused" }).answer(1, "same");
    screen.on({ kind: "focused" }).arrive("new").on({ kind: "refused" });
    expect([screen.view("r"), screen.view("new")]).toEqual(["shown", "hidden"]);

    screen.answer(3, "changed");

    expect([screen.view("r"), screen.view("new")]).toEqual(["changed", "changed"]);
  });

  it("断られる前に送った照会に同じ人だと答えが届いても、さらに前の照会で別の人だと分かれば捨てる", () => {
    const screen = new Screen().arrive("r").on({ kind: "refused" }).answer(1, "same");
    screen.on({ kind: "focused" }).on({ kind: "focused" }).on({ kind: "refused" });
    screen.answer(4, "same");
    expect(screen.view("r")).toBe("shown");

    expect(screen.answer(3, "changed").view("r")).toBe("changed");
  });

  it("最後に断られる前に送った照会の答えは、同じ人でも、確かめ終えたことにしない", () => {
    const screen = new Screen().arrive("r").on({ kind: "refused" });

    expect(screen.answer(0, "same").confirmedId).toBeNull();
    expect(screen.answer(1, "same").confirmedId).toBe(2);
  });

  it("断られる前の照会は、送ったときからの期限まで待ち、後の照会に答えが届けば待たない", () => {
    const refused = () => new Screen().arrive("r").after(1000).on({ kind: "refused" });
    const sentAt = ({ state }: Screen) => state.waiting.map((ask) => ask.sentAt);

    expect(sentAt(refused())).toEqual([0, 1000]);
    expect(sentAt(refused().answer(2, "same"))).toEqual([]);

    const screen = refused().after(TURN_LIMIT_MS - 1000);
    expect([sentAt(screen), screen.view("r")]).toEqual([[1000], "hidden"]);
    screen.after(1000);
    expect([sentAt(screen), screen.view("r")]).toEqual([[], "unconfirmed"]);
  });

  it("確かめている間にまた断られても、捨てるまでの時間を延ばさない", () => {
    const screen = new Screen().arrive("r").on({ kind: "refused" }).after(1000);
    screen.on({ kind: "refused" });

    expect(screen.after(TURN_LIMIT_MS - 1000).view("r")).toBe("unconfirmed");
  });

  it("同じ人と確かめても、見せる前にまた断られたら、訊き直すまで見せない", () => {
    const screen = new Screen().arrive("r").on({ kind: "refused" });
    screen.isSlow = true;
    screen.answer(1, "same");
    expect(screen.view("r")).toBe("ready");

    screen.on({ kind: "refused" });
    expect(screen.draw().view("r")).toBe("hidden");

    screen.answer(3, "same");
    expect(screen.draw().view("r")).toBe("shown");
  });

  it("確かめられないまま時間を過ぎたら、捨てる", () => {
    const screen = new Screen().arrive("r").on({ kind: "refused" }).after(TURN_LIMIT_MS);

    expect(screen.view("r")).toBe("unconfirmed");
  });

  it("同じ人と確かめた後にまた断られたら、見えなくせずに訊き、別の人なら捨てる", () => {
    const screen = new Screen().arrive("r").on({ kind: "refused" }).answer(1, "same");
    screen.on({ kind: "refused" });
    expect(screen.view("r")).toBe("shown");
    expect(screen.sent.at(-1)).toHaveLength(1);

    screen.answer(screen.sent.length - 1, "changed");

    expect(screen.view("r")).toBe("changed");
  });

  it.each<{ title: string; events: readonly TurnEvent[]; pair?: string; expected: string }>([
    { title: "組が替わった", events: [{ kind: "checked" }], pair: "y", expected: "hidden" },
    {
      title: "中身を取り直した",
      events: [
        { kind: "arrived", id: "r", question: PERSON, pair: "x", renderId: "2", origin: null },
      ],
      expected: "hidden",
    },
    {
      title: "画面が裏から前に戻った",
      events: [{ kind: "went-back" }, { kind: "came-front" }],
      expected: "hidden",
    },
    {
      title: "離れたページへ戻った",
      events: [{ kind: "page-left" }, { kind: "page-returned" }],
      expected: "hidden",
    },
    { title: "窓が選ばれた", events: [{ kind: "focused" }], expected: "shown" },
    { title: "届いた物の分を訊いた", events: [{ kind: "delivered" }], expected: "shown" },
    {
      title: "同じ中身のまま、画面から外れて戻った",
      events: [
        { kind: "left", id: "r" },
        { kind: "arrived", id: "r", question: PERSON, pair: "x", origin: null },
      ],
      expected: "shown",
    },
  ])("断られて戻した後に$titleら、次に断られたときは $expected", ({ events, pair, expected }) => {
    const screen = new Screen().arrive("r").on({ kind: "refused" }).answer(1, "same");
    screen.pair = pair ?? screen.pair;
    for (const event of events) screen.on(event);
    screen.answer(screen.sent.length - 1, "same");
    expect(screen.view("r")).toBe("shown");

    screen.on({ kind: "refused" });

    expect(screen.view("r")).toBe(expected);
  });

  it("後から現れた区画は、まだ断られていないので見えなくする。写しは、元が断られたことを引き継ぐ", () => {
    const screen = new Screen().arrive("r").on({ kind: "refused" }).answer(1, "same");
    screen.copy("copy").arrive("new").on({ kind: "refused" });

    expect([screen.view("r"), screen.view("copy"), screen.view("new")]).toEqual([
      "shown",
      "shown",
      "hidden",
    ]);
  });

  // ----- 離れたとき -----
  it("ページを離れたら見えなくし、離れる前の答えでは戻さない", () => {
    const screen = new Screen()
      .arrive("r")
      .on({ kind: "page-left" })
      .on({ kind: "page-returned" })
      .answer(0, "same");

    expect(screen.view("r")).toBe("hidden");
    expect(screen.answer(2, "same").view("r")).toBe("shown");
  });

  it("裏へ回る前の答えでは戻さない", () => {
    const screen = new Screen()
      .arrive("r")
      .turn("y")
      .on({ kind: "went-back" })
      .on({ kind: "came-front" })
      .answer(1, "same");

    expect(screen.view("r")).toBe("hidden");
  });

  it("裏と前を行き来する間も見せず、前に出るたびに時間を数え直す", () => {
    const screen = new Screen().arrive("r").turn("y");

    for (let count = 0; count < 20; count += 1) {
      screen.after(TURN_LIMIT_MS - 1).on({ kind: "went-back" });
      screen.after(TURN_LIMIT_MS).on({ kind: "came-front" });
      expect(screen.view("r")).toBe("hidden");
    }

    expect(screen.after(TURN_LIMIT_MS).view("r")).toBe("unconfirmed");
  });

  // ----- 捨てるとき -----
  it.each<ViewerAnswer>(["changed", "signed-out"])(
    "%s なら、立場を問わずその人の区画をすべて捨て、別の人の区画は残す",
    (answer) => {
      const screen = new Screen()
        .arrive("r1")
        .arrive("r2", ADMIN)
        .on({ kind: "left", id: "r2" })
        .arrive("r3", OTHER)
        .answer(0, answer);

      expect(["r1", "r2", "r3"].map((id) => screen.view(id))).toEqual([answer, answer, "shown"]);
    },
  );

  it("lapsed なら、その立場と試行の区画だけを捨てる", () => {
    const screen = new Screen()
      .arrive("r1")
      .arrive("r2", FIRST)
      .arrive("r3", SECOND)
      .answer(2, "lapsed", FIRST);

    expect(["r1", "r2", "r3"].map((id) => screen.view(id))).toEqual(["shown", "lapsed", "shown"]);
  });

  it("捨てた区画は、組が替わっても、もう一度画面に出ても、理由ごと残る", () => {
    const screen = new Screen()
      .arrive("r")
      .answer(0, "changed")
      .turn("y")
      .on({ kind: "left", id: "r" })
      .arrive("r");

    expect(screen.view("r")).toBe("changed");
    expect(screen.asked).toBe(1);
  });

  it("見えないまま時間が過ぎたら捨てる。過ぎる直前の答えなら戻す", () => {
    const late = new Screen().arrive("r").turn("y");
    late.now += TURN_LIMIT_MS;
    const intime = new Screen().arrive("r").turn("y");
    intime.now += TURN_LIMIT_MS - 1;

    expect(late.answer(1, "same").view("r")).toBe("unconfirmed");
    expect(intime.answer(1, "same").view("r")).toBe("shown");
  });

  it("続けて替わっても、最初に見えなくしたときから数える", () => {
    const screen = new Screen()
      .arrive("r")
      .turn("y")
      .after(TURN_LIMIT_MS - 1)
      .turn("z")
      .after(1);

    expect(screen.view("r")).toBe("unconfirmed");
  });

  it("後から見えなくなった区画の時間は、別に数える", () => {
    const screen = new Screen()
      .arrive("r1")
      .turn("y")
      .after(1000)
      .arrive("r2", ADMIN, "x")
      .after(TURN_LIMIT_MS - 1000);

    expect([screen.view("r1"), screen.view("r2")]).toEqual(["unconfirmed", "hidden"]);
  });

  it("画面に出ていない区画の時間は減らさない", () => {
    const screen = new Screen()
      .arrive("r")
      .on({ kind: "left", id: "r" })
      .turn("y")
      .after(TURN_LIMIT_MS * 2);

    expect(screen.view("r")).toBe("hidden");
    expect(screen.arrive("r", PERSON, "x").after(TURN_LIMIT_MS).view("r")).toBe("unconfirmed");
  });

  it("待つ時間を過ぎたら、待つのをやめ、遅れた答えを使わない", () => {
    const screen = new Screen().arrive("r").after(TURN_LIMIT_MS);

    expect(screen.view("r")).toBe("shown");
    expect(screen.state.waiting).toEqual([]);
    expect(screen.answer(0, "changed").view("r")).toBe("shown");
  });

  it("時計が戻っても、残りの時間を延ばさない", () => {
    const screen = new Screen("x", true, 1000).arrive("r").turn("y").after(-1000);
    screen.now = 1000 + TURN_LIMIT_MS;

    expect(screen.on({ kind: "checked" }).view("r")).toBe("unconfirmed");
  });

  // ----- 答えを使える間 -----
  it("使える間に届いた答えでは戻し、過ぎて届いた答えでは戻さずに訊き直す", () => {
    const intime = new Screen().arrive("r").turn("y");
    intime.now += 999;
    const late = new Screen().arrive("r").turn("y");
    late.now += 1000;

    expect(intime.answer(1, "same", PERSON, 1000).view("r")).toBe("shown");
    expect(late.answer(1, "same", PERSON, 1000).view("r")).toBe("hidden");
    expect(late.after(TURN_RETRY_MS).asked).toBe(3);
  });

  it("使える間は、訊いたときから数える", () => {
    const screen = new Screen().arrive("r").turn("y").after(600).on({ kind: "focused" });
    screen.now += 500;

    expect(screen.answer(1, "same", PERSON, 1000).view("r")).toBe("hidden");
    expect(screen.answer(3, "same", PERSON, 1000).view("r")).toBe("shown");
  });

  it.each([
    { first: "使える間が先に終わる", steps: ["expire", "turn"] },
    { first: "組が先に替わる", steps: ["turn", "expire"] },
  ])("$first ときも、前に訊いた答えでは戻さず、次の答えに従う", ({ steps }) => {
    const screen = new Screen("y").arrive("r", PERSON, "w");
    for (const step of steps) {
      if (step === "expire") screen.after(1000);
      else screen.turn("z");
      screen.answer(0, "same", PERSON, 1000);

      expect(screen.view("r")).toBe("hidden");
    }
    const lastTurn = screen.sent.findLastIndex((asks) => asks.length > 0);

    expect(screen.answer(lastTurn, "signed-out").view("r")).toBe("signed-out");
  });

  it("使える間を過ぎても、別の人だという答えには従う", () => {
    const screen = new Screen().arrive("r");
    screen.now += 1000;

    expect(screen.answer(0, "changed", PERSON, 0).view("r")).toBe("changed");
  });

  it("本人だという答えに従ったときだけ、その照会を返す", () => {
    const screen = new Screen().arrive("r").on({ kind: "focused" }).on({ kind: "focused" });

    expect(screen.confirmedId).toBeNull();
    expect(screen.answer(0, "failed").confirmedId).toBeNull();
    expect(screen.answer(1, "same", PERSON, 0).confirmedId).toBeNull();
    expect(screen.answer(2, "same").confirmedId).toBe(3);
  });

  it("待つ時間を過ぎて届いた答えには従わない", () => {
    const screen = new Screen().arrive("r");
    screen.now += TURN_LIMIT_MS;

    expect(screen.answer(0, "same").confirmedId).toBeNull();
    expect(screen.view("r")).toBe("shown");
  });

  // ----- 見せるとき -----
  it("答えだけでは見せたことにせず、見せるときに変わる。同じ答えの区画も、1 つずつ見せる", () => {
    const screen = new Screen().arrive("r1").arrive("r2").turn("y");
    screen.isSlow = true;
    screen.answer(2, "same");
    expect([screen.view("r1"), screen.view("r2")]).toEqual(["ready", "ready"]);

    screen.reveal("r1");

    expect([screen.view("r1"), screen.view("r2")]).toEqual(["shown", "ready"]);
    expect(screen.sent.at(-1)).toEqual([]);
  });

  it("見せる前に使える間を過ぎたら、隠したまま訊き直し、次の答えに従う", () => {
    const screen = new Screen().arrive("r").turn("y");
    screen.isSlow = true;
    screen.answer(1, "same", PERSON, 100);
    screen.now += 99;
    const intime = decideTurn(screen.state, { kind: "revealing", id: "r" }, screen);
    screen.now += 1;
    screen.reveal("r");

    expect(intime.state.regions[0]?.view.kind).toBe("shown");
    expect(screen.view("r")).toBe("hidden");
    expect(screen.sent.at(-1)).toEqual([{ id: 3, question: PERSON, sentAt: 100 }]);
    expect(screen.answer(2, "signed-out").view("r")).toBe("signed-out");
  });

  it("裏に残った区画を、使える間を過ぎてから見せようとしたら、隠したまま訊き直す", () => {
    const screen = new Screen().arrive("r").turn("y");
    screen.isSlow = true;
    screen.answer(1, "same", PERSON, 100).on({ kind: "left", id: "r" });
    screen.now += 100;

    expect(screen.reveal("r").view("r")).toBe("hidden");
    expect(screen.sent.at(-1)).toHaveLength(1);
  });

  it("使える間は、見せるときも、訊いたときから数える", () => {
    const screen = new Screen().arrive("r").turn("y");
    screen.isSlow = true;
    screen.now += 60;
    screen.answer(1, "same", PERSON, 100);
    screen.now += 40;

    expect(screen.reveal("r").view("r")).toBe("hidden");
  });

  it("見せられずに戻した区画は、隠れてからの時間を数え直さない", () => {
    const screen = new Screen()
      .arrive("r")
      .turn("y")
      .after(TURN_LIMIT_MS - 1000);
    screen.on({ kind: "focused" });
    screen.isSlow = true;
    screen.answer(3, "same", PERSON, 500);
    screen.now += 600;
    screen.reveal("r");

    expect(screen.after(399).view("r")).toBe("hidden");
    expect(screen.after(1).view("r")).toBe("unconfirmed");
  });

  it("見せてよい区画は、描くのが遅れても捨てない。見せられず、残りの時間も無ければ捨てる", () => {
    const screen = new Screen()
      .arrive("r")
      .turn("y")
      .after(TURN_LIMIT_MS - 200);
    screen.on({ kind: "focused" });
    screen.isSlow = true;
    screen.answer(3, "same", PERSON, 400).after(300);
    expect(screen.view("r")).toBe("ready");
    expect(nextTurnAt(screen.state)).toBeNull();
    const intime = decideTurn(screen.state, { kind: "revealing", id: "r" }, screen);
    screen.now += 100;

    expect(intime.state.regions[0]?.view.kind).toBe("shown");
    expect(screen.reveal("r").view("r")).toBe("unconfirmed");
  });

  it("見せる前に使える間を過ぎ、隠れてからの時間も尽きていたら、後から届いた答えでも戻さない", () => {
    const screen = new Screen()
      .arrive("r")
      .turn("y")
      .after(TURN_LIMIT_MS - 800);
    screen.on({ kind: "focused" });
    screen.isSlow = true;
    screen.now += 300;
    screen.on({ kind: "focused" }).answer(3, "same", PERSON, 700);
    expect(screen.view("r")).toBe("ready");
    screen.now += 600;

    expect(screen.answer(4, "same").view("r")).toBe("unconfirmed");
  });

  it("見せる前に使える間を過ぎたら、ほかの出来事でも隠したままに戻して訊き直し、次の答えで見せる", () => {
    const screen = new Screen().arrive("r").turn("y");
    screen.isSlow = true;
    screen.answer(1, "same", PERSON, 100).after(100);
    expect(screen.view("r")).toBe("hidden");
    expect(screen.sent.at(-1)).toHaveLength(1);

    expect(screen.answer(3, "same").reveal("r").view("r")).toBe("shown");
  });

  it("見せる前に組が替わったら、見せずに訊き直す", () => {
    const screen = new Screen().arrive("r").turn("y");
    screen.isSlow = true;
    screen.answer(1, "same");
    screen.pair = "z";
    screen.reveal("r");

    expect(screen.view("r")).toBe("hidden");
    expect(screen.sent.at(-1)).toHaveLength(1);
  });

  it("見せる前に、いまと違う組で描き直されたら、見せない", () => {
    const screen = new Screen().arrive("r").turn("y");
    screen.isSlow = true;
    screen.answer(1, "same").arrive("r", PERSON, "w");

    expect(screen.view("r")).toBe("hidden");
  });

  it("画面に出ていない間に届いた答えでは、時間がたってから画面に出ても見せず、訊き直して見せる", () => {
    const screen = new Screen().arrive("r").on({ kind: "left", id: "r" }).turn("y");
    screen.answer(2, "same");
    expect(screen.view("r")).toBe("ready");
    screen.now += TURN_LIMIT_MS;

    expect(screen.arrive("r", PERSON, "x").view("r")).toBe("hidden");
    expect(screen.answer(4, "same").view("r")).toBe("shown");
  });

  it("画面に出ていない間に届いた答えでも、すぐに画面に出れば見せる", () => {
    const screen = new Screen().arrive("r").on({ kind: "left", id: "r" }).turn("y");
    screen.answer(2, "same");
    screen.now += TURN_LIMIT_MS - 1;

    expect(screen.arrive("r", PERSON, "x").view("r")).toBe("shown");
  });

  it("裏から前に出たら、見せてよい区画の残りの時間も数え直す", () => {
    const screen = new Screen()
      .arrive("r")
      .turn("y")
      .after(TURN_LIMIT_MS - 100);
    screen.on({ kind: "focused" });
    screen.isSlow = true;
    screen.answer(3, "same", PERSON, 50).on({ kind: "went-back" });
    screen.now += 1000;
    screen.on({ kind: "came-front" }).reveal("r");

    expect(screen.after(TURN_LIMIT_MS - 1).view("r")).toBe("hidden");
  });

  // ----- 確かめ終えるまで見せない区画が現れたとき -----
  const held = (screen = new Screen(), question = PERSON) =>
    screen.on({
      kind: "arrived",
      id: "held",
      question,
      pair: "x",
      origin: null,
      startsHidden: true,
    });

  it("組が同じでも隠して訊き、同じ人なら見せる", () => {
    const screen = held();
    expect(screen.view("held")).toBe("hidden");
    expect(screen.sent.at(-1)).toHaveLength(1);

    expect(screen.answer(0, "same").view("held")).toBe("shown");
  });

  it("現れる前に送った照会の答えでは見せず、後に送った答えで見せる", () => {
    const screen = held(new Screen().arrive("r"));

    expect(screen.answer(0, "same").view("held")).toBe("hidden");
    expect(screen.answer(1, "same").view("held")).toBe("shown");
  });

  it("画面から外れて戻っても、現れる前に送った照会の答えでは見せない", () => {
    const screen = held(new Screen().arrive("r")).on({ kind: "left", id: "held" });

    expect(held(screen).answer(0, "same").view("held")).toBe("hidden");
  });

  it("現れる前に送った照会が違う人だと答えても捨てず、後に送った答えに従う", () => {
    const screen = held(new Screen().arrive("r"));

    expect(screen.answer(0, "changed").view("r")).toBe("changed");
    expect(screen.view("held")).toBe("hidden");
    expect(screen.answer(1, "same").view("held")).toBe("shown");
  });

  // sample:begin
  it.each(["same", "changed"] as const)(
    "ログインしていない人の区画でも、現れる前に送った照会の答えには従わない: %s",
    (earlier) => {
      const guest = { viewer: "guest.c", viewedAs: "guest", attempt: null } as const;
      const screen = held(new Screen().arrive("r", guest), guest);

      expect(screen.answer(0, earlier, guest).view("held")).toBe("hidden");
      expect(screen.answer(1, "same", guest).view("held")).toBe("shown");
    },
  );
  // sample:end

  it("違う人なら、見せないまま捨てる", () => {
    expect(held().answer(0, "changed").view("held")).toBe("changed");
  });

  it("確かめられないまま時間を過ぎたら、見せないまま捨てる", () => {
    expect(held().after(TURN_LIMIT_MS).view("held")).toBe("unconfirmed");
  });

  // ----- 区画の外へ描く写しが現れたとき -----
  /** ページへ戻った後の、組は同じまま隠れている区画。 */
  const returned = () =>
    new Screen().arrive("r").on({ kind: "page-left" }).on({ kind: "page-returned" });

  it("元を見せていれば、写しも見せる", () => {
    expect(new Screen().arrive("r").copy("copy").view("copy")).toBe("shown");
  });

  it("元が隠れていれば写しも隠し、同じ答えで一緒に見せる", () => {
    const screen = returned().copy("copy");
    expect([screen.view("r"), screen.view("copy")]).toEqual(["hidden", "hidden"]);

    screen.answer(3, "same");

    expect([screen.view("r"), screen.view("copy")]).toEqual(["shown", "shown"]);
  });

  it("隠れてからの時間は、元の残りを引き継ぎ、元と一緒に捨てる", () => {
    const screen = returned().after(1000).copy("copy");

    screen.after(TURN_LIMIT_MS - 1001);
    expect([screen.view("r"), screen.view("copy")]).toEqual(["hidden", "hidden"]);
    screen.after(1);

    expect([screen.view("r"), screen.view("copy")]).toEqual(["unconfirmed", "unconfirmed"]);
  });

  it("元をまだ見せていなければ、写しも同じ期限までに見せる。過ぎてから見せようとしたら隠す", () => {
    const screen = returned();
    screen.isSlow = true;
    screen.answer(2, "same", PERSON, 100);
    screen.now += 99;
    screen.copy("copy");
    expect(screen.view("copy")).toBe("ready");
    const intime = decideTurn(screen.state, { kind: "revealing", id: "copy" }, screen);
    screen.now += 1;

    expect(intime.state.regions.find(({ id }) => id === "copy")?.view.kind).toBe("shown");
    expect(screen.reveal("copy").view("copy")).toBe("hidden");
  });

  it("元が、使える間を過ぎた答えで見せるのを待っていたら、写しを隠す", () => {
    const screen = returned();
    screen.isSlow = true;
    screen.answer(2, "same", PERSON, 100);
    screen.now += 100;

    expect(screen.copy("copy").view("copy")).toBe("hidden");
  });

  it("写しが現れたときに元の時間が尽きたら、写しも捨てる", () => {
    const screen = returned();
    screen.isSlow = true;
    screen.now += TURN_LIMIT_MS - 100;
    screen.answer(2, "same");
    screen.now += 100;
    screen.copy("copy");

    expect([screen.view("r"), screen.view("copy")]).toEqual(["unconfirmed", "unconfirmed"]);
  });

  it.each([true, false])(
    "元が捨てられていれば、写しも同じ理由で捨てる（元が画面に出ているか: %s）",
    (isOnScreen) => {
      const screen = returned().answer(2, "changed");
      if (!isOnScreen) screen.on({ kind: "left", id: "r" });

      expect(screen.copy("copy").view("copy")).toBe("changed");
    },
  );

  it("元が画面から外れて隠れていれば、写しも隠して訊き、その答えで見せる", () => {
    const screen = returned().on({ kind: "left", id: "r" }).copy("copy");
    expect(screen.view("copy")).toBe("hidden");
    expect(screen.sent.at(-1)).toHaveLength(1);

    expect(screen.answer(4, "same").view("copy")).toBe("shown");
  });

  it("元が画面から外れて見せるのを待っていれば、写しも同じ期限を過ぎたら隠す", () => {
    const screen = returned();
    screen.isSlow = true;
    screen.answer(2, "same", PERSON, 100).on({ kind: "left", id: "r" });
    screen.now += 100;

    expect(screen.copy("copy").reveal("copy").view("copy")).toBe("hidden");
  });

  it("同じ人の同じ組の区画がほかにあっても、名指しした元の見え方だけを引き継ぐ", () => {
    const hidden = returned();
    const shown = new Screen()
      .arrive("other")
      .on({ kind: "page-left" })
      .on({ kind: "page-returned" });

    expect(hidden.arrive("other").copy("copy").view("copy")).toBe("hidden");
    expect(shown.arrive("r").copy("copy").view("copy")).toBe("shown");
  });

  it.each(["y", "x"])(
    "元がもう無ければ、写しは隠して訊き、その答えで見せる（描いた組: %s）",
    (pair) => {
      const screen = new Screen()
        .arrive("r")
        .on({ kind: "removed", id: "r", unsentIds: [] })
        .turn("y")
        .copy("copy", pair);
      expect(screen.view("copy")).toBe("hidden");

      expect(screen.answer(3, "same").view("copy")).toBe("shown");
    },
  );

  it("元がもう無い写しは、確かめられないまま時間を過ぎたら捨てる", () => {
    expect(new Screen().copy("copy").after(TURN_LIMIT_MS).view("copy")).toBe("unconfirmed");
  });

  it("写しでない区画は、同じ人の同じ組の区画が隠れていても、見せる", () => {
    expect(returned().arrive("new").view("new")).toBe("shown");
  });

  it.each([
    { title: "画面から外れても", event: { kind: "left", id: "r" } },
    { title: "無くなっても", event: { kind: "removed", id: "r", unsentIds: [] } },
  ] as const)(
    "写しが現れた後に元が$title、写しは次の答えで見せ、答えが無ければ時間で捨てる",
    ({ event }) => {
      const answered = returned().copy("copy").on(event).answer(3, "same");
      const unanswered = returned().copy("copy").on(event).after(TURN_LIMIT_MS);

      expect(answered.view("copy")).toBe("shown");
      expect(unanswered.view("copy")).toBe("unconfirmed");
    },
  );

  // ----- 訊けなかったとき -----
  it("間を置いて訊き直し、時間を過ぎたら訊き直さない", () => {
    const screen = new Screen().arrive("r").answer(0, "failed");

    expect(screen.after(TURN_RETRY_MS - 1).asked).toBe(1);
    expect(screen.after(1).asked).toBe(2);

    screen.now = TURN_LIMIT_MS - TURN_RETRY_MS;
    screen.answer(3, "failed").after(TURN_RETRY_MS);

    expect(screen.asked).toBe(2);
    expect(screen.view("r")).toBe("shown");
  });

  it("同じ問いの訊き直しが決まっていれば、後ろへずらさない", () => {
    const screen = new Screen().arrive("r").on({ kind: "focused" });

    screen.answer(1, "failed");
    screen.now += 500;
    screen.answer(0, "failed").after(TURN_RETRY_MS - 500);

    expect(screen.sent.at(-1)).toHaveLength(1);
    expect(screen.after(500).sent.at(-1)).toEqual([]);
  });

  it("同じ問いの新しい照会を待っていれば、訊き直さない", () => {
    const screen = new Screen().arrive("r").on({ kind: "focused" }).answer(0, "failed");

    expect(screen.after(TURN_RETRY_MS).asked).toBe(2);
  });

  it("決まった答えの後に届いた、古い失敗では訊き直さない", () => {
    const screen = new Screen()
      .arrive("r")
      .on({ kind: "focused" })
      .answer(1, "same")
      .answer(0, "failed");

    expect(screen.after(TURN_RETRY_MS).asked).toBe(2);
  });

  it("訊き直す前に区画が無くなったら、訊かない", () => {
    const screen = new Screen()
      .arrive("r")
      .answer(0, "failed")
      .on({ kind: "removed", id: "r", unsentIds: [] })
      .after(TURN_RETRY_MS);

    expect(screen.asked).toBe(1);
  });

  // ----- 区画が無くなったとき -----
  it("無くなった区画だけが訊いていた照会は、待つのをやめ、ほかは 1 つも減らさない", () => {
    const screen = new Screen().arrive("r1").arrive("r2").arrive("r3", OTHER);
    const others = screen.state.waiting.filter(({ question }) => question.viewer === "a");

    screen
      .on({ kind: "removed", id: "r1", unsentIds: [] })
      .on({ kind: "removed", id: "r3", unsentIds: [] });

    expect(others.length).toBeGreaterThan(1);
    expect(screen.state.waiting).toEqual(others);
  });

  it("無くなった区画が送った照会でも、別の人だと分かれば、同じ人の残りの区画を捨てる", () => {
    const screen = new Screen()
      .arrive("r1", ADMIN)
      .arrive("r2")
      .on({ kind: "removed", id: "r1", unsentIds: [] })
      .answer(0, "changed", ADMIN);

    expect(screen.view("r2")).toBe("changed");
  });

  it("無くなった区画の、まだ送っていない照会は、同じ人の区画が残っていてもやめる", () => {
    const screen = new Screen().arrive("r1", ADMIN).arrive("r2");
    const unsentIds = screen.state.waiting.map(({ id }) => id);

    screen.on({ kind: "removed", id: "r1", unsentIds });

    expect(new Set(screen.state.waiting.map(({ question }) => question))).toEqual(
      new Set([PERSON]),
    );
  });

  it("同じ人の区画をすべて捨てたら、残りの照会も待たない", () => {
    const changed = new Screen()
      .arrive("r1", ADMIN)
      .arrive("r2")
      .on({ kind: "removed", id: "r1", unsentIds: [] })
      .answer(1, "changed");
    const unconfirmed = new Screen()
      .arrive("r")
      .turn("y")
      .after(1000)
      .on({ kind: "focused" })
      .after(TURN_LIMIT_MS - 1000);

    expect([changed.view("r2"), unconfirmed.view("r")]).toEqual(["changed", "unconfirmed"]);
    expect([changed.state.waiting, unconfirmed.state.waiting]).toEqual([[], []]);
  });

  // ----- 順序を問わないこと -----
  it("どの順で起きても、別の人の区画を見せず、使えない答えでは何も変えず、答えが揃えば見えないまま残さない", () => {
    let seed = 20261230;
    const pick = (count: number) => {
      seed = (seed * 48271) % 2147483647;

      return seed % count;
    };

    for (let walk = 0; walk < 300; walk += 1) {
      const screen = new Screen("0");
      const answers = new Map<number, ViewerAnswer>();
      let signedIn = "a";
      let turns = 0;
      let regions = 0;
      const drawn = ["r0", "r1", "r2"];
      const changed = new Set<string>();
      const seenAt = new Map<string, number>();
      const live = new Map<number, ViewerAsk>();
      const refusedOnce = new Set<string>();
      let lastAskId = 0;
      let refusedAt = 0;
      const settle = () => {
        for (const ask of screen.sent.at(-1) ?? []) {
          if (ask.id <= lastAskId) continue;
          lastAskId = ask.id;
          live.set(ask.id, ask);
          answers.set(ask.id, ask.question.viewer === signedIn ? "same" : "changed");
        }
        for (const { id, question, view } of screen.state.regions) {
          if (view.kind === "shown" || view.kind === "ready") {
            expect(question.viewer).toBe(signedIn);
          }
          if (view.kind === "shown" || !seenAt.has(id)) seenAt.set(id, screen.now);
          if (view.kind !== "discarded") continue;
          if (view.reason === "changed") expect(changed).toContain(question.viewer);
          else expect(screen.now - (seenAt.get(id) ?? 0)).toBeGreaterThanOrEqual(TURN_LIMIT_MS);
        }
        const open = screen.state.regions.filter(({ view }) => view.kind !== "discarded");
        for (const [id, { question }] of live) {
          if (!open.some((region) => region.question.viewer === question.viewer)) live.delete(id);
        }
      };
      const reply = (askId: number, answer: ViewerAnswer, validForMs?: number) => {
        answers.delete(askId);
        const ask = live.get(askId);
        const age = ask === undefined ? TURN_LIMIT_MS : screen.now - ask.sentAt;
        const isLate = answer === "same" && validForMs !== undefined && age >= validForMs;
        const isDecisive = age < TURN_LIMIT_MS && answer !== "failed" && !isLate;
        if (isDecisive && answer === "changed" && ask !== undefined) {
          changed.add(ask.question.viewer);
        }
        const views = screen.state.regions.map(({ view }) => view);
        const hidden = screen.state.regions.filter(({ view }) => view.kind === "hidden");
        screen.on({ kind: "answered", askId, answer, validForMs });
        settle();
        if (hidden.some(({ id }) => ["shown", "ready"].includes(screen.view(id) ?? ""))) {
          expect(askId).toBeGreaterThan(refusedAt);
        }

        const isConfirmed = isDecisive && answer === "same" && askId > refusedAt;
        expect(screen.confirmedId).toBe(isConfirmed ? askId : null);
        if (!isDecisive) expect(screen.state.regions.map(({ view }) => view)).toEqual(views);
        if (isDecisive && answer === "changed" && ask !== undefined) {
          const kept = screen.state.regions.filter(
            ({ question, view }) =>
              question.viewer === ask.question.viewer && view.kind !== "discarded",
          );
          expect(kept).toEqual([]);
        }
        const isEnding = isConfirmed || (isDecisive && answer !== "same");
        for (const [id, { question }] of live) {
          const isEnded =
            isEnding && id < askId && ask !== undefined && isSameQuestion(question, ask.question);
          if (id === askId || isEnded) live.delete(id);
        }
      };
      const steps: readonly (() => void)[] = [
        () => {
          signedIn = pick(3) === 0 ? "b" : "a";
          turns += 1;
          live.clear();
          refusedOnce.clear();
          screen.turn(String(turns));
        },
        () => {
          const id = drawn[regions % drawn.length] ?? "";
          regions += 1;
          const known = screen.state.regions.find((region) => region.id === id);
          if (known === undefined) {
            screen.arrive(id, { ...(pick(2) === 0 ? PERSON : ADMIN), viewer: signedIn });
          } else if (known.isOnScreen) {
            screen.on({ kind: "left", id });
          } else {
            screen.arrive(id, known.question, known.pair);
          }
        },
        () => {
          live.clear();
          screen.on({ kind: "went-back" });
        },
        () => {
          refusedOnce.clear();
          screen.on({ kind: "came-front" });
        },
        () => {
          live.clear();
          screen.on({ kind: "page-left" });
        },
        () => {
          refusedOnce.clear();
          screen.on({ kind: "page-returned" });
        },
        () => {
          const open = screen.state.regions.filter(({ view }) => view.kind !== "discarded");
          const firsts = open.filter(({ id }) => !refusedOnce.has(id)).map(({ id }) => id);
          for (const id of firsts) refusedOnce.add(id);
          refusedAt = lastAskId;
          screen.on({ kind: "refused" });
          for (const id of firsts) {
            expect(["shown", "ready"]).not.toContain(screen.view(id));
          }
        },
        () => screen.after(pick(TURN_LIMIT_MS)),
        () => {
          const [askId, answer] = [...answers][pick(Math.max(answers.size, 1))] ?? [];
          if (askId !== undefined && answer !== undefined) {
            const validForMs = pick(2) === 0 ? undefined : pick(TURN_LIMIT_MS);
            reply(askId, pick(4) === 0 ? "failed" : answer, validForMs);
          }
        },
      ];

      for (let step = 0; step < 40; step += 1) {
        steps[pick(steps.length)]?.();
        settle();
      }

      screen.on({ kind: "page-returned" });
      settle();
      screen.on({ kind: "came-front" });
      settle();
      for (const [askId, answer] of [...answers]) reply(askId, answer);

      expect(screen.state.regions.map(({ view }) => view.kind)).not.toContain("hidden");
    }
  });
});

describe("nextTurnAt", () => {
  it("待つものが無いとき、裏にあるときは null を返す", () => {
    expect(nextTurnAt(new Screen().state)).toBeNull();
    expect(nextTurnAt(new Screen().arrive("r").on({ kind: "went-back" }).state)).toBeNull();
  });

  it("照会をやめる時刻を返す", () => {
    expect(nextTurnAt(new Screen("x", true, 100).arrive("r").state)).toBe(100 + TURN_LIMIT_MS);
  });

  it("訊き直す時刻のほうが早ければ、それを返す", () => {
    const screen = new Screen().arrive("r1").arrive("r2", ADMIN).answer(1, "failed", ADMIN);

    expect(nextTurnAt(screen.state)).toBe(TURN_RETRY_MS);
  });

  it("画面に出ている見えない区画だけを、捨てる時刻に数える", () => {
    const screen = new Screen().arrive("r").turn("y").after(1000).on({ kind: "focused" });
    const left = { ...screen.state, waiting: [] };

    expect(nextTurnAt(left)).toBe(TURN_LIMIT_MS);
    expect(
      nextTurnAt({
        ...left,
        regions: left.regions.map((region) => ({ ...region, isOnScreen: false })),
      }),
    ).toBeNull();
  });
});
