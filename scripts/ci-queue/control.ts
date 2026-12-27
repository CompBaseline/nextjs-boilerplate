// CI を止める・再開する相手の決め方と、途中で止まる条件。規則は [README](README.md) が持つ。
import { errorMessage } from "../lib/error-message.js";
import {
  currentRuns,
  isUnfinished,
  type Job,
  LINGERING_JOBS,
  lingers,
  type PullRequest,
  type Ref,
  type Run,
  runsOf,
  UNTOUCHED_WORKFLOWS,
  workflowName,
} from "./runs.js";

/** 読み直す回数の上限。 */
const POLLS = 18;
/** base にしてよいブランチ。 */
const RELEASE_LINE = /^release\//;

/** 止めた run と、止めたときの試行の番号。 */
export type StoppedRun = Pick<Run, "attempt" | "id" | "workflow">;

/** 止めたときの記録。再開するのは、ここにある run だけ。 */
export type HoldRecord = {
  readonly pullRequest: number;
  readonly head: Ref;
  readonly base: Ref;
  readonly runs: readonly StoppedRun[];
};

/** 記録のファイルから読む項目。中身の形は、読む所で確かめる。 */
type Fields = {
  readonly [K in keyof HoldRecord | keyof Ref | keyof StoppedRun]?: unknown;
};

/** 使う GitHub の操作。読めない答えは投げる。 */
export type Github = {
  readonly pullRequest: (number: number) => Promise<PullRequest>;
  readonly runs: (headSha: string) => Promise<readonly Run[]>;
  /** ブランチの、終わっていない run。前の head の run も含む。 */
  readonly unfinished: (branch: string) => Promise<readonly Run[]>;
  readonly run: (runId: number, headSha: string) => Promise<Run>;
  readonly jobs: (runId: number) => Promise<readonly Job[]>;
  readonly cancel: (runId: number) => Promise<void>;
  readonly rerun: (runId: number) => Promise<void>;
};

/** 外とのやりとり。 */
export type Desk = {
  readonly github: Github;
  /** 次に一覧を読むまで待つ。 */
  readonly wait: () => Promise<void>;
  readonly save: (record: HoldRecord) => void;
  readonly tell: (line: string) => void;
};

/** 終わり方。`settled` は、頼んだことが済んだと確かめられたか。 */
export type Ending = { readonly settled: boolean; readonly message: string };

/**
 * PR 1 本の、終わっていない CI を止める。
 *
 * @remarks
 * 1 本送るたびに読み直し、その 1 回の読みだけで次を決める。
 *
 * push の直後は、GitHub の一覧が run を一部しか返さないことがある。止める run が 0 本で、run の顔ぶれも
 * 同じ、を 2 回続けて読むまで終わらない。それでも、後から出る run が無いとは言い切れない。
 *
 * @param desk - 外とのやりとり
 * @param number - PR の番号
 * @param saved - 前に止めたときの記録
 * @returns 終わり方
 * @throws GitHub の答えを読めないとき
 */
