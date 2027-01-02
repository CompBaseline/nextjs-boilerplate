import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isUnfinished,
  type Job,
  MiscountedList,
  type PullRequest,
  type Run,
} from "../../lib/actions-runs";
import { type Desk, type Ending, hold, refusalOf, resume } from "./control";
import type { HoldRecord } from "./record";
import { LINGERING_JOBS } from "./runs";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const NEXT = "c".repeat(40);
const TEST = ".github/workflows/a11y.yaml";
const LINT = ".github/workflows/lint.yaml";
const DEPLOY = ".github/workflows/deploy-docs.yaml";

const pull = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 7,
  open: true,
  fork: false,
  mine: true,
  autoMerge: false,
  head: { name: "feature/a", sha: HEAD },
  base: { name: "release/v1.0.0", sha: BASE },
  mergeability: "clean",
  ...over,
});

const run = (id: number, over: Partial<Run> = {}): Run => ({
  id,
  head: HEAD,
  workflow: `.github/workflows/w${id}.yaml`,
  state: "running",
  attempt: 1,
  createdAt: "2026-01-01T00:00:00Z",
  pullRequests: [7],
  ...over,
});

const stopped = (id: number, attempt = 1) => ({
  id,
  workflow: `.github/workflows/w${id}.yaml`,
  attempt,
});

const held = (over: Partial<HoldRecord> = {}): HoldRecord => ({
  pullRequest: 7,
  head: { name: "feature/a", sha: HEAD },
  base: { name: "release/v1.0.0", sha: BASE },
  runs: [stopped(1), stopped(2)],
  ...over,
});

const miscounted = new MiscountedList("件数が合いません");
const UNREADABLE = [
  ["一覧の件数が合わないまま", 18, miscounted],
  ["一覧をほかの理由で読めない", 0, new Error("知らない状態です")],
] as const;

type Script = {
  readonly runs: readonly (readonly Run[])[];
  readonly pulls?: readonly PullRequest[];
  readonly jobs?: readonly Job[];
  readonly single?: Run;
  /** 一覧で引いたときの答え。無ければ、直接読んだときの答え `runs` と同じ。 */
  readonly listed?: readonly (readonly Run[])[];
  readonly send?: (runId: number) => Promise<void>;
  /** head の一覧を読むたびに、投げるものを決める。何回目かを受ける。 */
  readonly failure?: (reading: number) => Error | undefined;
  /** job を読むたびに、投げるものを決める。何回目かを受ける。 */
  readonly jobsFailure?: (reading: number) => Error | undefined;
  readonly remaining?: number;
};

const inTurn = <T>(answers: readonly T[], fallback: T) => {
  let turn = 0;

  return vi.fn(async () => {
    const answer = answers[Math.min(turn, answers.length - 1)] ?? fallback;
    turn += 1;

    return answer;
  });
};

const desk = ({
  runs,
  pulls = [pull()],
  jobs = [],
  single,
  listed,
  send = async () => {},
  failure = () => undefined,
  jobsFailure = () => undefined,
  remaining = 5000,
}: Script) => {
  let readings = 0;
  let jobReadings = 0;
  const readPull = inTurn(pulls, pull());
  const saved: HoldRecord[] = [];
  const told: string[] = [];
  const cancel = vi.fn(send);
  const rerun = vi.fn(send);
  const wait = vi.fn(async () => {});
  const atTurn = (answers: readonly (readonly Run[])[]) =>
    answers[Math.min(wait.mock.calls.length, answers.length - 1)] ?? [];
  const value: Desk = {
    github: {
      pullRequest: async (number) => {
        expect(number).toBe(7);

        return readPull();
      },
      runs: async (sha) => {
        expect(sha).toBe(HEAD);
        readings += 1;
        const error = failure(readings);
        if (error !== undefined) throw error;

        return atTurn(listed ?? runs);
      },
      unfinished: async (branch) => {
        expect(branch).toBe("feature/a");

        return atTurn(listed ?? runs).filter(isUnfinished);
      },
      run: async (id, sha) => {
        const found = single ?? atTurn(runs).find((candidate) => candidate.id === id);
        if (found === undefined) throw new Error(`run ${id} がありません`);
        expect(sha).toBe(found.head);

        return found;
      },
      jobs: async () => {
        jobReadings += 1;
        const error = jobsFailure(jobReadings);
        if (error !== undefined) throw error;

        return jobs;
      },
      cancel,
      rerun,
      remainingCalls: async () => remaining,
    },
    wait,
    save: (record) => saved.push(record),
    tell: (line) => told.push(line),
  };

  return {
    value,
    saved,
    told,
    wait,
    cancelled: () => cancel.mock.calls.map(([id]) => id),
    rerun: () => rerun.mock.calls.map(([id]) => id),
  };
};

const REFUSED: readonly (readonly [string, Partial<PullRequest>, string])[] = [
  ["閉じた PR", { open: false }, "閉じています"],
  ["fork の PR", { fork: true }, "fork"],
  ["ほかの作者の PR", { mine: false }, "ほかの作者"],
  [
    "リリース線へ向かない PR",
    { base: { name: "production", sha: BASE } },
    "リリース線ではありません",
  ],
  [
    "名前の途中に release/ がある base",
    { base: { name: "x/release/v1", sha: BASE } },
    "リリース線ではありません",
  ],
  ["自動 merge が有効な PR", { autoMerge: true }, "自動 merge"],
];

/** run がどの PR につながるかの、GitHub の答え。 */
const OWNERS = [
  ["この PR", [7]],
  ["ほかの PR", [8]],
  ["もう 1 つのほかの PR", [9]],
  ["両方", [7, 8]],
  ["どの PR でもない", []],
] as const;
/** 一覧の答えと直接の答えの、すべての組み合わせ。null は、一覧に無いか、直接読めないこと。 */
const ANSWERS = [...OWNERS, ["一覧に無い", null] as const].flatMap(([listed, inList]) =>
  [...OWNERS, ["読めない", null] as const].map(([direct, byId]) => ({
    listed,
    inList,
    direct,
    byId,
  })),
);

