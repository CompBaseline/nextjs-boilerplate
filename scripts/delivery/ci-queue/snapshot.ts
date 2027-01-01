// GitHub の答えが全部そろっているかを確かめ、1 つの状態にまとめる。止める・再開する判断は、ここが返した
// 状態だけを使い、一覧や直接の答えを自分では読まない。

import {
  isUnfinished,
  type Job,
  MiscountedList,
  type PullRequest,
  type Run,
} from "../../lib/actions-runs.js";
import { contradicts, type HoldRecord } from "./record.js";
import { LINGERING_JOBS, lingers } from "./runs.js";

/** run を同時に読む数。GitHub は、短い間に並べた要求を断ることがある。 */
const PARALLEL_READS = 8;

/** 読む GitHub の操作。読めない答えは投げる。 */
export type RunReader = {
  readonly runs: (headSha: string) => Promise<readonly Run[]>;
  /** ブランチの、終わっていない run。前の head の run も含む。 */
  readonly unfinished: (branch: string) => Promise<readonly Run[]>;
  readonly run: (runId: number, headSha: string) => Promise<Run>;
  readonly jobs: (runId: number) => Promise<readonly Job[]>;
};

/** run の一覧だけの答え。ID から、一覧の行への表。同じ ID が、別の一覧に 2 度出ることがある。 */
type Listed = ReadonlyMap<number, readonly Run[]>;

/** すべての答えがそろった、PR 1 本の状態。 */
export type Snapshot = {
  readonly kind: "agreed";
  /** これまでに見た、この PR だけの run の、いまの状態。 */
  readonly runs: readonly Run[];
  readonly listed: Listed;
  /** 取り消しの後も残る job だけが残っている run の ID。job を読まない読み方では、いつも空。 */
  readonly lingering: ReadonlySet<number>;
  /** PR が、いまは進めてよい状態でない理由。進めてよければ null。 */
  readonly refusal: string | null;
};

/** 答えがそろわず、何も決められないこと。 */
export type Undetermined = {
  readonly kind: "undetermined";
  readonly reason: string;
  /** 少し待って読み直せば、そろい得る食い違い。待っても変わらないものは null。 */
  readonly retryable: MiscountedList | null;
};

/** 何を読むか。 */
export type Scope = {
  readonly pull: PullRequest;
  readonly list: () => Promise<readonly Run[]>;
  /** 一覧の run のうち、判断に使うもの。 */
  readonly isRelated: (run: Run) => boolean;
  readonly readsJobs: boolean;
  /** いま読んだ PR を、進めてはいけない理由。 */
  readonly refusalOf: (pull: PullRequest) => string | null;
};

/** 待つあいだに見る答え。まだ待つと決めることにだけ使う。 */
export type Glance = Pick<Snapshot, "lingering" | "listed">;

/** いまの状態を読む関数の組。 */
export type SnapshotReader = {
  /** 全部を直接読み直し、記録とも突き合わせる。送る前と、終わったと言う前に使う。 */
  readonly confirm: (record: HoldRecord) => Promise<Snapshot | Undetermined>;
  /** 一覧だけを読む。件数が合わなければ null。 */
  readonly glance: () => Promise<Glance | null>;
  /** PR だけを読み直し、進めてはいけない理由を返す。 */
  readonly refusal: () => Promise<string | null>;
};

/** 答えの食い違いを見つけたときの文。 */
const REASONS = {
  missing: "判定不能: 頼んだ run の答えが返りません",
  owner: "判定不能: この PR だけのものと決められない run があります",
  workflow: "判定不能: 同じ run の workflow が、答えによって違います",
  wavering: "判定不能: run の状態が、前に読んだときより戻っています",
  record: "判定不能: 止めた記録と食い違う run があります",
} as const;

/** 確かめた結果。食い違いがあれば、その理由。 */
type Accepted = {
  readonly reason: string | null;
  /** この PR の run の状態。 */
  readonly own: ReadonlyMap<number, Run>;
};

