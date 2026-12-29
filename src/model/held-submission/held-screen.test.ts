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
  組が替わったと分かる: "pair-changed",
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
};
const ACTIONS: Readonly<Record<string, HeldAction["type"]>> = {
  中身を捨てる: "drop-content",
  成立を覚える: "remember-completed",
  知らせ待ちに入れる: "keep-untold",
  成立を見せる: "show-completed",
  成立を知らせるだけ: "tell-completed",
  中身を見せる: "show-content",
  断りを見せる: "show-refusal",
  送れなかったと見せる: "show-unsent",
  結果が分からないと見せる: "show-unanswered",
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
  "中身を捨てる",
  "成立を覚える",
  "知らせ待ちに入れる",
  "成立を見せる",
  "成立を知らせるだけ",
];
const REREAD = "読み直して決める";

const CALM = {
  番号: "最後",
  封: "同じ",
  画面の回: "答えと同じ",
  送った時の組: "いまと同じ",
  送った時の単位: "答えと同じ封",
  保存値: "無い",
  ほかの回: "飛んでいない",
  順番: "空き",
  この画面の同じ封の送信: "無い",
  何回目の送信: "送り直し",
  戻した中身: "無い",
  知らせていない成立: "無い",
};
type Condition = keyof typeof CALM;
type Scene = Readonly<Record<Condition, string>>;

const CONDITIONS: Readonly<Record<Condition, readonly string[]>> = {
  番号: ["最後", "古い"],
  封: ["同じ", "違う"],
  画面の回: ["答えと同じ", "答えと違う", "開け直して未設定"],
  送った時の組: ["いまと同じ", "いまと違う"],
  送った時の単位: ["答えと同じ封", "違う封", "無い", "壊れた", "新しい版", "読めない"],
  保存値: [
    "無い",
    "同じ封",
    "同じ封だが回が進んだ",
    "違う封",
    "成立済み",
    "壊れた",
    "新しい版",
    "読めない",
  ],
  ほかの回: ["飛んでいない", "飛んでいる"],
  順番: ["空き", "取られている"],
  この画面の同じ封の送信: ["無い", "飛んでいる"],
  何回目の送信: ["送り直し", "初めて"],
  戻した中身: ["無い", "ある"],
  知らせていない成立: ["無い", "ある"],
};
const CONDITION_NAMES = Object.keys(CONDITIONS).filter(
  (name): name is Condition => name in CONDITIONS,
);
const REVISION = 5;
const PAIR = "pair";
const UNTOLD = "untold";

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

