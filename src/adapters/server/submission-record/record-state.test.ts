import { describe, expect, it } from "vitest";

import type { SubmissionView } from "@/model/submission-record";

import {
  acknowledge,
  clear,
  type EndedRecord,
  end,
  expiresAt,
  finishOf,
  RECORD_LIFETIME_MS,
  type RecordChange,
  reserve,
  type SentRecord,
  type ShownRecord,
  type SubmissionRecord,
  type SubmissionRequest,
  sentOf,
  settle,
  viewOf,
} from "./record-state";

const HOUR_MS = 3_600_000;
const RESEND_LIMIT_MS = 23 * HOUR_MS;
const NOW = 1_800_000_000_000;
const ME = { person: "p", now: NOW };
const EMPTY = { content: [], target: null };
const NOTHING = { add: [], remove: [] };

const request = (ref: string, over: Partial<SubmissionRequest> = {}): SubmissionRequest => ({
  key: `key-${ref}`,
  ref,
  attempt: "a1",
  known: [],
  stopsOutdated: false,
  ...over,
});

const sent = (ref: string, over: Partial<SentRecord> = {}): SentRecord => ({
  kind: "sent",
  ref,
  person: "p",
  at: NOW,
  attempt: "a1",
  key: `key-${ref}`,
  content: [],
  target: null,
  resent: false,
  seenThen: [],
  ...over,
});

const completed = (ref: string, receipt: string | null = null, at = NOW): SubmissionRecord => ({
  kind: "completed",
  ref,
  person: "p",
  at,
  receipt,
});

const shown = (ref: string, over: Partial<ShownRecord> = {}): ShownRecord => ({
  kind: "shown",
  ref,
  person: "p",
  at: NOW,
  replaced: [],
  ...over,
});

const ended = (ref: string, over: Partial<EndedRecord> = {}): EndedRecord => ({
  kind: "ended",
  ref,
  person: "p",
  at: NOW,
  replaced: [],
  ...over,
});

describe("expiresAt", () => {
  // ----- 正常系 -----
  it("記録の時刻から 30 日後を返す", () => {
    expect(expiresAt(sent("A"))).toBe(NOW + 30 * 24 * HOUR_MS);
  });
});

describe("viewOf", () => {
  // ----- 正常系 -----
  it("記録が無ければ、何も無い", () => {
    expect(viewOf([], ME)).toEqual({ state: "none", marks: [] });
  });

  it("送った記録だけなら、結果が分からない送信として、相手も返す", () => {
    expect(viewOf([sent("A", { target: "t" })], ME)).toEqual({
      state: "sent",
      ref: "A",
      expired: false,
      target: "t",
      marks: [],
    });
  });

  it.each([
    [RESEND_LIMIT_MS - 1, false],
    [RESEND_LIMIT_MS, true],
  ])("送ってから %i ミリ秒なら、送り直せる時間を過ぎたかは %s", (elapsed, expired) => {
    expect(viewOf([sent("A")], { person: "p", now: NOW + elapsed })).toMatchObject({ expired });
  });

  it("成立した記録があれば、送った記録が残っていても、成立と控えの番号を返す", () => {
    expect(viewOf([sent("A"), completed("A", "R-1")], ME)).toEqual({
      state: "completed",
      ref: "A",
      receipt: "R-1",
      marks: [],
    });
  });

  it("成立が 2 つあれば、届いた順によらず、先に始めた方を返す", () => {
    const later = completed("A", null, NOW + 1);
    const earlier = completed("B");

    expect(viewOf([later, earlier], ME)).toMatchObject({ ref: "B" });
    expect(viewOf([earlier, later], ME)).toMatchObject({ ref: "B" });
  });

  it("同じ時刻の成立が 2 つあれば、照合値の順で決める", () => {
    expect(viewOf([completed("B"), completed("A")], ME)).toMatchObject({ ref: "A" });
  });

  it("画面が見ている操作を指せば、そちらを先に返す", () => {
    const records = [completed("A"), completed("B")];

    expect(viewOf(records, ME, "B")).toMatchObject({ ref: "B" });
    expect(viewOf([sent("A"), sent("A", { attempt: "a2", at: NOW + 1 })], ME, "A")).toMatchObject({
      ref: "A",
    });
  });

  it("2 つの画面から送った記録が残れば、両方を返す", () => {
    expect(viewOf([sent("B"), sent("A")], ME)).toEqual({
      state: "parallel",
      refs: ["A", "B"],
      marks: [],
    });
  });

  it("送った後に別の操作が成立していれば、並んだものとして返す", () => {
    expect(viewOf([sent("A"), shown("B")], ME)).toMatchObject({ state: "parallel", refs: ["A"] });
  });

  it("送る前から見えていた成立は、並んだものとしない", () => {
    expect(viewOf([sent("A", { seenThen: ["B"] }), shown("B")], ME)).toMatchObject({
      state: "sent",
    });
  });

  it("見せた記録と終わらせた記録は、同じ操作の残りを隠す", () => {
    expect(viewOf([sent("A"), completed("A"), shown("A")], ME)).toEqual({
      state: "none",
      marks: ["A"],
    });
    expect(viewOf([sent("A"), ended("B", { replaced: ["A"] })], ME)).toMatchObject({
      state: "none",
    });
  });

  it("見せた成立の照合値に、置き換えた分も入れる", () => {
    expect(viewOf([shown("B", { replaced: ["A"] })], ME).marks).toEqual(["A", "B"]);
  });

  it("別の人の記録と、30 日を過ぎた記録は読まない", () => {
    expect(viewOf([sent("A", { person: "q" })], ME)).toEqual({ state: "none", marks: [] });
    expect(viewOf([sent("A")], { person: "p", now: NOW + RECORD_LIFETIME_MS })).toEqual({
      state: "none",
      marks: [],
    });
  });
});