/** 答えの組み合わせのとおりに、run を 1 本返す GitHub。 */
const answering = (
  { inList, byId }: (typeof ANSWERS)[number],
  subject: Run,
  others: readonly Run[] = [],
) => {
  const owned = (owners: readonly number[] | null) =>
    owners === null ? others : [{ ...subject, pullRequests: owners }, ...others];

  return desk({ runs: [owned(byId)], listed: [owned(inList)] });
};

/** 答えの組み合わせごとの、終わり方と、送ってよい run。 */
type Verdict = readonly ["済んだ" | "判定不能" | "待ち切る" | "読めない", readonly number[]];

/** 終わり方を、止めるときの表と見比べられる形にする。 */
const endingOf = (ending: Promise<Ending>): Promise<Verdict[0]> =>
  ending.then(
    ({ settled, message }) => {
      if (settled) return "済んだ";

      return message.startsWith("判定不能") ? "判定不能" : "待ち切る";
    },
    (error) => {
      expect(String(error)).toContain("がありません");

      return "読めない";
    },
  );

/** 必ず読む run 1 と、答えに関わらず送れる run 5 があるときの、あるべき終わり方。 */
const verdictOnRequired = ({ inList, byId }: (typeof ANSWERS)[number]): Verdict => {
  if (byId === null) return ["読めない", []];
  const isOurs = [byId, inList ?? byId].every((owners) => String(owners) === "7");

  return isOurs ? ["待ち切る", [1, 5]] : ["判定不能", []];
};