export async function hold(desk: Desk, number: number, saved: HoldRecord | null): Promise<Ending> {
  const pull = await desk.github.pullRequest(number);
  const refusal = refusalOf(pull);
  if (refusal !== null) return unsettled(refusal);

  const asked = new Set<string>();
  const seen = new Map<number, Run>();
  let record = recordFor(pull, saved);
  let quietSize = 0;
  let waits = 0;

  while (true) {
    const { own, doubtful } = runsOf(await desk.github.runs(pull.head.sha), number);
    const wanted = record.runs.map(({ id }) => ({ id, head: pull.head.sha }));
    const runs = await look(desk.github, own, wanted, seen);
    if (runs === null) return unsettled(WAVERING);
    if (doubtful || runsOf(runs, number).own.length !== runs.length) return unsettled(DOUBTFUL);
    if (contradicts(runs, record)) return unsettled(MISMATCHED);

    const left = await stoppable(desk.github, runs);
    const unsent = left.filter((run) => !asked.has(attemptKey(run)));
    const moved = await movedSince(desk.github, pull);
    if (moved !== null) {
      return unsettled(
        unsent.length === 0 ? moved : `${moved}。取り消しを送っていない run: ${names(unsent)}`,
      );
    }

    const [next] = unsent;
    if (next !== undefined) {
      asked.add(attemptKey(next));
      record = { ...record, runs: withStopped(record.runs, next) };
      desk.save(record);
      await request(desk, "取り消し", next, desk.github.cancel);
      quietSize = 0;
      continue;
    }

    const isComplete = own.length > 0 && own.length === runs.length;
    if (left.length === 0 && isComplete && quietSize === runs.length) {
      return settled(
        asked.size === 0
          ? `#${number} に止める run はありません（${pull.head.sha}）`
          : `#${number} の、一覧に見えている CI を止めました（${pull.head.sha}）`,
      );
    }
    if (waits === POLLS) {
      return unsettled(
        left.length === 0
          ? `#${number} の run が出そろいません。一覧を読み直してください`
          : `止まりきっていない run: ${names(left)}`,
      );
    }
    quietSize = left.length === 0 && isComplete ? runs.length : 0;
    waits += 1;
    await desk.wait();
  }
}

/**
 * {@link hold} が止めた run を、もう一度走らせる。
 *
 * @remarks
 * 同じ workflow の run は、後から始まったものが動いているものを取り消し得る。1 本送るたびに読み直し、
 * 同じ workflow のほかの run が動いているあいだは待つ。前の head の run も同じ group に入るので、それも
 * 待つ。一覧がほかの PR だけのものと返した run は、group が違うので待たない。
 *
 * 待ちきれなければ残りの名前を出して終わり、打ち直すと続きから送る。
 *
 * @param desk - 外とのやりとり
 * @param number - PR の番号
 * @param saved - 止めたときの記録
 * @returns 終わり方。次の試行がすべて見えたら済んだとする
 * @throws GitHub の答えを読めないとき
 */
export async function resume(
  desk: Desk,
  number: number,
  saved: HoldRecord | null,
): Promise<Ending> {
  if (saved === null) return unsettled(`#${number} を止めた記録がありません`);

  const pull = await desk.github.pullRequest(number);
  const refusal = refusalOf(pull) ?? resumeRefusalOf(pull, saved);
  if (refusal !== null) return unsettled(refusal);
  if (pull.base.sha !== saved.base.sha) {
    desk.tell(
      "base は、止めた後に進んでいます。再開した検査が見るのは、最初の実行の merge commit です",
    );
  }

  const recorded = new Set(saved.runs.map(({ id }) => id));
  const workflows = new Set(saved.runs.map(({ workflow }) => workflow));
  const wanted = saved.runs.map(({ id }) => ({ id, head: pull.head.sha }));
  const asked = new Set<number>();
  const seen = new Map<number, Run>();
  let waits = 0;

  while (true) {
    const [unfinished, ofHead] = await Promise.all([
      desk.github.unfinished(pull.head.name),
      desk.github.runs(pull.head.sha),
    ]);
    const listed = [...unfinished, ...ofHead];
    const near = new Set(listed.filter((run) => !isElsewhere(run, number)).map(({ id }) => id));
    const related = listed.filter(
      ({ id, workflow }) => recorded.has(id) || (workflows.has(workflow) && near.has(id)),
    );
    const runs = await look(desk.github, related, wanted, seen);
    if (runs === null) return unsettled(WAVERING);
    const targets = runs.filter(({ id }) => recorded.has(id));
    if (runsOf(targets, number).own.length !== targets.length) return unsettled(DOUBTFUL);
    if (contradicts(targets, saved)) return unsettled(MISMATCHED);

    const left = stillStopped(targets, saved);
    const moved = await movedSince(desk.github, pull);
    if (moved !== null) {
      const unsent = left.filter(({ id }) => !asked.has(id));

      return unsettled(
        unsent.length === 0 ? moved : `${moved}。再実行を送っていない run: ${names(unsent)}`,
      );
    }
    if (left.length === 0) {
      return settled(
        asked.size === 0
          ? `#${number} に再開する run はありません`
          : `#${number} の CI を再開しました（${asked.size} 本）`,
      );
    }

    const rivals = runs.filter(isUnfinished);
    const occupied = new Set(
      [...rivals, ...left.filter(({ id }) => asked.has(id))].map(({ workflow }) => workflow),
    );
    const next = currentRuns(left).find(({ workflow }) => !occupied.has(workflow));
    if (next !== undefined) {
      asked.add(next.id);
      await request(desk, "再実行", next, desk.github.rerun);
      continue;
    }
    if (waits === POLLS) return unsettled(`再開を確かめられていない run: ${names(left)}`);
    waits += 1;
    await desk.wait();
  }
}