describe("sentOf", () => {
  // ----- 正常系 -----
  it("送り直しが重なっていても、最初に送った回の記録を返す", () => {
    const first = sent("A", { at: NOW - 2 });
    const again = sent("A", { at: NOW - 2, attempt: "a2", resent: true });

    expect(sentOf([sent("B"), again, first], ME, "A")).toEqual(first);
  });

  // ----- 異常系 -----
  it.each([
    ["記録が無ければ", []],
    ["別の人の記録なら", [sent("A", { person: "q" })]],
    ["もう成立していれば", [sent("A"), completed("A")]],
  ])("%s、null を返す", (_, records) => {
    expect(sentOf(records, ME, "A")).toBeNull();
  });
});

describe("finishOf", () => {
  // ----- 正常系 -----
  it.each([
    ["成立した記録があれば", [completed("A")], "already-completed"],
    ["成立を見せた後なら", [shown("A")], "already-completed"],
    ["終わらせた記録があれば", [ended("A")], "already-ended"],
    ["成立と終わりの記録が両方あれば", [ended("A"), completed("A")], "already-completed"],
    ["送った記録だけなら", [sent("A")], null],
    ["ほかの操作の記録だけなら", [completed("B"), ended("C")], null],
    ["別の人の記録だけなら", [ended("A", { person: "q" })], null],
  ])("%s、片付いたかを返す", (_, records, finish) => {
    expect(finishOf(records, ME, "A")).toBe(finish);
  });
});