const variedFor = (phase: string, event: string): readonly Condition[] => [
  "保存値",
  "知らせていない成立",
  ...(["無し", "預けている", "送っている", "戻した", "確かめられない"].includes(phase)
    ? (["戻した中身"] as const)
    : []),
  ...(/^(確かめ|封|押す):/.test(event) ? (["番号"] as const) : []),
  ...(event.startsWith("送信:")
    ? (["封", "画面の回", "送った時の組", "送った時の単位", "ほかの回"] as const)
    : []),
  ...(event === "保存の失敗:置く・回を増やす" ? (["何回目の送信"] as const) : []),
  ...(event === "保存の失敗:成立の後に消す" ? (["封"] as const) : []),
  ...(event === "押す:送る" ? (["順番", "この画面の同じ封の送信"] as const) : []),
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
    case "答えと同じ封":
      return { kind: "item", seal, round: 3 };
    case "同じ封だが回が進んだ":
      return { kind: "item", seal, round: 4 };
    case "違う封":
      return { kind: "item", seal: "other", round: 1 };
    case "成立済み":
      return { kind: "settled", seal, round: 3 };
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

const eventAs = (name: string, scene: Scene, seal: string, stored: StoredHeld): HeldEvent => {
  const type = EVENTS[name];
  const revision = scene.番号 === "最後" ? REVISION : REVISION - 1;
  const eventSeal = scene.封 === "同じ" ? seal : "another";

  switch (type) {
    case undefined:
      throw new Error(`知らない出来事: ${name}`);
    case "completed":
    case "refused":
    case "unanswered":
    case "expired-unsent": {
      const isSamePair = scene.送った時の組 === "いまと同じ";

      return {
        type,
        seal: eventSeal,
        round: scene.画面の回 === "答えと違う" ? 2 : 3,
        pair: isSamePair ? PAIR : "sender",
        storedForSender: isSamePair ? stored : storedAs(scene.送った時の単位, eventSeal),
        othersAwait: scene.ほかの回 === "飛んでいる",
      };
    }
    case "sealed":
      return { type, revision, seal: "fresh" };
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

const play = (phaseName: string, eventName: string, scene: Scene) => {
  const phase = PHASES[phaseName];
  if (phase === undefined) throw new Error(`知らない状態: ${phaseName}`);
  const handlesSeal = ["checking", "sending", "restored", "uncleared"].includes(phase);
  const seal = "mine";
  const lastRound = scene.何回目の送信 === "初めて" ? 1 : 3;
  const screen: HeldScreen = {
    phase,
    revision: REVISION,
    pair: PAIR,
    seal: handlesSeal ? seal : null,
    round: handlesSeal && scene.画面の回 !== "開け直して未設定" ? lastRound : 0,
    keepsContent: scene.戻した中身 === "ある",
  };
  const stored = storedAs(scene.保存値, seal);
  const [next, actions] = stepHeldScreen(screen, eventAs(eventName, scene, seal, stored), {
    pair: PAIR,
    stored,
    untold: scene.知らせていない成立 === "ある" ? [UNTOLD] : [],
    slotFree: scene.順番 === "空き",
    awaitsAnswer: scene.この画面の同じ封の送信 === "飛んでいる",
  });

  return {
    phase: next.phase,
    isSameLook: next.revision === screen.revision && next.round === screen.round,
    actions: actions.map(({ type }) => type),
  };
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

const expectedOf = (phaseName: string, eventName: string, scene: Scene) => {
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
  if (outcome === "変えない") {
    return { phase: PHASES[phaseName], isSameLook: true, actions: names };
  }
  if (outcome !== REREAD) {
    return { phase: PHASES[outcome.replace("→ ", "")], isSameLook: false, actions: names };
  }

  const reread = rereadRowOf(scene.保存値);
  const told = scene.知らせていない成立 === "ある" ? ["成立を知らせるだけ"] : [];

  return {
    phase: PHASES[reread.outcome.replace("→ ", "")],
    isSameLook: false,
    actions: inTableOrder([...names, ...told, ...reread.names]),
  };
};

const calmSurroundings: HeldSurroundings = {
  pair: PAIR,
  stored: { kind: "none" },
  untold: [],
  slotFree: true,
  awaitsAnswer: false,
};
const item = (seal: string, round = 1): StoredHeld => ({ kind: "item", seal, round });
const restored: HeldScreen = {
  phase: "restored",
  revision: REVISION,
  pair: PAIR,
  seal: "mine",
  round: 0,
  keepsContent: true,
};

describe("createHeldScreen", () => {
  // ----- 正常系 -----
  it("隠れている画面として始める", () => {
    expect(createHeldScreen(PAIR)).toMatchObject({ phase: "resting", pair: PAIR, seal: null });
  });
});

describe("stepHeldScreen", () => {
  // ----- 正常系 -----
  it("表は、8 つの状態と 20 の出来事を全部使う", () => {
    expect(new Set(pairs.map(([phase]) => phase))).toEqual(new Set(Object.keys(PHASES)));
    expect(new Set(pairs.map(([, event]) => event))).toEqual(new Set(Object.keys(EVENTS)));
  });

  it.each(pairs)(
    "「%s」で「%s」を受けると、条件ごとに表の行のとおりに進む",
    (phase = "", event = "") => {
      const scenes = scenesOf(variedFor(phase, event));

      const differing = scenes.flatMap((scene) => {
        const { actions, ...expected } = expectedOf(phase, event, scene);
        const wanted = { ...expected, actions: actions.map((name) => ACTIONS[name]) };
        const got = play(phase, event, scene);

        return JSON.stringify(got) === JSON.stringify(wanted) ? [] : [{ scene, got, wanted }];
      });

      expect(differing.slice(0, 3)).toEqual([]);
    },
  );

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

    expect(next).toMatchObject({ phase: "checking", pair: PAIR, seal: "mine" });
    expect(actions).toEqual([{ type: "request-open", revision: next.revision, seal: "mine" }]);
  });

  it("前の人が送った物の成立は、いまの人に知らせず、知らせ待ちに入れる", () => {
    const sending: HeldScreen = { ...restored, phase: "sending", round: 1 };

    const [next, actions] = stepHeldScreen(
      sending,
      {
        type: "completed",
        seal: "mine",
        round: 1,
        pair: PAIR,
        storedForSender: item("mine"),
        othersAwait: false,
      },
      { ...calmSurroundings, pair: "next-person" },
    );

    expect(next).toMatchObject({ phase: "clear", pair: "next-person", keepsContent: false });
    expect(actions).toEqual([
      { type: "drop-content" },
      { type: "remember-completed", seal: "mine" },
      { type: "keep-untold", seal: "mine" },
    ]);
  });

  // ----- 異常系 -----
  it("組が替わった後の押下は、読み直すだけで送らない", () => {
    const [next, actions] = stepHeldScreen(
      restored,
      { type: "press-send", revision: REVISION },
      { ...calmSurroundings, pair: "next-person" },
    );

    expect(next).toMatchObject({ phase: "clear", pair: "next-person" });
    expect(actions).toEqual([{ type: "drop-content" }]);
  });

  it("組が替わった後に届いた中身は、見せない", () => {
    const checking: HeldScreen = { ...restored, phase: "checking", keepsContent: false };

    const [next, actions] = stepHeldScreen(
      checking,
      { type: "opened", revision: REVISION },
      { ...calmSurroundings, pair: "next-person", stored: item("theirs") },
    );

    expect(next).toMatchObject({ phase: "checking", seal: "theirs", keepsContent: false });
    expect(actions).toEqual([{ type: "request-open", revision: next.revision, seal: "theirs" }]);
  });

  it("組が替わった後の読み直しで知らせた成立を、届いた答えでもう一度知らせない", () => {
    const [, actions] = stepHeldScreen(
      { ...restored, phase: "clear", seal: null, keepsContent: false },
      { type: "seal-failed", revision: REVISION },
      { ...calmSurroundings, pair: "next-person", untold: [UNTOLD] },
    );

    expect(actions).toEqual([{ type: "tell-completed", seal: UNTOLD }]);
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