/**
 * 止めたときの記録を読む。
 *
 * @param source - 記録のファイルの中身
 * @param number - 記録があるはずの PR の番号
 * @returns 記録
 * @throws 形が違うとき。ほかの PR の記録のとき
 */
export function parseRecord(source: string, number: number): HoldRecord {
  const value: unknown = JSON.parse(source);
  if (!isHoldRecord(value) || value.pullRequest !== number) {
    throw new Error(`#${number} を止めた記録を読めません`);
  }

  return value;
}

/**
 * 記録した試行のまま、取り消されたか、まだ終わっていない run を選ぶ。
 *
 * @param runs - いまの head の run
 * @param record - 止めたときの記録
 * @returns 選んだ run
 */
export function stillStopped(runs: readonly Run[], record: HoldRecord): readonly Run[] {
  const attempts = new Map(record.runs.map((run) => [run.id, run.attempt]));

  return runs.filter(
    (run) =>
      attempts.get(run.id) === run.attempt &&
      !UNTOUCHED_WORKFLOWS.has(run.workflow) &&
      (run.state === "cancelled" || isUnfinished(run)),
  );
}

/**
 * 記録と食い違う run があるか。
 *
 * @param runs - いまの head の run
 * @param record - 止めたときの記録
 * @returns 記録にある run の workflow が違うか、試行の番号が記録より前なら true
 */
export function contradicts(runs: readonly Run[], record: HoldRecord): boolean {
  const recorded = new Map(record.runs.map((run) => [run.id, run]));

  return runs.some((run) => {
    const stopped = recorded.get(run.id);

    return (
      stopped !== undefined && (run.workflow !== stopped.workflow || run.attempt < stopped.attempt)
    );
  });
}

/**
 * 記録が、いまの PR に使えるか。
 *
 * @param record - 止めたときの記録
 * @param pull - いまの PR
 * @returns head と、base のブランチが同じなら true
 */