describe("reserve", () => {
  // ----- 正常系 -----
  it("見えていた成立の頭とともに、送る内容を記録する", () => {
    const recorded = { content: [["code", "X"]] as const, target: "t" };

    expect(reserve([shown("123456789")], ME, request("A"), recorded)).toEqual({
      stop: null,
      change: {
        add: [sent("A", { ...recorded, seenThen: ["12345678"] })],
        remove: [],
      },
    });
  });

  it("送り直すときは、最初の時刻と内容を引き継ぎ、前の回の記録を消す", () => {
    const first = sent("A", { content: [["code", "X"]], target: "t", seenThen: ["B"] });
    const later = { person: "p", now: NOW + 1 };

    expect(reserve([first], later, request("A", { attempt: "a2" }), EMPTY)).toEqual({
      stop: null,
      change: { add: [{ ...first, attempt: "a2", resent: true }], remove: [first] },
    });
  });

  it("覆われた残りと、別の人の記録を片付ける。別の人の見せた記録は残す", () => {
    const covered = [sent("B"), completed("C")];
    const theirs = sent("D", { person: "q" });
    const records = [
      ...covered,
      shown("C"),
      ended("B"),
      theirs,
      shown("E", { person: "q" }),
      sent("F", { at: NOW - RECORD_LIFETIME_MS }),
    ];

    expect(reserve(records, ME, request("A"), EMPTY).change.remove).toEqual([...covered, theirs]);
  });

  it("古い画面を止める操作では、返事の順と失われる返事によらず、2 件目が成立しない", () => {
    const { states, violations } = explore({
      tabs: 2,
      losses: 2,
      swaps: 0,
      jumps: 0,
      steps: 15,
      stopsOutdated: true,
    });

    expect(violations).toEqual({});
    expect(states).toBeGreaterThan(10_000);
  }, 60_000);

  it("古い画面を止めない操作で 2 件目が成立するのは、成立の後に古い画面から送ったときだけ", () => {
    const { states, violations } = explore({
      tabs: 2,
      losses: 2,
      swaps: 0,
      jumps: 0,
      steps: 14,
      stopsOutdated: false,
    });

    expect(Object.keys(violations)).toEqual(["知らない成立の後に、2 件目が成立する"]);
    expect(states).toBeGreaterThan(10_000);
  }, 60_000);

  it("人が入れ替わり、時間が大きく進んでも、守られる", () => {
    const bounds = { tabs: 2, steps: 10, losses: 1, swaps: 2, jumps: 2, stopsOutdated: true };
    const { states, violations } = explore(bounds);

    expect(violations).toEqual({});
    expect(states).toBeGreaterThan(10_000);
  }, 60_000);

  // ----- 異常系 -----
  it.each([
    ["同じ操作が成立している", [completed("A")], "already-completed"],
    ["同じ操作の成立を見せている", [shown("A")], "already-completed"],
    ["同じ操作を終わらせている", [ended("A")], "already-ended"],
    ["別の操作の結果が分からない", [sent("B")], "unsettled"],
    ["別の操作の成立を見せていない", [completed("B")], "unsettled"],
    ["送り直しの前に、別の操作が成立している", [sent("A"), shown("B")], "unsettled"],
    ["送り直せる時間を過ぎている", [sent("A", { at: NOW - RESEND_LIMIT_MS })], "expired"],
  ] as const)("%s なら、何も変えずに止める", (_, records, stop) => {
    expect(reserve(records, ME, request("A"), EMPTY)).toEqual({ stop, change: NOTHING });
  });

  it("古い画面を止める操作では、画面の知らない成立があれば止める", () => {
    const guarded = request("A", { stopsOutdated: true });

    expect(reserve([shown("B")], ME, guarded, EMPTY).stop).toBe("outdated");
    expect(reserve([shown("B")], ME, { ...guarded, known: ["B"] }, EMPTY).stop).toBeNull();
    expect(reserve([shown("B")], ME, request("A"), EMPTY).stop).toBeNull();
  });

  it("終わらせた操作のキーは、24 時間たっても通さない", () => {
    const record = sent("A");
    const { add } = end([record], ME, ["A"]);

    expect(reserve(add, { person: "p", now: NOW + 24 * HOUR_MS }, request("A"), EMPTY).stop).toBe(
      "already-ended",
    );
  });
});

describe("clear", () => {
  // ----- 正常系 -----
  it("自分の回の記録が届いていれば、その記録を返す", () => {
    const record = sent("A", { content: [["code", "X"]] });

    expect(clear([record], ME, request("A"))).toEqual({
      stop: null,
      record,
    });
  });

  // ----- 異常系 -----
  it.each([
    ["同じ操作が成立している", [sent("A"), completed("A")], "already-completed"],
    ["記録が無い", [], "record-missing"],
    ["別の回の記録しか無い", [sent("A", { attempt: "a2" })], "record-missing"],
    ["送り直せる時間を過ぎている", [sent("A", { at: NOW - RESEND_LIMIT_MS })], "expired"],
  ] as const)("%s なら、記録を変えずに止める", (_, records, stop) => {
    expect(clear(records, ME, request("A"))).toEqual({ stop, change: NOTHING });
  });

  it.each([
    ["別の送信と並んだ", sent("B"), request("A"), "collided", "collided"],
    [
      "画面の知らない成立がある",
      shown("B"),
      request("A", { stopsOutdated: true }),
      "outdated",
      "unsettled",
    ],
    [
      "押した後に別の操作が成立した",
      shown("B"),
      request("A"),
      "collided-with-completed",
      "unsettled",
    ],
  ] as const)("%s なら止め、最初の回なら自分の記録を消す", (_, other, asked, stop, stopAgain) => {
    const first = sent("A");
    const again = sent("A", { resent: true });

    expect(clear([first, other], ME, asked)).toEqual({
      stop,
      change: { add: [], remove: [first] },
    });
    expect(clear([again, other], ME, asked)).toEqual({ stop: stopAgain, change: NOTHING });
  });

  it("送り直した後に、画面の知らない成立を見せていても、送る前からあった成立なら、古い画面として止め、了承した後は続ける", () => {
    const again = sent("A", { resent: true, seenThen: ["B"] });

    expect(clear([again, shown("B")], ME, request("A", { stopsOutdated: true }))).toEqual({
      stop: "outdated",
      change: NOTHING,
    });
    expect(
      clear([again, shown("B")], ME, request("A", { stopsOutdated: true, known: ["B"] })),
    ).toEqual({ stop: null, record: again });
  });

  it("画面が知っている成立は、最初の回なら止める理由にしない。送り直しなら止める", () => {
    const asked = request("A", { known: ["B"] });

    expect(clear([sent("A"), shown("B")], ME, asked).stop).toBeNull();
    expect(clear([sent("A", { resent: true }), shown("B")], ME, asked).stop).toBe("unsettled");
  });
});

