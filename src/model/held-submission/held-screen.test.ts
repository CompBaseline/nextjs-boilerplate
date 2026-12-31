import { isDeepStrictEqual } from "node:util";

import { describe, expect, it } from "vitest";
import {
  createHeldScreen,
  type HeldAction,
  type HeldEvent,
  type HeldPhase,
  type HeldScreen,
  type HeldSurroundings,
  type StoredHeld,
  stepHeldScreen,
  takesNew,
} from "./held-screen";
import { REREAD_TABLE, STEP_TABLE } from "./held-screen.fixture";

const PHASES: Readonly<Record<string, HeldPhase>> = {
  休み: "resting",
  未確認: "checking",
  無し: "clear",
  預けている: "sealing",
  送っている: "sending",
  戻した: "restored",
  確かめられない: "unverifiable",
  "成立・片付け待ち": "uncleared",
};
const EVENTS: Readonly<Record<string, HeldEvent["type"]>> = {
  現れる: "appear",
  "隠れる・離れる": "leave",
  隠す: "conceal",
  "押す:送る": "press-send",
  "押す:もう一度確かめる": "press-recheck",
  "押す:入力を修正してやり直す": "press-revise",
  "確かめ:開けた": "opened",
  "確かめ:登録は済んでいた": "found-completed",
  "確かめ:期限で消してよい": "found-expired",
  "確かめ:開けない・失敗・人が違う": "not-opened",
  "封:できた": "sealed",
  "封:できない": "seal-failed",
  "送信:成立": "completed",
  "送信:確定した断り": "refused",
  "送信:分からない": "unanswered",
  "送信:期限切れで送っていない": "expired-unsent",
  掃除が自分の単位を替えた: "swept",
  "保存の失敗:置く・回を増やす": "write-failed",
  "保存の失敗:成立の後に消す": "remove-completed-failed",
  "保存の失敗:ほかを消す": "remove-failed",
  "保存の失敗:壊れた物を消す": "remove-broken-failed",
};
const ACTIONS: Readonly<Record<string, HeldAction["type"]>> = {
  知らせを消す: "drop-notice",
  中身を捨てる: "drop-content",
  成立を覚える: "remember-completed",
  成立を見せる: "show-completed",
  成立を知らせるだけ: "tell-completed",
  中身を見せる: "show-content",
  断りを見せる: "show-refusal",
  送れなかったと見せる: "show-unsent",
  結果が分からないと見せる: "show-unanswered",
  途中でやめたと見せる: "show-interrupted",
  欄を開く: "open-fields",
  順番を取る: "take-slot",
  順番を返す: "return-slot",
  封を頼む: "request-seal",
  開けてもらう: "request-open",
  置く: "store",
  回を増やす: "update-round",
  送る: "send",
  成立の後に消す: "remove-completed",
  ほかを消す: "remove",
  壊れた物を消す: "remove-broken",
};
const FIRST = [
  "知らせを消す",
  "中身を捨てる",
  "成立を覚える",
  "成立を見せる",
  "成立を知らせるだけ",
];
const REREAD = "読み直して決める";

const CALM = {
  番号: "最後",
  封: "同じ",
  画面の回: "答えと同じ",
  送った時の組: "いまと同じ",
  その成立: "まだ知らせていない",
  保存値: "無い",
  順番: "空き",
  何回目の送信: "送り直し",
  戻した中身: "無い",
};
type Condition = keyof typeof CALM;
type Scene = Readonly<Record<Condition, string>>;

const CONDITIONS: Readonly<Record<Condition, readonly string[]>> = {
  番号: ["最後", "古い"],
  封: ["同じ", "違う"],
  画面の回: ["答えと同じ", "答えと違う", "開け直して未設定"],
  送った時の組: ["いまと同じ", "いまと違う"],
  その成立: ["まだ知らせていない", "もう知らせた"],
  保存値: [
    "無い",
    "同じ封",
    "同じ封だが回が進んだ",
    "違う封",
    "成立済み",
    "知らせたのに残った",
    "壊れた",
    "新しい版",
    "読めない",
  ],
  順番: ["空き", "取られている"],
  何回目の送信: ["送り直し", "初めて"],
  戻した中身: ["無い", "ある"],
};
const CONDITION_NAMES = Object.keys(CONDITIONS).filter(
  (name): name is Condition => name in CONDITIONS,
);
const REVISION = 5;
const PAIR = "pair";
const MINE = "mine";
const FRESH = "fresh";

