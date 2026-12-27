import { describe, expect, it, vi } from "vitest";

import {
  appliesTo,
  contradicts,
  type Desk,
  type HoldRecord,
  hold,
  lingeringJobs,
  parseRecord,
  refusalOf,
  resume,
  stillStopped,
} from "./control";
import { isUnfinished, type Job, type PullRequest, type Run } from "./runs";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const NEXT = "c".repeat(40);
const TEST = ".github/workflows/test.yaml";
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

type Script = {
  readonly runs: readonly (readonly Run[])[];
  readonly pulls?: readonly PullRequest[];
  readonly jobs?: readonly Job[];
  readonly single?: Run;
  /** 一覧で引いたときの答え。無ければ、直接読んだときの答え `runs` と同じ。 */
  readonly listed?: readonly (readonly Run[])[];
  readonly send?: (runId: number) => Promise<void>;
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
}: Script) => {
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
      jobs: async () => jobs,
      cancel,
      rerun,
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

describe("hold", () => {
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
    const work = desk({ runs: [[first], [second], [first, second]] });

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
      jobs: [{ name: "test", finished: false }],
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

  it("run が 1 本も出てこなければ、止めたとは言わない", async () => {
    const ending = await hold(desk({ runs: [[]] }).value, 7, null);

    expect(ending.settled).toBe(false);
    expect(ending.message).toContain("出そろいません");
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
    ["どの PR のものか決められないもの", { pullRequests: [] }],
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
});

describe("stillStopped", () => {
  // ----- 正常系 -----
  it("記録と同じ試行のまま、取り消されたか終わっていない run を返す", () => {
    const runs = [
      run(1, { state: "cancelled" }),
      run(2, { state: "waiting" }),
      run(3, { state: "passed" }),
      run(4, { state: "cancelled", attempt: 2 }),
      run(5, { state: "cancelled", workflow: LINT }),
    ];
    const record = held({ runs: [1, 2, 3, 4].map((id) => stopped(id)) });

    expect(stillStopped(runs, record).map(({ id }) => id)).toEqual([1, 2]);
  });
});

describe("contradicts", () => {
  // ----- 正常系 -----
  it.each([
    ["記録のとおりの run", run(1), false],
    ["記録より後の試行", run(1, { attempt: 2 }), false],
    ["記録に無い run", run(9, { workflow: LINT }), false],
    ["記録より前の試行", run(2), true],
    ["記録と違う workflow", run(1, { workflow: LINT }), true],
  ])("%s が、記録と食い違うかを答える", (_, subject, expected) => {
    expect(contradicts([subject], held({ runs: [stopped(1), stopped(2, 2)] }))).toBe(expected);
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

describe("appliesTo", () => {
  // ----- 正常系 -----
  it.each([
    ["同じ PR のまま", {}, true],
    ["base が先へ進んだ", { base: { name: "release/v1.0.0", sha: NEXT } }, true],
    ["base のブランチが変わった", { base: { name: "release/v2.0.0", sha: BASE } }, false],
    ["head が動いた", { head: { name: "feature/a", sha: NEXT } }, false],
  ])("%s とき、記録を使えるかを答える", (_, over, expected) => {
    expect(appliesTo(held(), pull(over))).toBe(expected);
  });
});

describe("lingeringJobs", () => {
  const waiting = run(1, { workflow: TEST, state: "waiting" });

  // ----- 正常系 -----
  it("残る job だけの run と、残っている job の数を返す", async () => {
    const jobs = async () => [
      { name: "test-shard", finished: true },
      { name: "test", finished: false },
    ];

    expect(await lingeringJobs({ jobs }, [waiting])).toEqual(new Map([[1, 1]]));
  });

  it("ほかの job も終わっていない run は含めない", async () => {
    const jobs = async () => [
      { name: "test-shard", finished: false },
      { name: "test", finished: false },
    ];

    expect(await lingeringJobs({ jobs }, [waiting])).toEqual(new Map());
  });

  it("残る job の無い workflow と、終わった run の job は読まない", async () => {
    const jobs = vi.fn(async () => []);

    await lingeringJobs({ jobs }, [
      run(1, { workflow: LINT }),
      run(2, { workflow: TEST, state: "passed" }),
    ]);

    expect(jobs).not.toHaveBeenCalled();
  });
});

describe("parseRecord", () => {
  // ----- 正常系 -----
  it("書いた記録を、同じ内容で読み戻す", () => {
    expect(parseRecord(JSON.stringify(held()), 7)).toEqual(held());
  });

  // ----- 異常系 -----
  it.each([
    ["ほかの PR の記録", held({ pullRequest: 8 })],
    ["null", null],
    ["PR の番号が無い記録", { ...held(), pullRequest: undefined }],
    ["head の名前が無い記録", { ...held(), head: { sha: HEAD } }],
    ["head の SHA が無い記録", { ...held(), head: { name: "feature/a" } }],
    ["base が無い記録", { ...held(), base: null }],
    ["run の一覧が無い記録", { ...held(), runs: {} }],
    ["run が項目を持たない記録", { ...held(), runs: [1] }],
    ["run の ID が無い記録", { ...held(), runs: [{ ...stopped(1), id: "1" }] }],
    ["run の workflow が無い記録", { ...held(), runs: [{ ...stopped(1), workflow: 1 }] }],
    ["run の試行の番号が無い記録", { ...held(), runs: [{ ...stopped(1), attempt: null }] }],
  ])("%s を断る", (_, value) => {
    expect(() => parseRecord(JSON.stringify(value), 7)).toThrow("#7 を止めた記録を読めません");
  });

  it("JSON でない記録を断る", () => {
    expect(() => parseRecord("{", 7)).toThrow(SyntaxError);
  });
});