describe("settle", () => {
  const record = sent("A");

  // ----- 正常系 -----
  it("成立なら、成立の記録に置き換え、最初の時刻を引き継ぐ", () => {
    expect(settle(record, { kind: "completed", receipt: "R-1" })).toEqual({
      add: [completed("A", "R-1")],
      remove: [record],
    });
  });

  it("最初の回の拒否なら、自分の記録を消す", () => {
    expect(settle(record, { kind: "refused" })).toEqual({ add: [], remove: [record] });
  });

  it.each([
    ["結果が分からない", record, { kind: "open" }],
    ["送り直した回の拒否", sent("A", { resent: true }), { kind: "refused" }],
  ] as const)("%s なら、記録を残す", (_, subject, outcome) => {
    expect(settle(subject, outcome)).toEqual(NOTHING);
  });
});

describe("acknowledge", () => {
  // ----- 正常系 -----
  it("成立の記録があれば、見せた記録に置き換える", () => {
    const records = [sent("A"), completed("A")];

    expect(acknowledge(records, { person: "p", now: NOW + 1 }, "A", false)).toEqual({
      add: [shown("A", { at: NOW + 1 })],
      remove: records,
    });
  });

  it("証拠があれば、送った記録しか無くても見せたとする", () => {
    expect(acknowledge([sent("A")], ME, "A", true).add).toEqual([shown("A")]);
  });

  it("前に見せた分を新しい順に 8 つまで引き継ぎ、別の人の見せた記録も消す", () => {
    const old = shown("B", { at: NOW - 2, replaced: ["1", "2", "3", "4", "5", "6", "7", "8"] });
    const newer = shown("C", { at: NOW - 1, replaced: ["B"] });
    const theirs = shown("D", { person: "q" });
    const change = acknowledge([completed("A"), old, newer, theirs], ME, "A", false);

    expect(change.add).toEqual([
      shown("A", { replaced: ["C", "B", "1", "2", "3", "4", "5", "6"] }),
    ]);
    expect(change.remove).toEqual([completed("A"), old, newer, theirs]);
  });

  it("もう見せていれば、残りだけを消す", () => {
    const rest = sent("A");

    expect(acknowledge([rest, shown("A")], ME, "A", true)).toEqual({ add: [], remove: [rest] });
  });

  it("並んだ別の送信には触れない", () => {
    expect(acknowledge([completed("A"), sent("B")], ME, "A", false).remove).toEqual([
      completed("A"),
    ]);
  });

  // ----- 異常系 -----
  it.each([
    ["証拠が無く、送った記録しか無い", [sent("A")], false],
    ["証拠が無く、記録も無い", [], false],
    ["証拠はあるが、記録が無い", [], true],
  ] as const)("%s なら、何も変えない", (_, records, isProven) => {
    expect(acknowledge(records, ME, "A", isProven)).toEqual(NOTHING);
  });
});

describe("end", () => {
  // ----- 正常系 -----
  it("並んだ送信を、1 つの記録にまとめて終わらせる", () => {
    const records = [sent("A"), sent("B", { at: NOW + 1 })];

    expect(end(records, ME, ["A", "B"])).toEqual({
      add: [ended("A", { at: NOW + 1, replaced: ["B"] })],
      remove: records,
    });
  });

  it("前に終わらせた分を引き継ぎ、時刻はいちばん新しいものにする", () => {
    const before = ended("B", { at: NOW + 5, replaced: ["C"] });

    expect(end([sent("A"), before], ME, ["A"]).add).toEqual([
      ended("A", { at: NOW + 5, replaced: ["B", "C"] }),
    ]);
  });

  // ----- 異常系 -----
  it("画面が見せていた分が残っていなければ、何も変えない", () => {
    expect(end([sent("A")], ME, ["B"])).toEqual(NOTHING);
  });
});