const cellsOf = (table: string) =>
  table
    .trim()
    .split("\n")
    .map((line) => line.split(" | "));
const rereadRows = new Map(
  cellsOf(REREAD_TABLE).map(([stored = "", result = ""]) => [stored, result]),
);
const rows = cellsOf(STEP_TABLE).map(([phase = "", event = "", condition = "", result = ""]) => ({
  phase,
  event,
  allowed: new Map(
    condition === "いつも"
      ? []
      : condition.split("、").map((part): [string, string[]] => {
          const [name = "", values = ""] = part.split("=");
          return [name, values.split("か")];
        }),
  ),
  result,
}));
const pairs = [...new Set(rows.map(({ phase, event }) => `${phase} | ${event}`))].map((pair) =>
  pair.split(" | "),
);

/** 出来事が、その状態の画面には起こらない組。古い画面から届いても、何も変えない。 */
const NEVER_IN: Readonly<Record<string, readonly string[]>> = {
  現れる: [
    "未確認",
    "無し",
    "預けている",
    "送っている",
    "戻した",
    "確かめられない",
    "成立・片付け待ち",
  ],
  "押す:送る": ["休み"],
  "押す:もう一度確かめる": [
    "休み",
    "未確認",
    "無し",
    "預けている",
    "送っている",
    "戻した",
    "成立・片付け待ち",
  ],
  "押す:入力を修正してやり直す": [
    "休み",
    "未確認",
    "無し",
    "預けている",
    "送っている",
    "確かめられない",
    "成立・片付け待ち",
  ],
  "保存の失敗:置く・回を増やす": [
    "休み",
    "未確認",
    "無し",
    "預けている",
    "戻した",
    "確かめられない",
    "成立・片付け待ち",
  ],
};
const neverPairs = Object.entries(NEVER_IN).flatMap(([event, phases]) =>
  phases.map((phase) => [phase, event] as const),
);

const variedFor = (phase: string, event: string): readonly Condition[] => [
  "保存値",
  ...(["休み", "無し", "預けている", "送っている", "戻した", "確かめられない"].includes(phase)
    ? (["戻した中身"] as const)
    : []),
  ...(/^(確かめ|封|押す):/.test(event) ? (["番号"] as const) : []),
  ...(event.startsWith("送信:") ? (["封", "画面の回", "送った時の組"] as const) : []),
  ...(event === "送信:成立" ? (["その成立"] as const) : []),
  ...(event === "保存の失敗:置く・回を増やす" ? (["何回目の送信"] as const) : []),
  ...(event === "保存の失敗:成立の後に消す" ? (["封"] as const) : []),
  ...(event === "押す:送る" ? (["順番"] as const) : []),
];
const scenesOf = (names: readonly Condition[]): readonly Scene[] =>
  names.reduce<readonly Scene[]>(
    (scenes, name) =>
      scenes.flatMap((scene) => CONDITIONS[name].map((value) => ({ ...scene, [name]: value }))),
    [CALM],
  );

const storedAs = (value: string, seal: string): StoredHeld => {
  switch (value) {
    case "無い":
      return { kind: "none" };
    case "同じ封":
      return { kind: "item", seal, round: 3 };
    case "同じ封だが回が進んだ":
      return { kind: "item", seal, round: 4 };
    case "違う封":
      return { kind: "item", seal: "other", round: 1 };
    case "成立済み":
      return { kind: "settled", seal, round: 3 };
    case "知らせたのに残った":
      return { kind: "told", seal, round: 3 };
    case "壊れた":
      return { kind: "broken" };
    case "新しい版":
      return { kind: "newer" };
    case "読めない":
      return { kind: "unreadable" };
    default:
      throw new Error(`知らない保存値: ${value}`);
  }
};

const eventAs = (name: string, scene: Scene, seal: string): HeldEvent => {
  const type = EVENTS[name];
  const revision = scene.番号 === "最後" ? REVISION : REVISION - 1;
  const eventSeal = scene.封 === "同じ" ? seal : "another";

  switch (type) {
    case undefined:
      throw new Error(`知らない出来事: ${name}`);
    case "completed":
    case "refused":
    case "unanswered":
    case "expired-unsent":
      return {
        type,
        seal: eventSeal,
        round: scene.画面の回 === "答えと違う" ? 2 : 3,
        pair: scene.送った時の組 === "いまと同じ" ? PAIR : "sender",
        isTold: scene.その成立 === "もう知らせた",
      };
    case "sealed":
      return { type, revision, seal: FRESH };
    case "seal-failed":
    case "press-send":
    case "press-recheck":
    case "press-revise":
    case "opened":
    case "found-completed":
    case "found-expired":
    case "not-opened":
      return { type, revision };
    case "remove-completed-failed":
      return { type, seal: eventSeal };
    default:
      return { type };
  }
};