/**
 * 状態を読む関数を作る。前にそろった読みを覚えていて、それとの食い違いも見つける。
 *
 * @remarks
 * run がどの PR のものかは、一覧と直接の答えの全部が、同じ 1 つの PR を指したときだけ決める。一覧の答えが
 * 無い run は、直接の答えだけで決める。GitHub の一覧は、動いている run を落とすことがある。
 *
 * @param github - 読む操作
 * @param scope - 何を読むか
 * @returns 状態を読む関数の組。件数が合わないほかの読めない答えは、そのまま投げる
 */
export function snapshotReader(
  github: RunReader & { readonly pullRequest: (number: number) => Promise<PullRequest> },
  scope: Scope,
): SnapshotReader {
  let latest: ReadonlyMap<number, Run> = new Map();
  /** 一覧を読む。前にこの PR のものと読んだ run は、いまの行が条件に合わなくても残す。 */
  const list = async () =>
    relatedOf(await scope.list(), (run) => latest.has(run.id) || scope.isRelated(run));
  /** PR を読み直し、進めてはいけない理由を返す。 */
  const refusal = async () => scope.refusalOf(await github.pullRequest(scope.pull.number));

  return {
    confirm: async (record) => {
      try {
        const listed = await list();
        const direct = await readDirectly(github, scope.pull.head.sha, record, listed, latest);
        const { reason, own } = accept(direct, listed, record, latest, scope.pull.number);
        if (reason !== null) return undetermined(reason, null);

        const runs = [...own.values()];
        const lingering = scope.readsJobs ? await lingeringJobs(github, runs) : null;
        latest = own;

        return {
          kind: "agreed",
          runs,
          listed,
          lingering: new Set(lingering?.keys()),
          refusal: await refusal(),
        };
      } catch (error) {
        if (error instanceof MiscountedList) return undetermined(error.message, error);

        throw error;
      }
    },
    glance: async () => {
      try {
        const listed = await list();
        const lingering = scope.readsJobs
          ? await lingeringJobs(github, [...listed.values()].flat())
          : null;

        return { listed, lingering: new Set(lingering?.keys()) };
      } catch (error) {
        if (error instanceof MiscountedList) return null;

        throw error;
      }
    },
    refusal,
  };
}

/**
 * 記録にある run、一覧に出た run、前にこの PR のものと読んだ run を、1 本ずつ直接読む。
 *
 * @param github - 読む操作
 * @param headSha - PR の先頭のコミット
 * @param record - 止めたときの記録
 * @param listed - いま読んだ一覧
 * @param latest - この PR の run の、前に読んだ状態
 * @returns 読むべき run の ID から、直接の答えへの表。答えが返らなかったものは undefined
 * @throws run を読めないとき
 */
async function readDirectly(
  github: RunReader,
  headSha: string,
  record: HoldRecord,
  listed: Listed,
  latest: ReadonlyMap<number, Run>,
): Promise<ReadonlyMap<number, Run | undefined>> {
  const seen = [...latest.values(), ...[...listed.values()].flat()];
  const heads = new Map([
    ...record.runs.map(({ id }) => [id, headSha] as const),
    ...seen.map((run) => [run.id, run.head] as const),
  ]);
  const requests = [...heads];
  const answers = new Map<number, Run>();
  for (let start = 0; start < requests.length; start += PARALLEL_READS) {
    const read = await Promise.all(
      requests.slice(start, start + PARALLEL_READS).map(([id, sha]) => github.run(id, sha)),
    );
    for (const run of read) answers.set(run.id, run);
  }

  return new Map([...heads.keys()].map((id) => [id, answers.get(id)]));
}

/**
 * 答えの全部がそろっているかを確かめ、この PR の run の状態を新しくする。
 *
 * @param direct - 直接の答え
 * @param listed - いま読んだ一覧
 * @param record - 止めたときの記録
 * @param latest - この PR の run の、前に読んだ状態
 * @param number - PR の番号
 * @returns 確かめた結果
 */