/** 総当たりの条件。 */
type Bounds = {
  readonly tabs: number;
  readonly steps: number;
  /** 失われてよい返事の数。 */
  readonly losses: number;
  /** ログインする人が入れ替わってよい回数。 */
  readonly swaps: number;
  /** 時間が大きく進んでよい回数。 */
  readonly jumps: number;
  readonly stopsOutdated: boolean;
};

type Phase =
  "cleared" | "completed" | "halted" | "idle" | "parallel" | "sent" | "shown" | "waiting";

type Tab = {
  readonly person: string;
  readonly key: string;
  readonly known: readonly string[];
  readonly phase: Phase;
  readonly refs: readonly string[];
  readonly attempt: string;
  /** この画面で成立を見た操作。 */
  readonly saw: readonly string[];
};

/** まだブラウザに届いていない返事。 */
type Reply = {
  readonly change: RecordChange;
  /** 受け取る画面。画面を変えない知らせなら null。 */
  readonly tab: number | null;
  readonly ref: string;
  /** 届いた後の画面。 */
  readonly phase: Phase;
  readonly reserves: boolean;
  readonly renewsKey: boolean;
};

type World = {
  readonly jar: ReadonlyMap<string, SubmissionRecord>;
  readonly replies: readonly Reply[];
  readonly tabs: readonly Tab[];
  readonly person: string;
  readonly now: number;
  readonly count: number;
  readonly losses: number;
  readonly jumps: number;
  readonly swaps: number;
  readonly retried: boolean;
  /** 接続先で成立した操作。 */
  readonly won: readonly string[];
  /** 本人が承知したか、記録が残らないと決めている操作。 */
  readonly accepted: readonly string[];
  readonly firstSentAt: ReadonlyMap<string, number>;
  readonly pressedAt: ReadonlyMap<string, number>;
  readonly shownAt: ReadonlyMap<string, number>;
};

type Violation =
  | "別の人の記録が見える"
  | "押した後に成立を見せたのに、2 件目が成立する"
  | "新しい送信へ進めない"
  | "知らない成立の後に、2 件目が成立する"
  | "見せていない成立の記録が消える"
  | "送り直せる時間を過ぎて送る"
  | "返事の順で、読める状態が変わる";

const PEOPLE = ["p", "q"];

const union = (...lists: readonly (readonly string[])[]) => [...new Set(lists.flat())].sort();

const nameOf = (record: SubmissionRecord) =>
  `${record.kind}:${record.ref}:${record.kind === "sent" ? record.attempt : ""}`;

const land = (jar: World["jar"], { add, remove }: RecordChange): World["jar"] => {
  const next = new Map(jar);
  for (const record of remove) next.delete(nameOf(record));
  for (const record of add) next.set(nameOf(record), record);

  return next;
};

const refsIn = (view: SubmissionView): readonly string[] => {
  if (view.state === "none") return [];

  return view.state === "parallel" ? view.refs : [view.ref];
};

const ordersOf = <T>(items: readonly T[]): readonly (readonly T[])[] =>
  items.length < 2
    ? [items]
    : items.flatMap((item, index) =>
        ordersOf(items.toSpliced(index, 1)).map((rest) => [item, ...rest]),
      );

/**
 * 時刻を、いまからの隔たりの時間数と前後の順だけに直して、同じ場面を 1 つに畳む。
 */
const fingerprint = (world: World): string => {
  const text = JSON.stringify([
    [...world.jar.values()].map((record) => JSON.stringify(record)).sort(),
    world.replies.map((reply) => JSON.stringify(reply)).sort(),
    world.tabs.map((tab) => JSON.stringify(tab)).sort(),
    world.person,
    [world.losses, world.jumps, world.swaps, world.retried],
    [world.won, world.accepted],
    [world.firstSentAt, world.pressedAt, world.shownAt].map((entries) => [...entries]),
  ]);
  const times = [...new Set(text.match(/1[89]\d{11}/g))].sort();

  return text.replace(/1[89]\d{11}/g, (time) => {
    const hours = Math.floor((world.now - Number(time)) / HOUR_MS);

    return `${times.indexOf(time)}/${hours}`;
  });
};

/**
 * 画面の操作と、返事の届く順と、失われる返事を総当たりし、守られなかったことを集める。
 */