const sceneOf = (phaseName: string, eventName: string, scene: Scene) => {
  const phase = PHASES[phaseName];
  if (phase === undefined) throw new Error(`知らない状態: ${phaseName}`);
  const handlesSeal = ["checking", "sending", "restored", "uncleared"].includes(phase);
  const lastRound = scene.何回目の送信 === "初めて" ? 1 : 3;
  const screen: HeldScreen = {
    phase,
    revision: REVISION,
    pair: PAIR,
    seal: handlesSeal ? MINE : null,
    round: handlesSeal && scene.画面の回 !== "開け直して未設定" ? lastRound : 0,
    keepsContent: scene.戻した中身 === "ある",
    keepsCompleted: false,
  };

  return { screen, event: eventAs(eventName, scene, MINE), stored: storedAs(scene.保存値, MINE) };
};

const play = (phaseName: string, eventName: string, scene: Scene) => {
  const { screen, event, stored } = sceneOf(phaseName, eventName, scene);

  return stepHeldScreen(screen, event, {
    pair: PAIR,
    isShown: true,
    stored,
    slotFree: scene.順番 === "空き",
  });
};

const splitResult = (result: string) => {
  const [outcome = "", names = ""] = result.split("。");

  return { outcome, names: names === "" ? [] : names.split("、") };
};
const inTableOrder = (names: readonly string[]) => [
  ...FIRST.flatMap((first) => names.filter((name) => name === first)),
  ...names.filter((name) => !FIRST.includes(name)),
];
const rereadRowOf = (stored: string) => {
  const isItem = ["同じ封", "同じ封だが回が進んだ", "違う封"].includes(stored);
  const row = rereadRows.get(isItem ? "読める控えがある" : stored);
  if (row === undefined) throw new Error(`読み直しの行がありません: ${stored}`);

  return splitResult(row);
};

const outcomeOf = (phaseName: string, eventName: string, scene: Scene) => {
  const matched = rows.filter(
    ({ phase, event, allowed }) =>
      phase === phaseName &&
      event === eventName &&
      CONDITION_NAMES.every((name) => allowed.get(name)?.includes(scene[name]) ?? true),
  );
  const [row] = matched;
  if (row === undefined || matched.length !== 1) {
    throw new Error(`当たる行が ${matched.length} 件です: ${JSON.stringify(scene)}`);
  }

  const { outcome, names } = splitResult(row.result);
  if (outcome !== REREAD) return { outcome, names };

  const reread = rereadRowOf(scene.保存値);

  return { outcome: reread.outcome, names: inTableOrder([...names, ...reread.names]) };
};

/** 表の「すること」に、入力から決まる封、回、番号を付ける。 */
const actionOf = (name: string, eventName: string, scene: Scene): HeldAction => {
  const { event, stored } = sceneOf("休み", eventName, scene);
  const type = ACTIONS[name];
  const storedSeal = "seal" in stored ? stored.seal : "";
  const nextRound = "round" in stored ? stored.round + 1 : 0;

  switch (type) {
    case undefined:
      throw new Error(`知らないこと: ${name}`);
    case "request-seal":
      return { type, revision: REVISION + 1 };
    case "request-open":
      return { type, revision: REVISION + 1, seal: storedSeal };
    case "store":
      return { type, seal: FRESH, round: 1 };
    case "update-round":
      return { type, seal: MINE, round: nextRound };
    case "send":
      return event.type === "sealed"
        ? { type, seal: FRESH, round: 1 }
        : { type, seal: MINE, round: nextRound };
    case "remember-completed":
    case "show-completed":
    case "tell-completed":
    case "remove-completed":
    case "remove":
      return { type, seal: eventName.startsWith("送信:") && "seal" in event ? event.seal : MINE };
    default:
      return { type };
  }
};

