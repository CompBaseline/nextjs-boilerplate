import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MiscountedList, type PullRequest, type Run } from "../../lib/actions-runs";
import type { HoldRecord } from "./record";
import { LINGERING_JOBS } from "./runs";
import { lingeringJobs, type Scope, snapshotReader } from "./snapshot";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const TEST = ".github/workflows/a11y.yaml";
const LINT = ".github/workflows/lint.yaml";

beforeEach(() => {
  vi.spyOn(LINGERING_JOBS, "has").mockImplementation((workflow) => workflow === TEST);
  vi.spyOn(LINGERING_JOBS, "get").mockImplementation((workflow) =>
    workflow === TEST ? "report" : undefined,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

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

const NOTHING = held({ runs: [] });

const reader = (
  turns: readonly { readonly listed?: readonly Run[]; readonly direct?: readonly Run[] }[],
  over: Partial<Scope> = {},
) => {
  let turn = -1;
  const readRun = vi.fn(async (id: number) => {
    const { listed = [], direct = listed } = turns[turn] ?? {};
    const found = direct.find((candidate) => candidate.id === id);
    if (found === undefined) throw new Error(`run ${id} がありません`);

    return found;
  });
  const jobs = vi.fn(async () => [{ name: "report", finished: false }]);
  const pullRequest = vi.fn(async () => pull());
  const read = snapshotReader(
    { runs: async () => [], unfinished: async () => [], run: readRun, jobs, pullRequest },
    {
      pull: pull(),
      list: async () => {
        turn += 1;

        return turns[turn]?.listed ?? [];
      },
      isRelated: () => true,
      readsJobs: false,
      refusalOf: () => null,
      ...over,
    },
  );

  return { ...read, readRun, jobs, pullRequest };
};

const UNDETERMINED = { kind: "undetermined", retryable: null };

describe("snapshotReader", () => {
  // ----- 正常系 -----
  it("この PR だけの run を、直接の答えの状態で返す", async () => {
    const other = run(2, { pullRequests: [8] });
    const { confirm } = reader([
      { listed: [run(1), other], direct: [run(1, { state: "passed" }), other] },
    ]);

    expect(await confirm(NOTHING)).toEqual({
      kind: "agreed",
      runs: [run(1, { state: "passed" })],
      listed: new Map([
        [1, [run(1)]],
        [2, [other]],
      ]),
      lingering: new Set(),
      refusal: null,
    });
  });

  it("判断に使わない run は読まない", async () => {
    const { confirm, readRun } = reader([{ listed: [run(1), run(2)] }], {
      isRelated: ({ id }) => id === 1,
    });

    expect(await confirm(NOTHING)).toMatchObject({ runs: [run(1)] });
    expect(readRun).toHaveBeenCalledExactlyOnceWith(1, HEAD);
  });

  it("記録にある run は、一覧に無くても読む", async () => {
    const { confirm } = reader([{ listed: [], direct: [run(1)] }]);

    expect(await confirm(held({ runs: [stopped(1)] }))).toMatchObject({
      runs: [run(1)],
      listed: new Map(),
    });
  });

  it("一度見た run は、終わっていても、一覧から消えても、毎回読み直す", async () => {
    const done = run(1, { state: "passed" });
    const again = run(1, { attempt: 2 });
    const { confirm } = reader([
      { listed: [done] },
      { listed: [done], direct: [again] },
      { listed: [], direct: [{ ...again, state: "passed" }] },
    ]);

    expect(await confirm(NOTHING)).toMatchObject({ runs: [done] });
    expect(await confirm(NOTHING)).toMatchObject({ runs: [again] });
    expect(await confirm(NOTHING)).toMatchObject({ runs: [{ attempt: 2, state: "passed" }] });
  });

  it("run が多くても、同時に読む数を抑えて、全部を読む", async () => {
    const listed = Array.from({ length: 20 }, (_, index) => run(index + 1));
    let reading = 0;
    let most = 0;
    const read = snapshotReader(
      {
        runs: async () => listed,
        unfinished: async () => [],
        jobs: async () => [],
        pullRequest: async () => pull(),
        run: async (id) => {
          reading += 1;
          most = Math.max(most, reading);
          await Promise.resolve();
          reading -= 1;

          return run(id);
        },
      },
      {
        pull: pull(),
        list: async () => listed,
        isRelated: () => true,
        readsJobs: false,
        refusalOf: () => null,
      },
    );

    expect(await read.confirm(NOTHING)).toMatchObject({ runs: listed });
    expect(most).toBe(8);
  });

  it("頼まれたときだけ job を読み、残る job だけの run を返す", async () => {
    const listed = [run(1, { workflow: TEST })];
    const turns = [{ listed }, { listed }];
    const asked = reader(turns, { readsJobs: true });
    const unasked = reader(turns);

    expect(await asked.confirm(NOTHING)).toMatchObject({ lingering: new Set([1]) });
    expect(await asked.glance()).toMatchObject({ lingering: new Set([1]) });
    expect(await unasked.confirm(NOTHING)).toMatchObject({ lingering: new Set() });
    expect(await unasked.glance()).toMatchObject({ lingering: new Set() });
    expect(unasked.jobs).not.toHaveBeenCalled();
  });

  it("run を全部読んだ後に PR を読み、進めてはいけない理由を返す", async () => {
    const order: string[] = [];
    const { confirm, refusal, readRun, pullRequest } = reader([{ listed: [run(1)] }], {
      refusalOf: ({ number }) => `#${number} は閉じています`,
    });
    readRun.mockImplementation(async () => {
      order.push("run");

      return run(1);
    });
    pullRequest.mockImplementation(async () => {
      order.push("pull");

      return pull();
    });

    expect(await confirm(NOTHING)).toMatchObject({ kind: "agreed", refusal: "#7 は閉じています" });
    expect(order).toEqual(["run", "pull"]);
    expect(await refusal()).toBe("#7 は閉じています");
  });

  it("待つあいだの読み方では、一覧だけを読む", async () => {
    const { glance, readRun, pullRequest } = reader([{ listed: [run(1)] }]);

    expect(await glance()).toEqual({ listed: new Map([[1, [run(1)]]]), lingering: new Set() });
    expect(readRun).not.toHaveBeenCalled();
    expect(pullRequest).not.toHaveBeenCalled();
  });

  // ----- 異常系 -----
  it("2 つの一覧が、同じ run を別の PR のものと返したら、判定不能にする", async () => {
    const { confirm } = reader([
      { listed: [run(1), run(1, { pullRequests: [8] })], direct: [run(1)] },
    ]);

    expect(await confirm(NOTHING)).toMatchObject(UNDETERMINED);
  });

  it("一覧と直接の答えが、別々のほかの PR を指したら、判定不能にする", async () => {
    const { confirm } = reader([
      { listed: [run(1, { pullRequests: [8] })], direct: [run(1, { pullRequests: [9] })] },
    ]);

    expect(await confirm(NOTHING)).toMatchObject(UNDETERMINED);
  });

  it("判断に使う run の行のうち、選ぶ条件に合わない行の食い違いも見つける", async () => {
    const { confirm } = reader(
      [{ listed: [run(1), run(1, { workflow: LINT, pullRequests: [8] })], direct: [run(1)] }],
      { isRelated: ({ workflow }) => workflow !== LINT },
    );

    expect(await confirm(NOTHING)).toMatchObject(UNDETERMINED);
  });

  it("前に読んだ run は、一覧の行が選ぶ条件から外れても、食い違いを見つける", async () => {
    const { confirm } = reader(
      [
        { listed: [run(1)] },
        { listed: [run(1, { workflow: LINT, attempt: 2 })], direct: [run(1, { state: "passed" })] },
      ],
      { isRelated: ({ workflow }) => workflow !== LINT },
    );

    expect(await confirm(NOTHING)).toMatchObject({ kind: "agreed" });
    expect(await confirm(NOTHING)).toMatchObject(UNDETERMINED);
  });

  it("同じ run の workflow が答えによって違えば、判定不能にする", async () => {
    const { confirm } = reader([{ listed: [run(1)], direct: [run(1, { workflow: LINT })] }]);

    expect(await confirm(NOTHING)).toMatchObject({
      ...UNDETERMINED,
      reason: "判定不能: 同じ run の workflow が、答えによって違います",
    });
  });

  it("頼んだ run と違う run の答えが返ったら、判定不能にする", async () => {
    const { confirm, readRun } = reader([{ listed: [] }]);
    readRun.mockResolvedValue(run(2));

    expect(await confirm(held({ runs: [stopped(1)] }))).toMatchObject({
      ...UNDETERMINED,
      reason: "判定不能: 頼んだ run の答えが返りません",
    });
  });

  it("前にこの PR のものだった run が、ほかの PR のものになったら、判定不能にする", async () => {
    const { confirm } = reader([
      { listed: [run(1, { state: "passed" })] },
      { listed: [run(1, { attempt: 2, pullRequests: [8] })] },
    ]);

    expect(await confirm(NOTHING)).toMatchObject({ kind: "agreed" });
    expect(await confirm(NOTHING)).toMatchObject(UNDETERMINED);
  });

  it.each([
    ["直接の答えが、一覧より前の試行", [run(1, { attempt: 2 })], [run(1)]],
    ["直接の答えだけが、まだ動いている", [run(1, { state: "passed" })], [run(1)]],
  ])("%s なら、判定不能にする", async (_, listed, direct) => {
    const { confirm } = reader([{ listed, direct }]);

    expect(await confirm(NOTHING)).toMatchObject(UNDETERMINED);
  });

  it("前の読みより古い状態に戻ったら、判定不能にする", async () => {
    const { confirm } = reader([{ listed: [run(1, { attempt: 2 })] }, { listed: [run(1)] }]);

    expect(await confirm(NOTHING)).toMatchObject({ kind: "agreed" });
    expect(await confirm(NOTHING)).toMatchObject(UNDETERMINED);
  });

  it("job の件数が合わずに捨てた読みは、次の読みと比べない", async () => {
    const { confirm, jobs } = reader(
      [
        { listed: [run(1, { workflow: TEST, attempt: 2 })] },
        { listed: [run(1, { workflow: TEST })] },
      ],
      { readsJobs: true },
    );
    jobs.mockRejectedValueOnce(new MiscountedList("件数が合いません"));

    expect(await confirm(NOTHING)).toMatchObject({ retryable: expect.any(MiscountedList) });
    expect(await confirm(NOTHING)).toMatchObject({ kind: "agreed", runs: [{ attempt: 1 }] });
  });

  it("記録と食い違う run があれば、判定不能にする", async () => {
    const { confirm } = reader([{ listed: [run(1, { workflow: LINT })] }]);

    expect(await confirm(held({ runs: [stopped(1)] }))).toMatchObject(UNDETERMINED);
  });

  it("一覧の件数が合わなければ、読み直してよい判定不能にし、待つあいだなら null を返す", async () => {
    const miscounted = new MiscountedList("件数が合いません");
    const { confirm, glance } = reader([], { list: () => Promise.reject(miscounted) });

    expect(await confirm(NOTHING)).toEqual({
      kind: "undetermined",
      reason: "件数が合いません",
      retryable: miscounted,
    });
    expect(await glance()).toBeNull();
  });

  it("ほかの読めない答えは、そのまま投げる", async () => {
    const { confirm } = reader([{ listed: [run(1)], direct: [] }]);
    const unlisted = reader([], { list: () => Promise.reject(new Error("知らない状態です")) });

    await expect(confirm(NOTHING)).rejects.toThrow("run 1 がありません");
    await expect(unlisted.glance()).rejects.toThrow("知らない状態です");
  });
});

describe("lingeringJobs", () => {
  const waiting = run(1, { workflow: TEST, state: "waiting" });

  // ----- 正常系 -----
  it("残る job だけの run と、残っている job の数を返す", async () => {
    const jobs = async () => [
      { name: "test-shard", finished: true },
      { name: "report", finished: false },
    ];

    expect(await lingeringJobs({ jobs }, [waiting])).toEqual(new Map([[1, 1]]));
  });

  it("ほかの job も終わっていない run は含めない", async () => {
    const jobs = async () => [
      { name: "test-shard", finished: false },
      { name: "report", finished: false },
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