export function appliesTo(record: HoldRecord, pull: PullRequest): boolean {
  return sameRef(record.head, pull.head) && record.base.name === pull.base.name;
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
  github: Pick<Github, "jobs">,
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

/** PR との対応を 1 つに決められない run があったときの文。 */
const DOUBTFUL = "判定不能: この PR だけのものと決められない run があります";

/** 前に見た状態より古い答えが返ったときの文。 */
const WAVERING = "判定不能: run の状態が、前に読んだときより戻っています";

/** 記録と run が食い違うときの文。 */
const MISMATCHED = "判定不能: 止めた記録と食い違う run があります";

/**
 * 止めも再開もしない PR なら、その理由を返す。
 *
 * @param pull - PR
 * @returns 理由。進めてよければ null
 */
export function refusalOf(pull: PullRequest): string | null {
  if (!pull.open) return `#${pull.number} は閉じています`;
  if (pull.fork) return `#${pull.number} は fork からの PR です`;
  if (!pull.mine) return `#${pull.number} はほかの作者の PR です`;
  if (!RELEASE_LINE.test(pull.base.name)) {
    return `#${pull.number} の base（${pull.base.name}）はリリース線ではありません`;
  }
  if (pull.autoMerge) return `#${pull.number} は自動 merge が有効です`;

  return null;
}

/**
 * 止めた後に変わったせいで再開できないなら、その理由を返す。
 *
 * @param pull - いまの PR
 * @param saved - 止めたときの記録
 * @returns 理由。進めてよければ null
 */
function resumeRefusalOf(pull: PullRequest, saved: HoldRecord): string | null {
  if (!sameRef(pull.head, saved.head)) return "head が、止めたときから変わっています";
  if (pull.base.name !== saved.base.name) return "base のブランチが、止めたときから変わっています";
  if (pull.mergeability === "conflicting") return "base と衝突しています";
  if (pull.mergeability === "undecided") {
    return "衝突の有無を GitHub が判定中です。少し待って、もう一度打ってください";
  }

  return null;
}

/**
 * run に操作を送る。失敗しても投げない。
 *
 * @remarks
 * 失敗の答えが返っても、届いていることがある。呼び出し側が、次に読んだ run で確かめる。
 *
 * @param desk - 外とのやりとり
 * @param label - 操作の呼び名
 * @param run - 送る相手
 * @param send - 送る操作
 */
async function request(
  desk: Desk,
  label: string,
  run: Run,
  send: (runId: number) => Promise<void>,
): Promise<void> {
  try {
    await send(run.id);
    desk.tell(`${label}を送りました: ${described(run)}`);
  } catch (error) {
    desk.tell(`${label}を送れたか分かりません: ${described(run)}: ${errorMessage(error)}`);
  }
}

/**
 * 始めたときから PR が変わっていれば、その理由を返す。
 *
 * @param github - GitHub の操作
 * @param pull - 始めたときの PR
 * @returns 理由。変わっていなければ null
 * @throws PR を読めないとき
 */
async function movedSince(github: Github, pull: PullRequest): Promise<string | null> {
  const now = await github.pullRequest(pull.number);
  const refusal = refusalOf(now);
  if (refusal !== null) return refusal;

  return sameRef(now.head, pull.head) && sameRef(now.base, pull.base)
    ? null
    : "head か base が途中で変わりました";
}

/**
 * 取り消しの要る run を選ぶ。
 *
 * @param github - GitHub の操作
 * @param runs - この PR の run
 * @returns 選んだ run
 * @throws job を読めないとき
 */
async function stoppable(github: Github, runs: readonly Run[]): Promise<readonly Run[]> {
  const lingering = await lingeringJobs(github, runs);

  return runs.filter(
    (run) => isUnfinished(run) && !UNTOUCHED_WORKFLOWS.has(run.workflow) && !lingering.has(run.id),
  );
}

/**
 * まだ終わっていないはずの run と、読むと決まっている run を、1 本ずつ直接読む。
 *
 * @remarks
 * GitHub の一覧は、動いている run を落とすことがある。一度見た run は、一覧から消えても、終わったと読めるまで
 * 読み続ける。
 *
 * @param github - GitHub の操作
 * @param listed - いま読んだ一覧
 * @param wanted - 状態によらず読む run
 * @param seen - これまでに見た run。いまの読みで新しくする
 * @returns これまでに見たすべての run の、いまの状態。前に見た状態より古い答えが返れば null
 * @throws run を読めないとき
 */
async function look(
  github: Github,
  listed: readonly Run[],
  wanted: readonly Pick<Run, "head" | "id">[],
  seen: Map<number, Run>,
): Promise<readonly Run[] | null> {
  for (const run of listed) {
    if (!isBehind(run, seen.get(run.id))) seen.set(run.id, run);
  }

  const heads = new Map(
    [...wanted, ...[...seen.values()].filter(isUnfinished)].map(({ id, head }) => [id, head]),
  );
  const read = await Promise.all([...heads].map(([id, head]) => github.run(id, head)));
  if (read.some((run) => isBehind(run, seen.get(run.id)))) return null;
  for (const run of read) seen.set(run.id, run);

  return [...seen.values()];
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
 * ほかの PR 1 本だけにつながる run か。
 *
 * @param run - 見る run
 * @param number - この PR の番号
 * @returns ほかの PR のものと言い切れれば true
 */
function isElsewhere(run: Run, number: number): boolean {
  return run.pullRequests.length === 1 && run.pullRequests[0] !== number;
}

/**
 * 同じ head をもう一度止めるときは前の記録に続け、違えば新しく始める。
 *
 * @param pull - 止める PR
 * @param saved - 前の記録
 * @returns 書き足す元の記録
 */
function recordFor(pull: PullRequest, saved: HoldRecord | null): HoldRecord {
  if (saved !== null && appliesTo(saved, pull)) return saved;

  return { pullRequest: pull.number, head: pull.head, base: pull.base, runs: [] };
}

/**
 * 記録に run を足す。同じ run は、新しい試行の番号に置き換える。
 *
 * @param recorded - いまの記録の run
 * @param run - 足す run
 * @returns 足した後の run
 */
function withStopped(
  recorded: readonly StoppedRun[],
  { id, workflow, attempt }: Run,
): readonly StoppedRun[] {
  return [...recorded.filter((run) => run.id !== id), { id, workflow, attempt }];
}

/**
 * ブランチの名前も先頭も同じか。
 *
 * @param a - 片方
 * @param b - もう片方
 * @returns 同じなら true
 */
function sameRef(a: Ref, b: Ref): boolean {
  return a.name === b.name && a.sha === b.sha;
}

/**
 * run の試行 1 回を指すキー。
 *
 * @param run - 指す run
 * @returns キー
 */
function attemptKey(run: Run): string {
  return `${run.id}/${run.attempt}`;
}

/**
 * run 1 本を、一覧や GitHub で探せる形で表す。
 *
 * @param run - 表す run
 * @returns 名前、ID、試行の番号
 */
function described(run: Run): string {
  return `${workflowName(run)}（${run.id}、${run.attempt} 回目）`;
}

/**
 * run の並びを 1 行で表す。
 *
 * @param runs - 表す run
 * @returns カンマ区切りの 1 行
 */
function names(runs: readonly Run[]): string {
  return runs.map(described).join(", ");
}

/**
 * 値が記録の形をしているか。
 *
 * @param value - 確かめる値
 * @returns 記録の形なら true
 */
function isHoldRecord(value: unknown): value is HoldRecord {
  return (
    isObject(value) &&
    typeof value.pullRequest === "number" &&
    isRef(value.head) &&
    isRef(value.base) &&
    Array.isArray(value.runs) &&
    value.runs.every(isStoppedRun)
  );
}

/**
 * 値が、止めた run の形をしているか。
 *
 * @param value - 確かめる値
 * @returns 形が合えば true
 */
function isStoppedRun(value: unknown): value is StoppedRun {
  return (
    isObject(value) &&
    typeof value.id === "number" &&
    typeof value.workflow === "string" &&
    typeof value.attempt === "number"
  );
}

/**
 * 値が、ブランチの名前と先頭の組か。
 *
 * @param value - 確かめる値
 * @returns 形が合えば true
 */
function isRef(value: unknown): value is Ref {
  return isObject(value) && typeof value.name === "string" && typeof value.sha === "string";
}

/**
 * 値が項目を持つか。
 *
 * @param value - 確かめる値
 * @returns 項目を持てば true
 */
function isObject(value: unknown): value is Fields {
  return value !== null && typeof value === "object";
}

/**
 * 済んだと確かめられた終わり方。
 *
 * @param message - 人に見せる文
 * @returns 終わり方
 */
function settled(message: string): Ending {
  return { settled: true, message };
}

/**
 * 断ったか、一部が残った終わり方。
 *
 * @param message - 人に見せる文
 * @returns 終わり方
 */
function unsettled(message: string): Ending {
  return { settled: false, message };
}