describe("hold", () => {
  beforeEach(() => {
    vi.spyOn(LINGERING_JOBS, "has").mockImplementation((workflow) => workflow === TEST);
    vi.spyOn(LINGERING_JOBS, "get").mockImplementation((workflow) =>
      workflow === TEST ? "report" : undefined,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ----- 正常系 -----
  it("終わっていない run だけを取り消し、2 回続けて 0 本になるまで待つ", async () => {
    const done = run(3, { state: "passed" });
    const after = [run(1, { state: "cancelled" }), run(2, { state: "cancelled" }), done];
    const work = desk({ runs: [[run(1), run(2, { state: "waiting" }), done], after, after] });

    const ending = await hold(work.value, 7, null);

    expect(ending).toEqual({
      settled: true,
      message: `#7 の、一覧に見えている CI を止めました（${HEAD}）`,
    });
    expect(work.cancelled()).toEqual([1, 2]);
    expect(work.saved).toEqual([held({ runs: [stopped(1)] }), held()]);
    expect(work.wait).toHaveBeenCalledTimes(2);
  });

  it("遅れて一覧に出た run も、記録に足して取り消す", async () => {
    const first = run(1, { state: "cancelled" });
    const second = run(2, { state: "cancelled" });
    const work = desk({ runs: [[run(1)], [first], [first, run(2)], [first, second]] });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.cancelled()).toEqual([1, 2]);
    expect(work.saved.at(-1)).toEqual(held());
  });

  it("0 本になった後に run の総数が変われば、もう一度読んでから終える", async () => {
    const first = run(1, { state: "cancelled" });
    const grown = [first, run(2, { state: "passed" })];
    const work = desk({ runs: [[first], grown, grown] });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.wait).toHaveBeenCalledTimes(2);
  });

  it("run の数が同じでも顔ぶれが違えば、もう一度読んでから終える", async () => {
    const first = run(1, { state: "passed" });
    const second = run(2, { state: "passed" });
    const both = [first, second];
    const work = desk({ runs: [both], listed: [[first], [second], both] });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.wait).toHaveBeenCalledTimes(3);
  });

  it("止める run が無ければ、止めたとは言わない", async () => {
    const work = desk({ runs: [[run(1, { state: "passed" })]] });

    expect(await hold(work.value, 7, null)).toEqual({
      settled: true,
      message: `#7 に止める run はありません（${HEAD}）`,
    });
    expect(work.saved).toEqual([]);
  });

  it("一覧で動いていても、直接読んで終わっていた run には送らず、記録もしない", async () => {
    const work = desk({ runs: [[run(1, { state: "failed" })]], listed: [[run(1)]] });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.cancelled()).toEqual([]);
    expect(work.saved).toEqual([]);
  });

  it("直接読んで次の試行になっていた run は、その試行を止めて記録する", async () => {
    const second = { attempt: 2 } as const;
    const work = desk({
      runs: [[run(1, second)], [run(1, { ...second, state: "cancelled" })]],
      listed: [[run(1)], [run(1, { ...second, state: "cancelled" })]],
    });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.saved).toEqual([held({ runs: [stopped(1, 2)] })]);
  });

  it("同じ head にある、ほかの PR の run には触れない", async () => {
    const other = run(2, { pullRequests: [8] });
    const work = desk({
      runs: [
        [run(1), other],
        [run(1, { state: "cancelled" }), other],
      ],
    });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.cancelled()).toEqual([1]);
  });

  it("止める run が無いのを読んだ後に取り消しを送ったら、もう一度 2 回続けて読む", async () => {
    const first = run(1, { state: "cancelled" });
    const again = run(1, { attempt: 2 });
    let current = first;
    const work = desk({
      runs: [[first]],
      send: async () => {
        current = { ...again, state: "cancelled" };
      },
    });
    const github = { ...work.value.github, runs: async () => [current], run: async () => current };
    const wait = vi.fn(async () => {
      if (wait.mock.calls.length === 1) current = again;
    });

    expect((await hold({ ...work.value, github, wait }, 7, null)).settled).toBe(true);
    expect(work.cancelled()).toEqual([1]);
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it("一覧の件数が合わないあいだは送らずに待ち、合ったら続きを止める", async () => {
    const work = desk({
      runs: [[run(1)], [run(1)], [run(1, { state: "cancelled" })]],
      failure: (reading) => (reading === 1 ? miscounted : undefined),
      send: async () => expect(work.wait).toHaveBeenCalledTimes(1),
    });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.cancelled()).toEqual([1]);
    expect(work.told).toEqual(["取り消しを送りました: w1（1、1 回目）"]);
  });

  it("job の件数が合わないあいだも、送らずに待つ", async () => {
    const work = desk({
      runs: [
        [run(1, { workflow: TEST })],
        [run(1, { workflow: TEST })],
        [run(1, { workflow: TEST, state: "cancelled" })],
      ],
      jobsFailure: (reading) => (reading === 1 ? miscounted : undefined),
      send: async () => expect(work.wait).toHaveBeenCalledTimes(1),
    });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.cancelled()).toEqual([1]);
    expect(work.told).toEqual([`取り消しを送りました: a11y（1、1 回目）`]);
  });

  it("job の件数が合わなくても、決められない run があれば、待たずに判定不能で終える", async () => {
    const work = desk({
      runs: [[run(1, { workflow: TEST }), run(2, { pullRequests: [] })]],
      jobsFailure: () => miscounted,
    });

    expect((await hold(work.value, 7, null)).message).toContain("判定不能");
    expect(work.wait).not.toHaveBeenCalled();
    expect(work.cancelled()).toEqual([]);
  });

  it("件数が合わない回を挟んだら、2 回続けて読むのを数え直す", async () => {
    const work = desk({
      runs: [[run(1, { state: "passed" })]],
      failure: (reading) => (reading === 2 ? miscounted : undefined),
    });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.wait).toHaveBeenCalledTimes(3);
  });

  it("取り消しを送る前に、止める run を記録する", async () => {
    const after = [run(1, { state: "cancelled" })];
    const order: string[] = [];
    const work = desk({
      runs: [[run(1)], after],
      send: async () => {
        order.push("send");
      },
    });

    await hold({ ...work.value, save: () => order.push("save") }, 7, null);

    expect(order).toEqual(["save", "send"]);
  });

  it("取り消しの後も残る job だけの run は、待たずに終える", async () => {
    const work = desk({
      runs: [[run(1, { workflow: TEST })]],
      jobs: [{ name: "report", finished: false }],
    });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.cancelled()).toEqual([]);
  });

  it("共有の group に入る配信の run には触れない", async () => {
    const work = desk({ runs: [[run(1, { workflow: DEPLOY })]] });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.cancelled()).toEqual([]);
  });

  it("同じ head をもう一度止めるときは、前の記録に足し、試行の番号を新しくする", async () => {
    const before = run(1, { state: "cancelled" });
    const work = desk({
      runs: [
        [before, run(2, { attempt: 2 })],
        [before, run(2, { attempt: 2, state: "cancelled" })],
      ],
    });

    await hold(work.value, 7, held({ base: { name: "release/v1.0.0", sha: NEXT } }));

    expect(work.saved).toEqual([
      held({
        base: { name: "release/v1.0.0", sha: NEXT },
        runs: [stopped(1), stopped(2, 2)],
      }),
    ]);
  });

  it("前の記録にある run は、一覧に無くても直接読み、動いていれば取り消す", async () => {
    const done = run(2, { state: "passed" });
    const work = desk({
      runs: [
        [run(1), done],
        [run(1, { state: "cancelled" }), done],
      ],
      listed: [[done], [run(1, { state: "cancelled" }), done]],
    });

    expect((await hold(work.value, 7, held({ runs: [stopped(1)] }))).settled).toBe(true);
    expect(work.cancelled()).toEqual([1]);
  });

  it.each([
    ["head", { head: { name: "feature/a", sha: NEXT } }],
    ["base のブランチ", { base: { name: "release/v0.9.0", sha: BASE } }],
  ])("前の記録と %s が違えば、記録を作り直す", async (_, over) => {
    const work = desk({ runs: [[run(1)], [run(1, { state: "cancelled" })]] });

    await hold(work.value, 7, held(over));

    expect(work.saved).toEqual([held({ runs: [stopped(1)] })]);
  });

  // ----- 異常系 -----
  it.each(REFUSED)("%s は、1 本も取り消さずに断る", async (_, over, reason) => {
    const work = desk({ runs: [[run(1)]], pulls: [pull(over)] });

    const ending = await hold(work.value, 7, null);

    expect(ending.settled).toBe(false);
    expect(ending.message).toContain(reason);
    expect(work.cancelled()).toEqual([]);
  });

  it.each([
    ["ほかの PR にもつながる", [7, 8]],
    ["どの PR にもつながらない", []],
  ])("%s run があれば、1 本も取り消さずに断る", async (_, pullRequests) => {
    const work = desk({ runs: [[run(1), run(2, { pullRequests })]] });

    expect(await hold(work.value, 7, null)).toEqual({
      settled: false,
      message: "判定不能: この PR だけのものと決められない run があります",
    });
    expect(work.cancelled()).toEqual([]);
  });

  it.each([
    ["head が動いた", { head: { name: "feature/a", sha: NEXT } }, "途中で変わりました"],
    ["base が動いた", { base: { name: "release/v1.0.0", sha: NEXT } }, "途中で変わりました"],
    ["PR が閉じた", { open: false }, "閉じています"],
  ])("送る途中で %s ら、残りを送らずに名前を出す", async (_, over, reason) => {
    const work = desk({ runs: [[run(1), run(2)]], pulls: [pull(), pull(), pull(over)] });

    const ending = await hold(work.value, 7, null);

    expect(ending.settled).toBe(false);
    expect(ending.message).toContain(reason);
    expect(ending.message).toMatch(/取り消しを送っていない run: w2（2、1 回目）$/);
    expect(work.cancelled()).toEqual([1]);
    expect(work.saved).toEqual([held({ runs: [stopped(1)] })]);
  });

  it("送る直前に読み直して、ほかの PR にもつながっていた run には送らない", async () => {
    const work = desk({ runs: [[run(1)]], single: run(1, { pullRequests: [7, 8] }) });

    expect((await hold(work.value, 7, null)).settled).toBe(false);
    expect(work.cancelled()).toEqual([]);
    expect(work.saved).toEqual([]);
  });

  it.each([
    ["試行の番号が戻った", run(1, { attempt: 2 }), run(1)],
    ["終わった試行が動いている", run(1, { state: "passed" }), run(1)],
  ])("一覧より古い答えが返ったら、送らずに判定不能で終える: %s", async (_, newer, older) => {
    const listed = [[newer, run(2)], [newer]];
    const work = desk({ runs: [[older, run(2, { state: "passed" })]], listed });
    const stale = { ...work.value.github, run: async () => older };

    const ending = await hold({ ...work.value, github: stale }, 7, null);

    expect(ending.settled).toBe(false);
    expect(ending.message).toContain("判定不能");
    expect(work.cancelled()).toEqual([]);
  });

  it("前に直接読んだ状態より、一覧も答えも古くなったら、送らずに判定不能で終える", async () => {
    const work = desk({ runs: [[run(1, { attempt: 2 })], [run(1)]] });

    const ending = await hold(work.value, 7, null);

    expect(ending.message).toContain("判定不能");
    expect(work.saved).toEqual([held({ runs: [stopped(1, 2)] })]);
  });

  it.each([
    ["workflow が違う", { workflow: LINT, attempt: 2 }],
    ["試行の番号が記録より前", { attempt: 1 }],
  ])(
    "前の記録と食い違う run があれば、送りも書き足しもせずに判定不能で終える: %s",
    async (_, over) => {
      const work = desk({ runs: [[run(1, over)]] });

      expect(await hold(work.value, 7, held({ runs: [stopped(1, 2)] }))).toEqual({
        settled: false,
        message: "判定不能: 止めた記録と食い違う run があります",
      });
      expect(work.cancelled()).toEqual([]);
      expect(work.saved).toEqual([]);
    },
  );

  it("run を読んでいる間に head が動いたら、送らない", async () => {
    let head = HEAD;
    const work = desk({ runs: [[run(1)]] });
    const github = {
      ...work.value.github,
      pullRequest: async () => pull({ head: { name: "feature/a", sha: head } }),
      run: async () => {
        head = NEXT;

        return run(1);
      },
    };

    expect((await hold({ ...work.value, github }, 7, null)).settled).toBe(false);
    expect(work.cancelled()).toEqual([]);
  });

  it("終わる直前に head が動いていれば、止めたとは言わない", async () => {
    const work = desk({
      runs: [[run(1, { state: "passed" })]],
      pulls: [pull(), pull({ head: { name: "feature/a", sha: NEXT } })],
    });

    expect(await hold(work.value, 7, null)).toEqual({
      settled: false,
      message: "head か base が途中で変わりました",
    });
  });

  it("送れたか分からない run は同じ回に送り直さず、止まったかを一覧で確かめる", async () => {
    const work = desk({
      runs: [[run(1)], [run(1)], [run(1, { state: "cancelled" })]],
      send: async () => {
        throw new Error("timeout");
      },
    });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.cancelled()).toEqual([1]);
    expect(work.told).toEqual(["取り消しを送れたか分かりません: w1（1、1 回目）: timeout"]);
  });

  it("止まりきらなければ、残った run の名前を出して終える", async () => {
    const work = desk({
      runs: [
        [run(1), run(2)],
        [run(1, { state: "cancelled" }), run(2)],
      ],
    });

    expect(await hold(work.value, 7, null)).toEqual({
      settled: false,
      message: "止まりきっていない run: w2（2、1 回目）",
    });
  });

  it("取り消しを送った run が一覧から消えたら、止めたとは言わない", async () => {
    const done = run(1, { state: "passed" });

    const gone = run(2, { state: "cancelled" });
    const work = desk({
      runs: [
        [done, run(2)],
        [done, gone],
      ],
      listed: [[done, run(2)], [done]],
    });

    expect((await hold(work.value, 7, null)).settled).toBe(false);
  });

  it("記録にある run を、一覧がほかの PR のものと返したら、送らずに判定不能で終える", async () => {
    const work = desk({ runs: [[run(1)]], listed: [[run(1, { pullRequests: [8] })]] });

    const ending = await hold(work.value, 7, held({ runs: [stopped(1)] }));

    expect(ending.message).toContain("判定不能");
    expect(work.cancelled()).toEqual([]);
  });

  it("前の記録にある、終わった run が一覧に載らなくても、止め終わったと言える", async () => {
    const done = run(2, { state: "passed" });
    const work = desk({ runs: [[run(1, { state: "cancelled" }), done]], listed: [[done]] });

    expect((await hold(work.value, 7, held({ runs: [stopped(1)] }))).settled).toBe(true);
  });

  it.each(UNREADABLE)("%s なら、%i 回待った後に、何も送らずに投げる", async (_, waits, error) => {
    const work = desk({ runs: [[run(1)]], failure: () => error });

    await expect(hold(work.value, 7, null)).rejects.toBe(error);
    expect(work.wait).toHaveBeenCalledTimes(waits);
    expect(work.cancelled()).toEqual([]);
    expect(work.saved).toEqual([]);
  });

  it("run が 1 本も出てこなければ、止めたとは言わない", async () => {
    const ending = await hold(desk({ runs: [[]] }).value, 7, null);

    expect(ending.settled).toBe(false);
    expect(ending.message).toContain("出そろいません");
  });

  it("前の記録にあっても、今回取り消しを送った run が一覧から消えたら、止めたとは言わない", async () => {
    const done = run(2, { state: "passed" });
    const work = desk({
      runs: [
        [run(1), done],
        [run(1, { state: "cancelled" }), done],
      ],
      listed: [[run(1), done], [done]],
    });

    const ending = await hold(work.value, 7, held({ runs: [stopped(1)] }));

    expect(ending.settled).toBe(false);
    expect(ending.message).toContain("出そろいません");
  });

  it.each(ANSWERS)(
    "記録にある run の答えが、一覧で「$listed」、直接で「$direct」のとき、食い違えば、ほかの run にも送らない",
    async (answers) => {
      const work = answering(answers, run(1), [run(5)]);

      const ending = await endingOf(hold(work.value, 7, held({ runs: [stopped(1)] })));

      expect([ending, work.cancelled()]).toEqual(verdictOnRequired(answers));
    },
  );

  it.each(ANSWERS)(
    "記録に無い run の答えが、一覧で「$listed」、直接で「$direct」のとき、食い違えば、ほかの run にも送らない",
    async (answers) => {
      const { inList, byId } = answers;
      const isElsewhere = String(inList) === String(byId) && ["8", "9"].includes(String(byId));
      const work = answering(answers, run(1), [run(5)]);

      const ending = await endingOf(hold(work.value, 7, null));

      expect([ending, work.cancelled()]).toEqual(
        inList === null || isElsewhere ? ["待ち切る", [5]] : verdictOnRequired(answers),
      );
    },
  );

  it("ほかの PR の run だけが入れ替わっても、止め終わったと言う", async () => {
    const mine = run(1, { state: "passed" });
    const other = (id: number) => run(id, { pullRequests: [8] });
    const work = desk({
      runs: [
        [mine, other(8)],
        [mine, other(9)],
      ],
    });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.wait).toHaveBeenCalledTimes(1);
  });

  it("一覧に出る記録の run が入れ替わっただけなら、同じ顔ぶれとはみなさない", async () => {
    const both = [run(1, { state: "passed" }), run(2, { state: "passed" })];
    const [first, second] = both.map((done) => [done]);
    const work = desk({ runs: [both], listed: [first ?? [], second ?? [], second ?? []] });

    expect((await hold(work.value, 7, held())).settled).toBe(true);
    expect(work.wait).toHaveBeenCalledTimes(2);
  });

  it("1 回の読みで送るのは 10 本までにし、残りは読み直してから送る", async () => {
    const work = desk({ runs: [Array.from({ length: 12 }, (_, index) => run(index + 1))] });
    const readBefore: number[] = [];
    const direct = vi.fn(work.value.github.run);
    const cancel = async () => {
      readBefore.push(direct.mock.calls.length);
    };

    await hold({ ...work.value, github: { ...work.value.github, run: direct, cancel } }, 7, null);

    expect(readBefore).toEqual([...Array.from({ length: 10 }, () => 12), 24, 24]);
  });

  it("同じ workflow の run は、1 回の読みで 1 本だけ送る", async () => {
    const work = desk({ runs: [[run(1, { workflow: LINT }), run(2, { workflow: LINT })]] });
    const readBefore: number[] = [];
    const direct = vi.fn(work.value.github.run);
    const cancel = async () => {
      readBefore.push(direct.mock.calls.length);
    };

    await hold({ ...work.value, github: { ...work.value.github, run: direct, cancel } }, 7, null);

    expect(readBefore).toEqual([2, 4]);
  });

  it("止まるのを待つあいだは一覧だけを読み、終わったと言う前に全部を読み直す", async () => {
    const after = [run(1, { state: "cancelled" })];
    const work = desk({ runs: [[run(1)], [run(1)], [run(1)], after] });
    const readAt: number[] = [];
    const direct = vi.fn(async (id: number, sha: string) => {
      readAt.push(work.wait.mock.calls.length);

      return work.value.github.run(id, sha);
    });

    const ending = await hold(
      { ...work.value, github: { ...work.value.github, run: direct } },
      7,
      null,
    );

    expect(ending.settled).toBe(true);
    expect(readAt).toEqual([0, 0, 3, 4]);
  });

  it("待つあいだに新しい run が一覧に出たら、読み直して取り消す", async () => {
    const sentAt: string[] = [];
    const work = desk({
      runs: [[run(1)], [run(1), run(2)]],
      send: async (id) => {
        sentAt.push(`${work.wait.mock.calls.length}:${id}`);
      },
    });

    await hold(work.value, 7, null);

    expect(sentAt).toEqual(["0:1", "1:2"]);
  });

  it("記録に無い run が一覧から消えたら、止めたとは言わない", async () => {
    const [first, second] = [run(1, { state: "passed" }), run(2, { state: "passed" })];
    const work = desk({ runs: [[first, second]], listed: [[first, second], [second]] });

    expect((await hold(work.value, 7, null)).message).toContain("出そろいません");
  });

  it("一覧が止まったと返しても、直接の答えが動いていれば、止めたとは言わない", async () => {
    const work = desk({ runs: [[run(1)]], listed: [[run(1)], [run(1, { state: "cancelled" })]] });

    expect((await hold(work.value, 7, null)).message).toContain("判定不能");
  });

  it("待つあいだに一覧の件数が合わなくても、待ち続ける", async () => {
    const work = desk({
      runs: [[run(1)], [run(1)], [run(1, { state: "cancelled" })]],
      failure: (reading) => (reading === 3 ? miscounted : undefined),
    });

    expect((await hold(work.value, 7, null)).settled).toBe(true);
    expect(work.cancelled()).toEqual([1]);
  });

  it("API の残りの回数が足りなければ、1 本も送らず、記録もしない", async () => {
    const enough = 4 * (2 + 12) + 18 * 12 + 2;
    const short = desk({ runs: [[run(1), run(2)]], remaining: enough - 1 });
    const just = desk({ runs: [[run(1), run(2)]], remaining: enough });

    expect(await hold(short.value, 7, null)).toEqual({
      settled: false,
      message: `API の残りの回数が足りないので、何も送っていません（残り ${enough - 1} 回、見込み ${enough} 回）`,
    });
    expect(short.cancelled()).toEqual([]);
    expect(short.saved).toEqual([]);
    await hold(just.value, 7, null);
    expect(just.cancelled()).toEqual([1, 2]);
  });

  it("同じ workflow の run が多ければ、その本数だけ読み直す見込みで、残りの回数を比べる", async () => {
    const runs = [1, 2, 3].map((id) => run(id, { workflow: LINT }));
    const enough = 6 * (3 + 12) + 18 * 12 + 3;
    const work = desk({ runs: [runs], remaining: enough - 1 });

    expect((await hold(work.value, 7, null)).message).toContain(`見込み ${enough} 回`);
    expect(work.cancelled()).toEqual([]);
  });
});