const expectedOf = (phaseName: string, eventName: string, scene: Scene) => {
  const { screen, event, stored } = sceneOf(phaseName, eventName, scene);
  const { outcome, names } = outcomeOf(phaseName, eventName, scene);
  const actions = names.map((name) => actionOf(name, eventName, scene));
  const isKept = screen.keepsContent && !names.includes("中身を捨てる");
  if (outcome === "変えない") return [{ ...screen, keepsContent: isKept }, actions];

  const phase = PHASES[outcome.replace("→ ", "")];
  const isSealed = event.type === "sealed";
  const seals: Readonly<Record<string, string | null>> = {
    checking: "seal" in stored ? stored.seal : null,
    sending: isSealed ? FRESH : MINE,
    restored: MINE,
    uncleared: MINE,
  };
  const resentRound = "round" in stored ? stored.round + 1 : 0;
  const rounds: Readonly<Record<string, number>> = {
    sending: isSealed ? 1 : resentRound,
    restored: screen.round,
  };

  return [
    {
      phase,
      revision: REVISION + 1,
      pair: PAIR,
      seal: seals[phase ?? ""] ?? null,
      round: rounds[phase ?? ""] ?? 0,
      keepsContent: names.includes("中身を見せる") || isKept,
      keepsCompleted: false,
    },
    actions,
  ];
};

const calmSurroundings: HeldSurroundings = {
  pair: PAIR,
  isShown: true,
  stored: { kind: "none" },
  slotFree: true,
};
const item = (seal: string, round = 1): StoredHeld => ({ kind: "item", seal, round });
const restored: HeldScreen = {
  phase: "restored",
  revision: REVISION,
  pair: PAIR,
  seal: "mine",
  round: 0,
  keepsContent: true,
  keepsCompleted: false,
};

const CONCEALED: HeldScreen = {
  phase: "resting",
  revision: REVISION + 1,
  pair: PAIR,
  seal: null,
  round: 0,
  keepsContent: false,
  keepsCompleted: false,
};
const clear: HeldScreen = {
  ...restored,
  phase: "clear",
  seal: null,
  keepsContent: false,
};

/** 描き直しの知らせより先に、出来事の側で気づく食い違い。 */
const OUT_OF_SIGHT: readonly (readonly [string, Partial<HeldSurroundings>])[] = [
  ["中身が見えていなければ", { isShown: false }],
  ["組が違えば", { pair: "another-pair" }],
];

describe("createHeldScreen", () => {
  // ----- 正常系 -----
  it("隠れている画面として始める", () => {
    expect(createHeldScreen(PAIR)).toMatchObject({ phase: "resting", pair: PAIR, seal: null });
  });
});