function accept(
  direct: ReadonlyMap<number, Run | undefined>,
  listed: Listed,
  record: HoldRecord,
  latest: ReadonlyMap<number, Run>,
  number: number,
): Accepted {
  const own = new Map(latest);
  const expected = new Set([...record.runs.map(({ id }) => id), ...latest.keys()]);
  const refuse = (reason: string): Accepted => ({ reason, own: latest });

  for (const [id, run] of direct) {
    if (run === undefined) return refuse(REASONS.missing);
    const answers = [run, ...(listed.get(id) ?? [])];
    if (answers.some(({ workflow }) => workflow !== run.workflow)) return refuse(REASONS.workflow);
    const owner = ownerOf(answers);
    if (owner === null || (owner !== number && expected.has(id))) return refuse(REASONS.owner);
    if (owner !== number) continue;
    if ([...answers, latest.get(id)].some((answer) => isBehind(run, answer))) {
      return refuse(REASONS.wavering);
    }
    own.set(id, run);
  }

  return contradicts([...own.values()], record) ? refuse(REASONS.record) : { reason: null, own };
}

/**
 * 取り消しの後も残る job だけが残っている run を選び、残っている job を数える。
 *
 * @param github - GitHub の操作
 * @param runs - 見る run
 * @returns run の ID から、残っている job の数への表
 * @throws job を読めないとき
 */
export async function lingeringJobs(
  github: Pick<RunReader, "jobs">,
  runs: readonly Run[],
): Promise<ReadonlyMap<number, number>> {
  const candidates = runs.filter((run) => isUnfinished(run) && LINGERING_JOBS.has(run.workflow));
  const counted = await Promise.all(
    candidates.map(async (run): Promise<readonly [number, number]> => {
      const jobs = await github.jobs(run.id);

      return [run.id, lingers(run, jobs) ? jobs.filter((job) => !job.finished).length : 0];
    }),
  );

  return new Map(counted.filter(([, jobs]) => jobs > 0));
}

/**
 * 前に見た状態より古い答えか。
 *
 * @param run - いまの答え
 * @param before - 前に見た状態
 * @returns 試行の番号が戻ったか、同じ試行が終わった後に動いていれば true
 */
function isBehind(run: Run, before: Run | undefined): boolean {
  if (before === undefined) return false;

  return (
    run.attempt < before.attempt ||
    (run.attempt === before.attempt && isUnfinished(run) && !isUnfinished(before))
  );
}

/**
 * 答えの全部が指す、ただ 1 つの PR を選ぶ。
 *
 * @param answers - 同じ run の答え
 * @returns PR の番号。答えによって違うか、1 つに決まらなければ null
 */
function ownerOf(answers: readonly Run[]): number | null {
  const [owner, ...rest] = new Set(
    answers.map(({ pullRequests }) => (pullRequests.length === 1 ? pullRequests[0] : undefined)),
  );

  return owner === undefined || rest.length > 0 ? null : owner;
}

/**
 * 一覧を ID ごとにまとめ、判断に使う run だけを残す。
 *
 * @remarks
 * 1 行でも判断に使うものに当たれば、その ID の行は全部残す。行ごとに選ぶと、食い違う行が落ちる。
 *
 * @param runs - まとめる run。同じ ID が 2 度出てもよい
 * @param isRelated - 判断に使うか
 * @returns ID から行への表
 */
function relatedOf(runs: readonly Run[], isRelated: (run: Run) => boolean): Listed {
  const groups = new Map<number, Run[]>();
  for (const run of runs) groups.set(run.id, [...(groups.get(run.id) ?? []), run]);

  return new Map([...groups].filter(([, rows]) => rows.some(isRelated)));
}

/**
 * 何も決められないことを表す。
 *
 * @param reason - 人に見せる文
 * @param retryable - 待てばそろい得る食い違い
 * @returns 何も決められないこと
 */
function undetermined(reason: string, retryable: MiscountedList | null): Undetermined {
  return { kind: "undetermined", reason, retryable };
}