describe("resume", () => {
  const cancelled = (id: number, over: Partial<Run> = {}) =>
    run(id, { state: "cancelled", ...over });

  const one = held({ runs: [stopped(1)] });

  // ----- 正常系 -----
  it("記録にある取り消し済みの run だけを再実行し、次の試行が見えるまで待つ", async () => {
    const outside = cancelled(3);
    const work = desk({
      runs: [
        [cancelled(1), cancelled(2), outside],
        [run(1, { attempt: 2 }), cancelled(2), outside],
        [run(1, { attempt: 2 }), run(2, { attempt: 2, state: "waiting" }), outside],
      ],
    });

    expect(await resume(work.value, 7, held())).toEqual({
      settled: true,
      message: "#7 の CI を再開しました（2 本）",
    });
    expect(work.rerun()).toEqual([1, 2]);
    expect(work.wait).toHaveBeenCalledTimes(2);
  });

  it("一覧の件数が合わないあいだは送らずに待ち、合ったら続きを再実行する", async () => {
    const work = desk({
      runs: [[cancelled(1)], [cancelled(1)], [run(1, { attempt: 2 })]],
      failure: (reading) => (reading === 1 ? miscounted : undefined),
      send: async () => expect(work.wait).toHaveBeenCalledTimes(1),
    });

    expect((await resume(work.value, 7, one)).settled).toBe(true);
    expect(work.rerun()).toEqual([1]);
    expect(work.told).toEqual(["再実行を送りました: w1（1、1 回目）"]);
  });

  it("前の回で送れた run は飛ばし、残りだけを再実行する", async () => {
    const work = desk({
      runs: [
        [run(1, { attempt: 2 }), cancelled(2)],
        [run(1, { attempt: 2 }), run(2, { attempt: 2 })],
      ],
    });

    expect((await resume(work.value, 7, held())).settled).toBe(true);
    expect(work.rerun()).toEqual([2]);
  });

  it.each([
    ["失敗で終わった run", { state: "failed" }],
    ["再開した後にもう一度取り消された run", { state: "cancelled", attempt: 2 }],
  ] as const)("%s は再実行しない", async (_, over) => {
    const work = desk({ runs: [[run(1, over)]] });

    expect(await resume(work.value, 7, one)).toEqual({
      settled: true,
      message: "#7 に再開する run はありません",
    });
    expect(work.rerun()).toEqual([]);
  });

  it("同じ workflow の新しい run が成功していても、止めた run を再実行する", async () => {
    const newer = run(9, {
      workflow: stopped(1).workflow,
      state: "passed",
      createdAt: "2026-01-01T00:01:00Z",
    });
    const work = desk({
      runs: [
        [cancelled(1), newer],
        [run(1, { attempt: 2 }), newer],
      ],
    });

    expect((await resume(work.value, 7, one)).message).toBe("#7 の CI を再開しました（1 本）");
    expect(work.rerun()).toEqual([1]);
  });

  it("同じ workflow のほかの run が動いているあいだは、取り消さないように待つ", async () => {
    const waited: number[] = [];
    const rival = run(9, { workflow: stopped(1).workflow });
    const done = { ...rival, state: "passed" } as const;
    const work = desk({
      runs: [
        [cancelled(1), rival],
        [cancelled(1), done],
        [run(1, { attempt: 2 }), done],
      ],
      send: async () => {
        waited.push(work.wait.mock.calls.length);
      },
    });

    expect((await resume(work.value, 7, one)).settled).toBe(true);
    expect(waited).toEqual([1]);
  });

  it("同じ workflow を 2 度止めたときは、後の run が終わるのを待って、前の run も再開する", async () => {
    const { workflow } = stopped(1);
    const later = (over: Partial<Run>) =>
      run(2, { workflow, createdAt: "2026-01-01T00:01:00Z", ...over });
    const sentAt: string[] = [];
    const work = desk({
      runs: [
        [cancelled(1), later({ state: "cancelled" })],
        [cancelled(1), later({ state: "cancelled" })],
        [cancelled(1), later({ attempt: 2 })],
        [cancelled(1), later({ attempt: 2, state: "passed" })],
        [run(1, { attempt: 2 }), later({ attempt: 2, state: "passed" })],
      ],
      send: async (id) => {
        sentAt.push(`${work.wait.mock.calls.length}:${id}`);
      },
    });

    const saved = held({ runs: [stopped(1), { ...stopped(2), workflow }] });

    expect(await resume(work.value, 7, saved)).toEqual({
      settled: true,
      message: "#7 の CI を再開しました（2 本）",
    });
    expect(sentAt).toEqual(["0:2", "3:1"]);
  });

  it.each([
    ["この PR のもの", {}],
    ["前の head のもの", { head: NEXT }],
  ])(
    "同じ workflow の run が動いているあいだは、送らずに名前を出して終える: %s",
    async (_, over) => {
      const rival = run(9, { workflow: stopped(1).workflow, ...over });
      const work = desk({ runs: [[cancelled(1), rival]] });

      expect((await resume(work.value, 7, one)).message).toBe(
        "再開を確かめられていない run: w1（1、1 回目）",
      );
      expect(work.rerun()).toEqual([]);
    },
  );

  it("動いているのを見た run は、一覧から消えても、終わったと読めるまで待つ", async () => {
    const waited: number[] = [];
    const rival = run(9, { workflow: stopped(1).workflow });
    const done = { ...rival, state: "passed" } as const;
    const work = desk({
      runs: [
        [cancelled(1), rival],
        [cancelled(1), rival],
        [cancelled(1), done],
        [run(1, { attempt: 2 }), done],
      ],
      listed: [[rival], []],
      send: async () => {
        waited.push(work.wait.mock.calls.length);
      },
    });

    expect((await resume(work.value, 7, one)).settled).toBe(true);
    expect(waited).toEqual([2]);
  });

  it("同じ workflow でも、ほかの PR だけの run が動いているなら、待たずに送る", async () => {
    const other = run(9, { workflow: stopped(1).workflow, pullRequests: [8] });
    const work = desk({
      runs: [
        [cancelled(1), other],
        [run(1, { attempt: 2 }), other],
      ],
    });

    expect((await resume(work.value, 7, one)).settled).toBe(true);
    expect(work.rerun()).toEqual([1]);
  });

  it("ほかの PR だけの run は、直接の答えが一覧より古くても、再開を妨げない", async () => {
    const other = (attempt: number) =>
      run(9, { workflow: stopped(1).workflow, pullRequests: [8], attempt });
    const work = desk({
      runs: [
        [cancelled(1), other(1)],
        [run(1, { attempt: 2 }), other(1)],
      ],
      listed: [
        [cancelled(1), other(2)],
        [run(1, { attempt: 2 }), other(2)],
      ],
    });

    expect((await resume(work.value, 7, one)).settled).toBe(true);
    expect(work.rerun()).toEqual([1]);
  });

  it("ほかの workflow の run が動いていても、待たずに送る", async () => {
    const work = desk({ runs: [[cancelled(1), run(9)], [run(1, { attempt: 2 })]] });

    expect((await resume(work.value, 7, one)).settled).toBe(true);
    expect(work.rerun()).toEqual([1]);
  });

  it("同じ head にほかの PR の run があっても、記録にある run を再開する", async () => {
    const other = cancelled(3, { pullRequests: [8] });
    const work = desk({
      runs: [
        [cancelled(1), other],
        [run(1, { attempt: 2 }), other],
      ],
    });

    expect((await resume(work.value, 7, one)).settled).toBe(true);
    expect(work.rerun()).toEqual([1]);
  });

  it("記録にあっても、共有の group に入る配信の run には触れない", async () => {
    const work = desk({ runs: [[cancelled(1, { workflow: DEPLOY })]] });

    expect(
      (await resume(work.value, 7, held({ runs: [{ ...stopped(1), workflow: DEPLOY }] }))).settled,
    ).toBe(true);
    expect(work.rerun()).toEqual([]);
  });

  it("残った job が動いている run は、終わってから再実行する", async () => {
    const waited: number[] = [];
    const work = desk({
      runs: [[run(1, { state: "waiting" })], [cancelled(1)], [run(1, { attempt: 2 })]],
      send: async () => {
        waited.push(work.wait.mock.calls.length);
      },
    });

    expect((await resume(work.value, 7, one)).settled).toBe(true);
    expect(waited).toEqual([1]);
  });

  it("止めた後に base が進んでいれば、知らせたうえで再開する", async () => {
    const work = desk({
      runs: [[cancelled(1)], [run(1, { attempt: 2 })]],
      pulls: [pull({ base: { name: "release/v1.0.0", sha: NEXT } })],
    });

    expect((await resume(work.value, 7, one)).settled).toBe(true);
    expect(work.told[0]).toContain("base は、止めた後に進んでいます");
    expect(work.rerun()).toEqual([1]);
  });

  // ----- 異常系 -----
  it.each(UNREADABLE)("%s なら、%i 回待った後に、何も送らずに投げる", async (_, waits, error) => {
    const work = desk({ runs: [[cancelled(1)]], failure: () => error });

    await expect(resume(work.value, 7, one)).rejects.toBe(error);
    expect(work.wait).toHaveBeenCalledTimes(waits);
    expect(work.rerun()).toEqual([]);
  });

  it("止めた記録が無ければ断る", async () => {
    expect(await resume(desk({ runs: [[cancelled(1)]] }).value, 7, null)).toEqual({
      settled: false,
      message: "#7 を止めた記録がありません",
    });
  });

  it.each([
    ...REFUSED,
    ["head が変わった PR", { head: { name: "feature/a", sha: NEXT } }, "head が"],
    [
      "base のブランチが変わった PR",
      { base: { name: "release/v2.0.0", sha: BASE } },
      "base のブランチ",
    ],
    ["衝突している PR", { mergeability: "conflicting" }, "衝突しています"],
    ["衝突の有無が判定中の PR", { mergeability: "undecided" }, "判定中"],
  ] as const)("%s は、1 本も再実行せずに断る", async (_, over, reason) => {
    const work = desk({ runs: [[cancelled(1)]], pulls: [pull(over)] });

    const ending = await resume(work.value, 7, held());

    expect(ending.settled).toBe(false);
    expect(ending.message).toContain(reason);
    expect(work.rerun()).toEqual([]);
  });

  it("この PR だけのものと決められない run があれば、1 本も再実行しない", async () => {
    const work = desk({ runs: [[cancelled(1, { pullRequests: [7, 8] })]] });

    expect((await resume(work.value, 7, one)).settled).toBe(false);
    expect(work.rerun()).toEqual([]);
  });

  it.each([
    ["workflow が違う", { workflow: LINT }],
    ["試行の番号が記録より前", { attempt: 1 }],
  ])("記録と食い違う run があれば、送らずに判定不能で終える: %s", async (_, over) => {
    const work = desk({ runs: [[cancelled(1, { attempt: 2, ...over })]] });

    expect(await resume(work.value, 7, held({ runs: [stopped(1, 2)] }))).toEqual({
      settled: false,
      message: "判定不能: 止めた記録と食い違う run があります",
    });
    expect(work.rerun()).toEqual([]);
  });

  it("前に見た試行より古い答えが返ったら、残りを送らずに判定不能で終える", async () => {
    const work = desk({
      runs: [
        [run(1, { attempt: 2 }), run(2, { state: "waiting" })],
        [cancelled(1), cancelled(2)],
      ],
    });

    const ending = await resume(work.value, 7, held());

    expect(ending.message).toContain("判定不能");
    expect(work.rerun()).toEqual([]);
  });

  it("記録にある run は、一覧がほかの PR のものと返しても、試行の食い違いを見て判定不能で終える", async () => {
    const work = desk({
      runs: [[cancelled(1)]],
      listed: [[run(1, { attempt: 2, pullRequests: [8] })]],
    });

    expect((await resume(work.value, 7, one)).message).toContain("判定不能");
    expect(work.rerun()).toEqual([]);
  });

  it("一覧に終わった次の試行があるのに、直接読むと前の試行なら、送らずに判定不能で終える", async () => {
    const work = desk({
      runs: [[cancelled(1)]],
      listed: [[run(1, { attempt: 2, state: "passed" })]],
    });

    expect((await resume(work.value, 7, one)).message).toContain("判定不能");
    expect(work.rerun()).toEqual([]);
  });

  it("run を読んでいる間に base が動いたら、送らない", async () => {
    let base = BASE;
    const work = desk({ runs: [[cancelled(1)]] });
    const github = {
      ...work.value.github,
      pullRequest: async () => pull({ base: { name: "release/v1.0.0", sha: base } }),
      run: async () => {
        base = NEXT;

        return cancelled(1);
      },
    };

    expect((await resume({ ...work.value, github }, 7, one)).settled).toBe(false);
    expect(work.rerun()).toEqual([]);
  });

  it("次の試行が見えても、base が動いていれば、再開したとは言わない", async () => {
    const work = desk({
      runs: [[run(1, { attempt: 2 })]],
      pulls: [pull(), pull({ base: { name: "release/v1.0.0", sha: NEXT } })],
    });

    expect(await resume(work.value, 7, one)).toEqual({
      settled: false,
      message: "head か base が途中で変わりました",
    });
  });

  it("送り終えた後に head が動いたら、動いたことだけを知らせる", async () => {
    const work = desk({
      runs: [[cancelled(1)]],
      pulls: [pull(), pull(), pull({ head: { name: "feature/a", sha: NEXT } })],
    });

    expect((await resume(work.value, 7, one)).message).toBe("head か base が途中で変わりました");
  });

  it("途中で head が動いたら、残りを送らずに名前を出す", async () => {
    const work = desk({
      runs: [[cancelled(1), cancelled(2)]],
      pulls: [pull(), pull(), pull({ head: { name: "feature/a", sha: NEXT } })],
    });

    const ending = await resume(work.value, 7, held());

    expect(ending.settled).toBe(false);
    expect(ending.message).toMatch(/再実行を送っていない run: w2（2、1 回目）$/);
    expect(work.rerun()).toEqual([1]);
  });

  it("次の試行が見えなければ、送り直さずに名前を出して終える", async () => {
    const work = desk({ runs: [[cancelled(1)]] });

    expect(await resume(work.value, 7, one)).toEqual({
      settled: false,
      message: "再開を確かめられていない run: w1（1、1 回目）",
    });
    expect(work.rerun()).toEqual([1]);
  });

  it.each(ANSWERS)(
    "止めた run の答えが、一覧で「$listed」、直接で「$direct」のとき、食い違えば、ほかの run も再実行しない",
    async (answers) => {
      const work = answering(answers, cancelled(1), [cancelled(5)]);

      const ending = await endingOf(
        resume(work.value, 7, held({ runs: [stopped(1), stopped(5)] })),
      );

      expect([ending, work.rerun()]).toEqual(verdictOnRequired(answers));
    },
  );

  it.each(ANSWERS.filter(({ inList }) => inList !== null))(
    "同じ workflow の動いている run の答えが、一覧で「$listed」、直接で「$direct」のとき、食い違えば何も送らず、この PR のものなら待つ",
    async (answers) => {
      const { inList, byId } = answers;
      const isElsewhere = String(inList) === String(byId) && ["8", "9"].includes(String(byId));
      const rival = run(9, { workflow: stopped(1).workflow });
      const work = answering(answers, rival, [cancelled(1), cancelled(5)]);

      const ending = await endingOf(
        resume(work.value, 7, held({ runs: [stopped(1), stopped(5)] })),
      );

      const [expected, sent] = verdictOnRequired(answers);
      expect([ending, work.rerun()]).toEqual(
        isElsewhere ? ["待ち切る", [1, 5]] : [expected, sent.filter((id) => id !== 1)],
      );
    },
  );

  it.each([
    ["衝突した", "conflicting", "衝突しています"],
    ["衝突の有無が判定中に戻った", "undecided", "判定中"],
  ] as const)("始めた後に PR が%sら、残りを送らずに名前を出す", async (_, mergeability, reason) => {
    const work = desk({
      runs: [[cancelled(1), cancelled(2)]],
      pulls: [pull(), pull(), pull({ mergeability })],
    });

    const ending = await resume(work.value, 7, held());

    expect(ending.settled).toBe(false);
    expect(ending.message).toContain(reason);
    expect(ending.message).toMatch(/再実行を送っていない run: w2（2、1 回目）$/);
    expect(work.rerun()).toEqual([1]);
  });

  it("ほかの run が終わるのを待つあいだは一覧だけを読み、送る前に全部を読み直す", async () => {
    const rival = run(9, { workflow: stopped(1).workflow });
    const work = desk({
      runs: [
        [cancelled(1), rival],
        [cancelled(1), rival],
        [cancelled(1), rival],
        [cancelled(1), { ...rival, state: "passed" }],
      ],
    });
    const readAt = new Set<number>();
    const direct = async (id: number, sha: string) => {
      readAt.add(work.wait.mock.calls.length);

      return work.value.github.run(id, sha);
    };

    await resume({ ...work.value, github: { ...work.value.github, run: direct } }, 7, one);

    expect(work.rerun()).toEqual([1]);
    expect([...readAt]).toEqual([0, 3, 18]);
  });

  it("待つあいだに、2 つの一覧が同じ run の違う状態を返したら、全部を読み直して決める", async () => {
    const rival = run(9, { workflow: stopped(1).workflow });
    const done = { ...rival, state: "passed" } as const;
    const work = desk({
      runs: [
        [cancelled(1), rival],
        [cancelled(1), done],
      ],
    });
    const github = { ...work.value.github, unfinished: async () => [rival] };
    const sentAt: number[] = [];
    const rerun = async () => {
      sentAt.push(work.wait.mock.calls.length);
    };

    await resume({ ...work.value, github: { ...github, rerun } }, 7, one);

    expect(sentAt).toEqual([1]);
  });

  it("次の試行が見えるのを待つあいだは一覧だけを読み、終わったと言う前に全部を読み直す", async () => {
    const work = desk({
      runs: [[cancelled(1)], [cancelled(1)], [cancelled(1)], [run(1, { attempt: 2 })]],
    });
    const readAt: number[] = [];
    const direct = async (id: number, sha: string) => {
      readAt.push(work.wait.mock.calls.length);

      return work.value.github.run(id, sha);
    };

    const ending = await resume(
      { ...work.value, github: { ...work.value.github, run: direct } },
      7,
      one,
    );

    expect(ending.settled).toBe(true);
    expect(readAt).toEqual([0, 0, 3]);
  });

  it("1 回の読みで送るのは 10 本までにし、残りは読み直してから送る", async () => {
    const ids = Array.from({ length: 12 }, (_, index) => index + 1);
    const work = desk({ runs: [ids.map((id) => cancelled(id))] });
    const readBefore: number[] = [];
    const direct = vi.fn(work.value.github.run);
    const rerun = async () => {
      readBefore.push(direct.mock.calls.length);
    };

    await resume(
      { ...work.value, github: { ...work.value.github, run: direct, rerun } },
      7,
      held({ runs: ids.map((id) => stopped(id)) }),
    );

    expect(readBefore).toEqual([...Array.from({ length: 10 }, () => 12), 24, 24]);
  });
});

describe("refusalOf", () => {
  // ----- 正常系 -----
  it("操作してよい PR には、断る理由が無い", () => {
    expect(refusalOf(pull())).toBeNull();
  });

  // ----- 異常系 -----
  it.each(REFUSED)("%s には、断る理由を返す", (_, over, reason) => {
    expect(refusalOf(pull(over))).toContain(reason);
  });
});