const explore = (bounds: Bounds) => {
  const violations = new Map<Violation, string>();
  const visited = new Map<string, number>();

  const visit = (world: World, stepsLeft: number, trail: readonly string[]): void => {
    const print = fingerprint(world);
    if ((visited.get(print) ?? -1) >= stepsLeft) return;
    visited.set(print, stepsLeft);

    const report = (violation: Violation, step = "") => {
      if (!violations.has(violation)) violations.set(violation, [...trail, step].join(" > "));
    };
    inspect(world, bounds, report);
    if (stepsLeft === 0) return;
    for (const [step, change] of movesOf(world, bounds, report)) {
      visit({ ...world, now: world.now + 1, ...change }, stepsLeft - 1, [...trail, step]);
    }
  };

  visit(
    {
      jar: new Map(),
      replies: [],
      tabs: [],
      person: "p",
      now: NOW,
      count: 0,
      losses: 0,
      jumps: 0,
      swaps: 0,
      retried: false,
      won: [],
      accepted: [],
      firstSentAt: new Map(),
      pressedAt: new Map(),
      shownAt: new Map(),
    },
    bounds.steps,
    [],
  );

  return { states: visited.size, violations: Object.fromEntries(violations) };
};

type Report = (violation: Violation, step?: string) => void;

/** どの組からでも、開いて案内に従えば、新しい送信を記録できるか。 */
const canStartOver = (world: World, { stopsOutdated }: Bounds): boolean => {
  const viewer = { person: world.person, now: world.now };
  let jar = world.jar;
  for (let turn = 0; turn < 6; turn += 1) {
    const records = [...jar.values()];
    const view = viewOf(records, viewer);
    if (view.state === "none") {
      const fresh = request("new", { known: view.marks, stopsOutdated });

      return reserve(records, viewer, fresh, EMPTY).stop === null;
    }
    jar = land(
      jar,
      view.state === "completed"
        ? acknowledge(records, viewer, view.ref, false)
        : end(records, viewer, refsIn(view)),
    );
  }

  return false;
};

const inspect = (world: World, bounds: Bounds, report: Report): void => {
  if (!canStartOver(world, bounds)) report("新しい送信へ進めない");

  if (world.replies.length > 1 && world.replies.length < 5) {
    const endings = ordersOf(world.replies).map((replies) => {
      const jar = replies.reduce((before, { change }) => land(before, change), world.jar);

      return JSON.stringify(
        PEOPLE.map((person) => viewOf([...jar.values()], { person, now: world.now })),
      );
    });
    if (new Set(endings).size > 1) report("返事の順で、読める状態が変わる");
  }

  const view = viewOf([...world.jar.values()], { person: world.person, now: world.now });
  if ([...refsIn(view), ...view.marks].some((ref) => !ref.endsWith(world.person))) {
    report("別の人の記録が見える");
  }

  if (world.replies.length > 0) return;
  const recorded = new Set([...world.jar.values()].map(({ ref }) => ref));
  const lost = world.won.filter(
    (ref) =>
      ref.endsWith(world.person) &&
      !world.accepted.includes(ref) &&
      !recorded.has(ref) &&
      !world.tabs.some(
        (tab) => tab.saw.includes(ref) || (tab.phase === "shown" && tab.refs.includes(ref)),
      ),
  );
  if (lost.length > 0) report("見せていない成立の記録が消える", lost.join());
};

type Move = readonly [step: string, change: Partial<World>];

const movesOf = (world: World, bounds: Bounds, report: Report): readonly Move[] => [
  ...surroundingMoves(world, bounds),
  ...world.tabs.flatMap((tab, index) =>
    tab.person === world.person ? tabMoves(world, bounds, report, tab, index) : [],
  ),
  ...world.replies.flatMap((reply, index) => replyMoves(world, bounds, reply, index)),
];