describe("stepHeldScreen", () => {
  // ----- 正常系 -----
  it("表の組と、起こらない組を合わせると、8 つの状態と 21 の出来事のすべての組になる", () => {
    const all = Object.keys(PHASES).flatMap((phase) =>
      Object.keys(EVENTS).map((event) => `${phase} | ${event}`),
    );
    const listed = [...pairs, ...neverPairs].map((pair) => pair.join(" | "));

    expect(listed.toSorted()).toEqual(all.toSorted());
  });

  it("表の行は、どれもどこかの場面に当たり、知らない条件を使わない", () => {
    const unused = rows.filter(({ phase, event, allowed }) => {
      const isKnown = [...allowed].every(([name, values]) =>
        CONDITION_NAMES.some(
          (known) => known === name && values.every((value) => CONDITIONS[known].includes(value)),
        ),
      );
      const isUsed = scenesOf(variedFor(phase, event)).some((scene) =>
        CONDITION_NAMES.every((name) => allowed.get(name)?.includes(scene[name]) ?? true),
      );

      return !isKnown || !isUsed;
    });

    expect(unused).toEqual([]);
    expect(rereadRows.size).toBe(cellsOf(REREAD_TABLE).length);
  });

  it.each(pairs)(
    "「%s」で「%s」を受けると、条件ごとに表の行のとおりに進む",
    (phase = "", event = "") => {
      const differing = scenesOf(variedFor(phase, event)).flatMap((scene) => {
        const wanted = expectedOf(phase, event, scene);
        const got = play(phase, event, scene);

        return isDeepStrictEqual(got, wanted) ? [] : [{ scene, got, wanted }];
      });

      expect(differing.slice(0, 3)).toEqual([]);
    },
  );

  it.each(neverPairs)("「%s」には起こらない「%s」を受けても、何も変えない", (phase, event) => {
    for (const scene of scenesOf(variedFor(phase, event))) {
      expect(play(phase, event, scene)).toEqual([sceneOf(phase, event, scene).screen, []]);
    }
  });

  it("送るたびに、同じ封の回を保存値から 1 つ進め、保存してから送る", () => {
    const [next, actions] = stepHeldScreen(
      restored,
      { type: "press-send", revision: REVISION },
      { ...calmSurroundings, stored: item("mine", 4) },
    );

    expect(next).toMatchObject({ phase: "sending", seal: "mine", round: 5 });
    expect(actions).toEqual([
      { type: "update-round", seal: "mine", round: 5 },
      { type: "send", seal: "mine", round: 5 },
    ]);
  });

  it("封が届いたら、その封を 1 回目として保存してから送る", () => {
    const sealing: HeldScreen = { ...createHeldScreen(PAIR), phase: "sealing", revision: 2 };

    const [next, actions] = stepHeldScreen(
      sealing,
      { type: "sealed", revision: 2, seal: "fresh" },
      calmSurroundings,
    );

    expect(next).toMatchObject({ phase: "sending", seal: "fresh", round: 1, revision: 3 });
    expect(actions).toEqual([
      { type: "store", seal: "fresh", round: 1 },
      { type: "return-slot" },
      { type: "send", seal: "fresh", round: 1 },
    ]);
  });

  it("開けてもらう頼みには、次の答えだけを受ける番号を付ける", () => {
    const [next, actions] = stepHeldScreen(
      createHeldScreen("before"),
      { type: "appear" },
      { ...calmSurroundings, stored: item("mine") },
    );

    expect(next).toEqual({
      phase: "checking",
      revision: 1,
      pair: PAIR,
      seal: "mine",
      round: 0,
      keepsContent: false,
      keepsCompleted: false,
    });
    expect(actions).toEqual([{ type: "request-open", revision: 1, seal: "mine" }]);
  });

  it.each(OUT_OF_SIGHT)("%s、届いた成立は知らせず、覚えるだけにして隠す", (_, apart) => {
    const [next, actions] = stepHeldScreen(
      { ...restored, phase: "sending", round: 1 },
      { type: "completed", seal: "mine", round: 1, pair: PAIR, isTold: false },
      { ...calmSurroundings, stored: item("mine"), ...apart },
    );

    expect(next).toEqual(CONCEALED);
    expect(actions).toEqual([
      { type: "drop-notice" },
      { type: "drop-content" },
      { type: "remember-completed", seal: "mine" },
    ]);
  });

  it.each(["leave", "conceal"] as const)("成立しても残した中身は、次の %s で捨てる", (type) => {
    const [kept, actions] = stepHeldScreen(
      { ...restored, phase: "sending", round: 1, keepsContent: false },
      {
        type: "completed",
        seal: "mine",
        round: 1,
        pair: PAIR,
        isTold: false,
        keepsContent: true,
      },
      { ...calmSurroundings, stored: item("mine") },
    );

    expect(kept).toMatchObject({ phase: "clear", keepsContent: true, keepsCompleted: true });
    expect(actions).toEqual([
      { type: "remember-completed", seal: "mine" },
      { type: "show-completed", seal: "mine" },
      { type: "remove-completed", seal: "mine" },
    ]);

    const [next, afterwards] = stepHeldScreen(kept, { type }, calmSurroundings);

    expect(next).toMatchObject({ keepsContent: false, keepsCompleted: false });
    expect(afterwards).toContainEqual({ type: "drop-content" });
  });

  it.each([
    { situation: "戻しただけで、送り直していない", phase: "restored", isTold: false },
    { situation: "成立をもう知らせた", phase: "sending", isTold: true },
  ] as const)("$situation送信の成立では、残すよう求めても中身を捨てる", ({ phase, isTold }) => {
    const [next, actions] = stepHeldScreen(
      { ...restored, phase, round: 1 },
      { type: "completed", seal: "mine", round: 1, pair: PAIR, isTold, keepsContent: true },
      { ...calmSurroundings, stored: item("mine") },
    );

    expect(next.keepsContent).toBe(false);
    expect(actions).toContainEqual({ type: "drop-content" });
  });

  it.each(["checking", "sending", "restored"] as const)(
    "%s の画面に、違う封の期限切れが届いても、画面は変えず、その封の控えだけを消す",
    (phase) => {
      const screen: HeldScreen = { ...restored, phase };

      const [next, actions] = stepHeldScreen(
        screen,
        { type: "expired-unsent", seal: "theirs", round: 1, pair: PAIR, isTold: false },
        { ...calmSurroundings, stored: item("theirs") },
      );

      expect(next).toEqual(screen);
      expect(actions).toEqual([{ type: "remove", seal: "theirs" }]);
    },
  );

  it.each(["checking", "sending", "restored"] as const)(
    "%s の画面に、違う封の成立が届いたら、画面は変えずに知らせ、その封の控えだけを消す",
    (phase) => {
      const screen: HeldScreen = { ...restored, phase };

      const [next, actions] = stepHeldScreen(
        screen,
        { type: "completed", seal: "theirs", round: 1, pair: PAIR, isTold: false },
        { ...calmSurroundings, stored: item("theirs") },
      );

      expect(next).toEqual(screen);
      expect(actions).toEqual([
        { type: "remember-completed", seal: "theirs" },
        { type: "tell-completed", seal: "theirs" },
        { type: "remove-completed", seal: "theirs" },
      ]);
    },
  );

  it.each(
    OUT_OF_SIGHT.flatMap(([situation, apart]) =>
      (
        [
          "checking",
          "clear",
          "sealing",
          "sending",
          "restored",
          "unverifiable",
          "uncleared",
        ] as const
      ).map((phase) => ({ situation, apart, phase })),
    ),
  )("$situation、$phase の画面は、答えを受けても控えを開けずに隠す", ({ apart, phase }) => {
    const [next, actions] = stepHeldScreen(
      { ...restored, phase, keepsContent: false },
      { type: "not-opened", revision: REVISION },
      { ...calmSurroundings, stored: item("theirs"), ...apart },
    );

    expect(next).toEqual(CONCEALED);
    expect(actions.map(({ type }) => type)).not.toContain("request-open");
  });

  it("現れると、いまの組で読み直す", () => {
    const [next, actions] = stepHeldScreen(
      CONCEALED,
      { type: "appear" },
      { ...calmSurroundings, pair: "another-pair", stored: item("theirs") },
    );

    expect(next).toMatchObject({ phase: "checking", pair: "another-pair", seal: "theirs" });
    expect(actions).toEqual([{ type: "request-open", revision: next.revision, seal: "theirs" }]);
  });

  it("現れたと届いても、中身が見えていなければ、休んだままにする", () => {
    expect(
      stepHeldScreen(
        CONCEALED,
        { type: "appear" },
        { ...calmSurroundings, isShown: false, stored: item("mine") },
      ),
    ).toEqual([CONCEALED, []]);
  });

  it("隠れている間に掃除が控えを消していれば、現れた後に、新しい送信を受ける", () => {
    const [swept] = stepHeldScreen(CONCEALED, { type: "swept" }, calmSurroundings);
    const [shown] = stepHeldScreen(swept, { type: "appear" }, calmSurroundings);
    const [next, actions] = stepHeldScreen(
      shown,
      { type: "press-send", revision: shown.revision },
      calmSurroundings,
    );

    expect(shown.phase).toBe("clear");
    expect(next.phase).toBe("sealing");
    expect(actions).toContainEqual({ type: "request-seal", revision: next.revision });
  });

  it("成立した後に残した中身で次の送信を始めたら、隠しても捨てず、送っていないと伝える", () => {
    const [sealing] = stepHeldScreen(
      { ...clear, keepsContent: true, keepsCompleted: true },
      { type: "press-send", revision: REVISION },
      calmSurroundings,
    );
    const [concealed, actions] = stepHeldScreen(sealing, { type: "conceal" }, calmSurroundings);

    expect(sealing.phase).toBe("sealing");
    expect(concealed.keepsContent).toBe(true);
    expect(actions).toEqual([
      { type: "drop-notice" },
      { type: "return-slot" },
      { type: "show-interrupted" },
    ]);
  });

  it("直している文は、隠しても捨てず、そのままページを離れたら捨てる", () => {
    const [concealed, first] = stepHeldScreen(
      { ...clear, keepsContent: true },
      { type: "conceal" },
      calmSurroundings,
    );
    const [left, second] = stepHeldScreen(concealed, { type: "leave" }, calmSurroundings);

    expect(concealed).toEqual({ ...CONCEALED, keepsContent: true });
    expect(first).toEqual([{ type: "drop-notice" }]);
    expect(left).toEqual(CONCEALED);
    expect(second).toEqual([{ type: "drop-content" }]);
  });

  // ----- 異常系 -----
  it.each(OUT_OF_SIGHT)("%s、送り直しの押下は、送らずに隠すだけにする", (_, apart) => {
    const [next, actions] = stepHeldScreen(
      restored,
      { type: "press-send", revision: REVISION },
      { ...calmSurroundings, stored: item("mine"), ...apart },
    );

    expect(next).toEqual(CONCEALED);
    expect(actions).toEqual([{ type: "drop-notice" }, { type: "drop-content" }]);
  });

  it.each(
    OUT_OF_SIGHT.flatMap(([situation, apart]) =>
      (["clear", "uncleared"] as const).map((phase) => ({ situation, apart, phase })),
    ),
  )(
    "$situation、$phase の画面で押した新しい送信は、送らずに欄を残し、送っていないと伝える",
    ({ apart, phase }) => {
      const [next, actions] = stepHeldScreen(
        { ...clear, phase, keepsContent: true },
        { type: "press-send", revision: REVISION },
        { ...calmSurroundings, ...apart },
      );

      expect(next).toEqual({ ...CONCEALED, keepsContent: true });
      expect(actions).toEqual([{ type: "drop-notice" }, { type: "show-interrupted" }]);
    },
  );

  it("描き直す前のボタンなら、隠すだけで、送っていないとは伝えない", () => {
    const [next, actions] = stepHeldScreen(
      clear,
      { type: "press-send", revision: REVISION - 1 },
      { ...calmSurroundings, isShown: false },
    );

    expect(next).toEqual(CONCEALED);
    expect(actions).toEqual([{ type: "drop-notice" }]);
  });

  it.each(OUT_OF_SIGHT)(
    "%s、封が届いても送らず、直している文を残して、送っていないと伝える",
    (_, apart) => {
      const [next, actions] = stepHeldScreen(
        { ...clear, phase: "sealing", keepsContent: true },
        { type: "sealed", revision: REVISION, seal: "fresh" },
        { ...calmSurroundings, slotFree: false, ...apart },
      );

      expect(next).toEqual({ ...CONCEALED, keepsContent: true });
      expect(actions).toEqual([
        { type: "drop-notice" },
        { type: "return-slot" },
        { type: "show-interrupted" },
      ]);
    },
  );

  it.each([
    {
      situation: "知らせ終えた控えが残る、片付け待ちの画面",
      phase: "uncleared",
      stored: { kind: "told", seal: "mine", round: 1 },
      tidying: { type: "remove-completed", seal: "mine" },
      failure: { type: "remove-completed-failed", seal: "mine" },
    },
    {
      situation: "知らせ終えた控えが残る画面",
      phase: "clear",
      stored: { kind: "told", seal: "mine", round: 1 },
      tidying: { type: "remove-completed", seal: "mine" },
      failure: { type: "remove-completed-failed", seal: "mine" },
    },
    {
      situation: "壊れた控えが残る画面",
      phase: "clear",
      stored: { kind: "broken" },
      tidying: { type: "remove-broken" },
      failure: { type: "remove-broken-failed" },
    },
  ] as const)(
    "$situationでは、送る押下を、残りを片付けてから受け、片付けられなければ送らない",
    ({ phase, stored, tidying, failure }) => {
      const around: HeldSurroundings = { ...calmSurroundings, stored };

      const [sealing, actions] = stepHeldScreen(
        { ...restored, phase, seal: phase === "uncleared" ? "mine" : null, keepsContent: false },
        { type: "press-send", revision: REVISION },
        around,
      );

      expect(sealing.phase).toBe("sealing");
      expect(actions).toEqual([
        tidying,
        { type: "take-slot" },
        { type: "request-seal", revision: sealing.revision },
      ]);

      for (const left of [stored, { kind: "unreadable" }, { kind: "none" }] as const) {
        const [next, afterFailure] = stepHeldScreen(sealing, failure, { ...around, stored: left });

        expect(next).toMatchObject({ phase: "unverifiable", revision: sealing.revision + 1 });
        expect(afterFailure).toEqual([{ type: "return-slot" }, { type: "show-unsent" }]);
      }
    },
  );

  it.each([
    { situation: "答えを待っていた送信", phase: "sending", seal: "mine", told: "show-completed" },
    {
      situation: "次の封を頼んでいる間に届いた、前の送信",
      phase: "sealing",
      seal: null,
      told: "tell-completed",
    },
  ] as const)(
    "$situationの成立を知らせた後に控えを消せなくても、確かめられないとはしない",
    ({ phase, seal, told }) => {
      const [cleared, actions] = stepHeldScreen(
        { ...restored, phase, seal, keepsContent: false },
        { type: "completed", seal: "mine", round: 1, pair: PAIR, isTold: false },
        { ...calmSurroundings, stored: item("mine") },
      );

      expect(cleared.phase).toBe("clear");
      expect(actions).toContainEqual({ type: told, seal: "mine" });
      expect(actions).toContainEqual({ type: "remove-completed", seal: "mine" });

      const [next, afterFailure] = stepHeldScreen(
        cleared,
        { type: "remove-completed-failed", seal: "mine" },
        { ...calmSurroundings, stored: { kind: "told", seal: "mine", round: 1 } },
      );

      expect(next).toMatchObject({ phase: "uncleared", seal: "mine" });
      expect(afterFailure).toEqual([]);
    },
  );

  it.each([
    {
      situation: "もう一度確かめた",
      phase: "unverifiable",
      event: { type: "press-recheck", revision: REVISION },
    },
    { situation: "現れた", phase: "resting", event: { type: "appear" } },
  ] as const)(
    "$situation画面が、壊れた控えを消せなければ、欄の中身を残して、確かめられないとする",
    ({ phase, event }) => {
      const around: HeldSurroundings = { ...calmSurroundings, stored: { kind: "broken" } };
      const [cleared, actions] = stepHeldScreen({ ...clear, phase }, event, around);

      expect(cleared.phase).toBe("clear");
      expect(actions).toEqual([{ type: "remove-broken" }]);

      const [next, afterFailure] = stepHeldScreen(
        cleared,
        { type: "remove-broken-failed" },
        around,
      );

      expect(next.phase).toBe("unverifiable");
      expect(afterFailure).toEqual([]);
    },
  );

  it("封を頼んでいる間に隠したら、現れた後に届いた封も使わない", () => {
    const [concealed] = stepHeldScreen(
      { ...clear, phase: "sealing" },
      { type: "conceal" },
      { ...calmSurroundings, slotFree: false },
    );
    const [shown] = stepHeldScreen(concealed, { type: "appear" }, calmSurroundings);

    for (const late of [
      { type: "sealed", revision: REVISION, seal: "late" },
      { type: "seal-failed", revision: REVISION },
    ] as const) {
      expect(stepHeldScreen(shown, late, calmSurroundings)).toEqual([shown, []]);
    }
  });

  it("次の封を頼んでいる間に、知らせ終えた成立がもう一度届き、控えを消せなければ、いまの送信をやめて、送っていないと伝える", () => {
    const around: HeldSurroundings = {
      ...calmSurroundings,
      stored: { kind: "told", seal: "mine", round: 1 },
    };
    const [sealing, actions] = stepHeldScreen(
      { ...restored, phase: "sealing", seal: null, keepsContent: false },
      { type: "completed", seal: "mine", round: 1, pair: PAIR, isTold: true },
      around,
    );

    expect(sealing.phase).toBe("sealing");
    expect(actions).toContainEqual({ type: "remove-completed", seal: "mine" });

    const [next, afterFailure] = stepHeldScreen(
      sealing,
      { type: "remove-completed-failed", seal: "mine" },
      around,
    );

    expect(next.phase).toBe("unverifiable");
    expect(afterFailure).toEqual([{ type: "return-slot" }, { type: "show-unsent" }]);
  });

  it.each(
    OUT_OF_SIGHT.flatMap(([situation, apart]) =>
      (["opened", "found-completed"] as const).map((type) => ({ situation, apart, type })),
    ),
  )("$situation、控えの答え（$type）を見せず、知らせず、控えも消さない", ({ apart, type }) => {
    const [next, actions] = stepHeldScreen(
      { ...restored, phase: "checking", keepsContent: false },
      { type, revision: REVISION },
      { ...calmSurroundings, stored: item("mine"), ...apart },
    );

    expect(next).toEqual(CONCEALED);
    expect(actions).toEqual([{ type: "drop-notice" }]);
  });

  it("見える物が変わらなければ、受け取った画面をそのまま返す", () => {
    const [next, actions] = stepHeldScreen(
      restored,
      { type: "press-send", revision: REVISION - 1 },
      calmSurroundings,
    );

    expect(next).toBe(restored);
    expect(actions).toEqual([]);
  });
});

describe("takesNew", () => {
  // ----- 正常系 -----
  it.each([
    ["clear", true],
    ["uncleared", true],
    ["resting", false],
    ["checking", false],
    ["sealing", false],
    ["sending", false],
    ["restored", false],
    ["unverifiable", false],
  ] as const)("%s の画面なら %s と答える", (phase, expected) => {
    expect(takesNew({ ...createHeldScreen("pair"), phase })).toBe(expected);
  });
});