const surroundingMoves = (world: World, bounds: Bounds): readonly Move[] => {
  const moves: Move[] = [];
  const { person, now } = world;
  if (world.tabs.length < bounds.tabs) {
    const view = viewOf([...world.jar.values()], { person, now });
    const tab: Tab = {
      person,
      key: `K${world.count}${person}`,
      known: view.marks,
      phase: view.state === "none" ? "idle" : view.state,
      refs: refsIn(view),
      attempt: "",
      saw: world.won.filter((ref) => view.marks.includes(ref)),
    };
    moves.push(["開く", { count: world.count + 1, tabs: [...world.tabs, tab] }]);
  }
  if (world.jumps < bounds.jumps) {
    for (const hours of [22, 23]) {
      moves.push([`${hours} 時間後`, { jumps: world.jumps + 1, now: now + hours * HOUR_MS }]);
    }
    if (world.replies.length === 0) {
      const later = now + RECORD_LIFETIME_MS;
      moves.push([
        "30 日後",
        {
          jumps: world.jumps + 1,
          now: later,
          jar: new Map([...world.jar].filter(([, record]) => later < expiresAt(record))),
          firstSentAt: new Map(),
          accepted: union(
            world.accepted,
            world.won,
            world.tabs.map(({ key }) => key),
          ),
        },
      ]);
    }
  }
  if (world.swaps < bounds.swaps) {
    moves.push(["別の人", { swaps: world.swaps + 1, person: person === "p" ? "q" : "p" }]);
  }

  return moves;
};

const withTab = (world: World, index: number, change: Partial<Tab>): readonly Tab[] =>
  world.tabs.map((tab, at) => (at === index ? { ...tab, ...change } : tab));

const tabMoves = (
  world: World,
  { stopsOutdated }: Bounds,
  report: Report,
  tab: Tab,
  index: number,
): readonly Move[] => {
  const { person, now } = world;
  const viewer = { person, now };
  const records = [...world.jar.values()];
  const waits = (reply: Partial<Reply> & Pick<Reply, "change" | "ref">, change: Partial<Tab>) => ({
    replies: [
      ...world.replies,
      { tab: index, phase: "halted" as const, reserves: false, renewsKey: false, ...reply },
    ],
    tabs: withTab(world, index, { phase: "waiting", ...change }),
  });
  const asked = (ref: string, turn: string) =>
    request(ref, { attempt: turn, known: tab.known, stopsOutdated });
  const attempt = `i${world.count}`;

  switch (tab.phase) {
    case "idle": {
      const { stop, change } = reserve(records, viewer, asked(tab.key, attempt), EMPTY);
      if (stop !== null) return [];

      return [
        [
          `${index} 押す`,
          {
            ...waits(
              { change, ref: tab.key, phase: "cleared", reserves: true },
              { attempt, known: union(tab.known, [tab.key]) },
            ),
            count: world.count + 1,
            pressedAt: new Map(world.pressedAt).set(tab.key, now),
          },
        ],
      ];
    }
    case "sent":
    case "parallel": {
      const moves: Move[] = [];
      const [ref = ""] = tab.refs;
      const view = viewOf(records, viewer);
      if (tab.phase === "sent" && view.state === "sent" && view.ref === ref) {
        const { stop, change } = reserve(records, viewer, asked(ref, attempt), EMPTY);
        if (stop === null) {
          moves.push([
            `${index} 確かめる`,
            {
              ...waits({ change, ref, phase: "cleared", reserves: true }, { attempt, key: ref }),
              count: world.count + 1,
            },
          ]);
        }
      }
      const change = end(records, viewer, tab.refs);
      if (change.add.length > 0) {
        moves.push([
          `${index} 新しく始める`,
          { ...waits({ change, ref }, {}), accepted: union(world.accepted, tab.refs) },
        ]);
      }

      return moves;
    }
    case "cleared":
      return sendMoves(world, stopsOutdated, report, tab, index);
    case "halted": {
      if (world.retried) return [];
      const { marks } = viewOf(records, viewer);
      const moves: Move[] = [
        [`${index} そのまま`, { retried: true, tabs: withTab(world, index, { phase: "idle" }) }],
      ];
      if (stopsOutdated && marks.some((mark) => !tab.known.includes(mark))) {
        moves.push([
          `${index} それでも続ける`,
          {
            retried: true,
            accepted: union(world.accepted, marks),
            tabs: withTab(world, index, { phase: "idle", known: union(tab.known, marks) }),
          },
        ]);
      }

      return moves;
    }
    case "completed":
    case "shown": {
      const [ref = ""] = tab.refs;
      const change = acknowledge(records, viewer, ref, tab.phase === "shown");

      return [
        [
          `${index} 成立を見せた`,
          {
            ...waits(
              { change, ref, tab: null },
              {
                phase: "idle",
                key: `K${world.count}${person}`,
                known: union(tab.known, [ref]),
                saw: union(tab.saw, [ref]),
              },
            ),
            count: world.count + 1,
            shownAt: new Map([[ref, now], ...world.shownAt]),
          },
        ],
      ];
    }
    case "waiting":
      return [];
  }
};

const sendMoves = (
  world: World,
  stopsOutdated: boolean,
  report: Report,
  tab: Tab,
  index: number,
): readonly Move[] => {
  const { person, now } = world;
  const { key } = tab;
  const asked = request(key, { attempt: tab.attempt, known: tab.known, stopsOutdated });
  const clearance = clear([...world.jar.values()], { person, now }, asked);
  const answered = (reply: Pick<Reply, "change" | "phase" | "renewsKey">) => ({
    replies: [...world.replies, { ...reply, tab: index, ref: key, reserves: false }],
    tabs: withTab(world, index, { phase: "waiting" }),
  });
  if (clearance.stop !== null) {
    const { change, stop } = clearance;

    return [[`${index} ${stop}`, answered({ change, phase: "halted", renewsKey: false })]];
  }

  const { record } = clearance;
  if (record.person !== person || !key.endsWith(person)) report("別の人の記録が見える", "送る");
  const isAccepted = (ref: string) => world.accepted.includes(ref) || world.accepted.includes(key);
  if (now - (world.firstSentAt.get(key) ?? now) >= RESEND_LIMIT_MS && !isAccepted(key)) {
    report("送り直せる時間を過ぎて送る");
  }

  const isNew = !world.won.includes(key);
  const others = world.won.filter((ref) => isNew && ref.endsWith(person) && !isAccepted(ref));
  if (others.some((ref) => !tab.saw.includes(ref))) {
    report("知らない成立の後に、2 件目が成立する", `${index} 成立`);
  }
  const pressed = world.pressedAt.get(key) ?? 0;
  if (others.some((ref) => (world.shownAt.get(ref) ?? -1) >= pressed)) {
    report("押した後に成立を見せたのに、2 件目が成立する", `${index} 成立`);
  }

  const won = union(world.won, [key]);
  const firstSentAt = world.firstSentAt.has(key)
    ? world.firstSentAt
    : new Map(world.firstSentAt).set(key, now);
  const refusal = settle(record, { kind: "refused" });
  const isWithdrawn = refusal.remove.length > 0;
  const open = answered({
    change: settle(record, { kind: "open" }),
    phase: "halted",
    renewsKey: false,
  });
  const moves: Move[] = [
    [
      `${index} 成立`,
      {
        ...answered({
          change: settle(record, { kind: "completed", receipt: null }),
          phase: "shown",
          renewsKey: false,
        }),
        won,
        firstSentAt,
      },
    ],
    [
      `${index} 拒否`,
      answered({
        change: refusal,
        phase: isWithdrawn ? "idle" : "halted",
        renewsKey: isWithdrawn,
      }),
    ],
    [`${index} 成立して不明`, { ...open, won, firstSentAt }],
  ];

  return isNew ? [...moves, [`${index} 不明`, { ...open, firstSentAt }]] : moves;
};

const replyMoves = (world: World, bounds: Bounds, reply: Reply, index: number): readonly Move[] => {
  const { ref, tab } = reply;
  const replies = world.replies.toSpliced(index, 1);
  const jar = land(world.jar, reply.change);
  const receiver = tab === null ? undefined : world.tabs[tab];
  const isOthers = (key: string) => !key.endsWith(receiver?.person ?? "");
  const accepted =
    bounds.swaps > 0 && reply.reserves
      ? union(world.accepted, [...world.won, ...world.tabs.map(({ key }) => key)].filter(isOthers))
      : world.accepted;
  const moved = (phase: Phase) =>
    tab === null ? world.tabs : withTab(world, tab, { phase, refs: [ref] });
  const count = world.count + (reply.renewsKey ? 1 : 0);
  const tabs =
    tab !== null && receiver !== undefined && reply.renewsKey
      ? withTab(world, tab, {
          phase: reply.phase,
          refs: [ref],
          known: receiver.known.filter((known) => known !== ref),
          key: `K${world.count}${receiver.person}`,
        })
      : moved(reply.phase);
  const arrived: Move = [`届く ${ref}`, { jar, replies, accepted, count, tabs }];
  if (world.losses === bounds.losses) return [arrived];

  const losses = world.losses + 1;
  const lost: Move = [`失う ${ref}`, { replies, losses, tabs: moved("halted") }];
  if (tab === null) return [arrived, lost];

  return [
    arrived,
    lost,
    [`Cookie だけ届く ${ref}`, { jar, replies, accepted, losses, tabs: moved("halted") }],
    [`本文だけ届く ${ref}`, { replies, count, losses, tabs }],
  ];
};
