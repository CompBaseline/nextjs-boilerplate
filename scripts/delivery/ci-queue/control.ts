// CI を止める・再開する相手の決め方と、途中で止まる条件。規則は [README](README.md) が持つ。

import {
  currentRuns,
  isUnfinished,
  type PullRequest,
  type Run,
  workflowName,
} from "../../lib/actions-runs.js";
import { errorMessage } from "../../lib/error-message.js";
import { appliesTo, type HoldRecord, sameRef, stillStopped, withStopped } from "./record.js";
import { UNTOUCHED_WORKFLOWS } from "./runs.js";
import {
  type Glance,
  type RunReader,
  type Snapshot,
  type SnapshotReader,
  snapshotReader,
  type Undetermined,
} from "./snapshot.js";

/** 読み直す回数の上限。 */
const POLLS = 18;
/** 1 回の読みで送る run の上限。多いほど、最後に送るときの読みが古くなる。 */
const BATCH = 10;
/** 一覧と job を 1 回ずつ読むのに使う API の回数の、多めの見積もり。 */
const CALLS_PER_LISTING = 12;
/** 送った後に、全部を読み直す回数の見積もり。 */
const FINAL_READINGS = 3;
/** base にしてよいブランチの頭。 */
const RELEASE_LINE = "release/";

/** 使う GitHub の操作。読めない答えは投げる。 */
export type Github = RunReader & {
  readonly pullRequest: (number: number) => Promise<PullRequest>;
  readonly cancel: (runId: number) => Promise<void>;
  readonly rerun: (runId: number) => Promise<void>;
  /** この 1 時間に、あと何回 API を呼べるか。 */
  readonly remainingCalls: () => Promise<number>;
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

/** 終わること。 */
type End = { readonly kind: "end"; readonly ending: Ending };

/** 一覧だけを見て、まだ待つと言えるか。 */
type StaysBlocked = (glance: Glance) => boolean;

/** 次の一手。 */
type Step =
  /** 先頭から順に送る。 */
  | { readonly kind: "send"; readonly runs: readonly Run[] }
  | {
      readonly kind: "wait";
      readonly otherwise: Ending;
      /** 一覧だけを見て、まだ待つと言えるか。null なら、一覧だけでは決めず、次に全部を読み直す。 */
      readonly staysBlocked: StaysBlocked | null;
    }
  | End;

/** 1 回の読みの後の動き。`again` は、待たずに読み直す。 */
type Turn =
  | { readonly kind: "again" }
  | { readonly kind: "wait"; readonly staysBlocked: StaysBlocked | null }
  | End;

/** 繰り返しのあいだ覚えておくこと。 */
type Pace = {
  /** これまでに待った回数。 */
  waits: number;
  /** API の残りの回数が、最後まで送るのに足りると確かめたか。 */
  isAffordable: boolean;
};

/** 止めるか再開するかで変わる所。 */
type Plan = {
  readonly label: "取り消し" | "再実行";
  readonly reader: SnapshotReader;
  readonly record: () => HoldRecord;
  /** まだ送っていない、送るべき run を選ぶ。 */
  readonly unsent: (snapshot: Snapshot) => readonly Run[];
  readonly decide: (snapshot: Snapshot, unsent: readonly Run[]) => Step;
  readonly send: (run: Run) => Promise<void>;
  /** 件数が合わず、読んだことにならなかった。 */
  readonly onMiscount: () => void;
};

/**
 * PR 1 本の、終わっていない CI を止める。
 *
 * @remarks
 * 全部を読み直し、その 1 回の読みで、次に送る何本かを決める。同じ workflow からは 1 本だけ選ぶ。
 *
 * push の直後は、GitHub の一覧が run を一部しか返さないことがある。止める run が 0 本で、run の顔ぶれも
 * 同じ、を 2 回続けて読むまで終わらない。それでも、後から出る run が無いとは言い切れない。
 *
 * @param desk - 外とのやりとり
 * @param number - PR の番号
 * @param saved - 前に止めたときの記録
 * @returns 終わり方
 * @throws GitHub の答えを読めないとき。一覧の件数が、待っても合わないとき
 */
export async function hold(desk: Desk, number: number, saved: HoldRecord | null): Promise<Ending> {
  const { github } = desk;
  const pull = await github.pullRequest(number);
  const refusal = refusalOf(pull);
  if (refusal !== null) return unsettled(refusal);

  let record = recordFor(pull, saved);
  const progress: HoldProgress = {
    pull,
    recordedBefore: new Set(record.runs.map(({ id }) => id)),
    asked: [],
    quiet: null,
  };

  return drive(desk, {
    label: "取り消し",
    reader: snapshotReader(github, {
      pull,
      list: () => github.runs(pull.head.sha),
      isRelated: () => true,
      readsJobs: true,
      refusalOf: (now) => refusalOf(now) ?? movedReason(now, pull),
    }),
    record: () => record,
    unsent: (snapshot) => unsentCancels(snapshot, progress),
    decide: (snapshot, unsent) => nextHold(snapshot, unsent, progress),
    send: async (run) => {
      progress.asked.push(run);
      progress.quiet = null;
      record = { ...record, runs: withStopped(record.runs, run) };
      desk.save(record);
      await request(desk, "取り消し", run, github.cancel);
    },
    onMiscount: () => {
      progress.quiet = null;
    },
  });
}

/**
 * {@link hold} が止めた run を、もう一度走らせる。
 *
 * @remarks
 * 同じ workflow の run は、後から始まったものが動いているものを取り消し得る。1 回の読みで送るのは
 * 同じ workflow から 1 本だけにし、ほかの run が動いているあいだは待つ。前の head の run も同じ group に入るので、それも
 * 待つ。ほかの PR だけの run は、group が違うので待たない。
 *
 * 待ちきれなければ、残りの名前を出して終わる。打ち直すと、GitHub の答えから相手を決め直す。前に送った
 * 再実行がまだ答えに出ていなければ、もう一度送り得る。
 *
 * @param desk - 外とのやりとり
 * @param number - PR の番号
 * @param saved - 止めたときの記録
 * @returns 終わり方。次の試行がすべて見えたら済んだとする
 * @throws GitHub の答えを読めないとき。一覧の件数が、待っても合わないとき
 */
export async function resume(
  desk: Desk,
  number: number,
  saved: HoldRecord | null,
): Promise<Ending> {
  if (saved === null) return unsettled(`#${number} を止めた記録がありません`);

  const { github } = desk;
  const pull = await github.pullRequest(number);
  const refusal = refusalOf(pull) ?? resumeRefusalOf(pull, saved);
  if (refusal !== null) return unsettled(refusal);
  if (pull.base.sha !== saved.base.sha) {
    desk.tell(
      "base は、止めた後に進んでいます。再開した検査が見るのは、最初の実行の merge commit です",
    );
  }

  const recorded = new Set(saved.runs.map(({ id }) => id));
  const workflows = new Set(saved.runs.map(({ workflow }) => workflow));
  const asked = new Set<number>();

  return drive(desk, {
    label: "再実行",
    reader: snapshotReader(github, {
      pull,
      list: async () => [
        ...(await github.unfinished(pull.head.name)),
        ...(await github.runs(pull.head.sha)),
      ],
      isRelated: ({ id, workflow }) => recorded.has(id) || workflows.has(workflow),
      readsJobs: false,
      refusalOf: (now) => refusalOf(now) ?? movedReason(now, pull) ?? resumeRefusalOf(now, saved),
    }),
    record: () => saved,
    unsent: ({ runs }) => stillStopped(runs, saved).filter(({ id }) => !asked.has(id)),
    decide: (snapshot, unsent) => nextResume(snapshot, unsent, saved, asked),
    send: async (run) => {
      asked.add(run.id);
      await request(desk, "再実行", run, github.rerun);
    },
    onMiscount: () => {},
  });
}

/**
 * 読んで、決めて、送るか待つ、を終わるまで繰り返す。
 *
 * @remarks
 * 送る前と終わったと言う前は、必ず全部を読み直した状態で決める。待つあいだは一覧だけを読み、まだ待つと
 * 決めることにだけ使う。
 *
 * @param desk - 外とのやりとり
 * @param plan - 止めるか再開するかで変わる所
 * @returns 終わり方
 * @throws GitHub の答えを読めないとき。一覧の件数が、待っても合わないとき
 */
async function drive(desk: Desk, plan: Plan): Promise<Ending> {
  const pace: Pace = { waits: 0, isAffordable: false };

  while (true) {
    const snapshot = await plan.reader.confirm(plan.record());
    const turn =
      snapshot.kind === "undetermined"
        ? turnUnread(snapshot, plan, pace)
        : await turnRead(snapshot, desk, plan, pace);
    if (turn.kind === "end") return turn.ending;
    if (turn.kind === "wait") {
      pace.waits = await waitWhile(desk, plan.reader, turn.staysBlocked, pace.waits);
    }
  }
}

/**
 * 状態が決まらなかった読みの後の、次の動きを決める。
 *
 * @param reading - 決まらなかった読み
 * @param plan - 止めるか再開するかで変わる所
 * @param pace - これまでの進み
 * @returns 次の動き。件数が合わないだけなら待つ
 * @throws 件数が、待っても合わないとき
 */
function turnUnread({ reason, retryable }: Undetermined, plan: Plan, { waits }: Pace): Turn {
  if (retryable === null) return end(unsettled(reason));
  if (waits === POLLS) throw retryable;
  plan.onMiscount();

  return { kind: "wait", staysBlocked: null };
}

/**
 * 状態が決まった読みから、送るか、待つか、終わるかを決め、送るなら送る。
 *
 * @param snapshot - いまの状態
 * @param desk - 外とのやりとり
 * @param plan - 止めるか再開するかで変わる所
 * @param pace - これまでの進み。残りの回数が足りると分かれば覚える
 * @returns 次の動き。送り終えたら、すぐに読み直す
 * @throws 残りの回数か PR を読めないとき
 */
async function turnRead(snapshot: Snapshot, desk: Desk, plan: Plan, pace: Pace): Promise<Turn> {
  const unsent = plan.unsent(snapshot);
  if (snapshot.refusal !== null) return end(interrupted(snapshot.refusal, plan.label, unsent));

  const step = plan.decide(snapshot, unsent);
  if (step.kind === "end") return step;
  if (step.kind === "wait") return pace.waits === POLLS ? end(step.otherwise) : step;

  const shortage = pace.isAffordable ? null : await shortageOf(desk.github, snapshot, unsent);
  if (shortage !== null) return end(unsettled(shortage));
  pace.isAffordable = true;
  const stopped = await sendAll(plan, step.runs, unsent);

  return stopped === null ? { kind: "again" } : end(stopped);
}

/**
 * 選んだ run に、順に送る。2 本目からは、送る直前に PR を読み直す。
 *
 * @remarks
 * 1 本目の直前の PR は、全部を読み直したときの最後に読んである。
 *
 * @param plan - 止めるか再開するかで変わる所
 * @param runs - 送る run
 * @param unsent - まだ送っていない run の全部
 * @returns 途中で PR が変わったときの終わり方。全部送れば null
 * @throws PR を読めないとき
 */
async function sendAll(
  plan: Plan,
  runs: readonly Run[],
  unsent: readonly Run[],
): Promise<Ending | null> {
  for (const [index, run] of runs.entries()) {
    const refusal = index === 0 ? null : await plan.reader.refusal();
    if (refusal !== null) {
      const sent = new Set(runs.slice(0, index));

      return interrupted(
        refusal,
        plan.label,
        unsent.filter((candidate) => !sent.has(candidate)),
      );
    }
    await plan.send(run);
  }

  return null;
}

/**
 * 一覧だけを見て、まだ待つと言えるあいだ待つ。件数が合わない一覧は、待つ理由にも終える理由にもしない。
 * 一覧だけでは決めないときは、1 回だけ待つ。
 *
 * @param desk - 外とのやりとり
 * @param reader - 状態を読む関数の組
 * @param staysBlocked - まだ待つと言えるか。一覧だけでは決めないなら null
 * @param waits - これまでに待った回数
 * @returns 待ち終えた後の回数。上限まで
 * @throws 一覧を、件数が合わないほかの理由で読めないとき
 */
async function waitWhile(
  desk: Desk,
  reader: SnapshotReader,
  staysBlocked: StaysBlocked | null,
  waits: number,
): Promise<number> {
  if (staysBlocked === null) {
    await desk.wait();

    return waits + 1;
  }
  for (let count = waits + 1; count < POLLS; count += 1) {
    await desk.wait();
    const glance = await reader.glance();
    if (glance !== null && (isMixed(glance) || !staysBlocked(glance))) return count;
  }
  await desk.wait();

  return POLLS;
}

/**
 * 同じ run の行が、一覧によって違う状態を指すか。
 *
 * @param glance - 一覧だけの答え
 * @returns 試行の番号か、終わったかが違う行があれば true
 */
function isMixed({ listed }: Glance): boolean {
  return [...listed.values()].some(
    (rows) => new Set(rows.map((run) => `${attemptKey(run)}/${isUnfinished(run)}`)).size > 1,
  );
}

/**
 * API の残りの回数が、最後まで送るのに足りなければ、その理由を返す。
 *
 * @param github - GitHub の操作
 * @param snapshot - いまの状態
 * @param unsent - まだ送っていない run
 * @returns 理由。足りていれば null
 * @throws 残りの回数を読めないとき
 */
async function shortageOf(
  github: Github,
  { listed, runs }: Snapshot,
  unsent: readonly Run[],
): Promise<string | null> {
  const sameWorkflow = unsent.map(
    ({ workflow }) => unsent.filter((run) => run.workflow === workflow).length,
  );
  const readings = Math.max(Math.ceil(unsent.length / BATCH), ...sameWorkflow) + FINAL_READINGS;
  const targets = new Set([...listed.keys(), ...runs.map(({ id }) => id)]).size;
  const needed =
    readings * (targets + CALLS_PER_LISTING) + POLLS * CALLS_PER_LISTING + unsent.length;
  const remaining = await github.remainingCalls();

  return remaining < needed
    ? `API の残りの回数が足りないので、何も送っていません（残り ${remaining} 回、見込み ${needed} 回）`
    : null;
}

/** {@link hold} が覚えておくこと。 */
type HoldProgress = {
  readonly pull: PullRequest;
  /** 始める前からの記録にある run の ID。 */
  readonly recordedBefore: ReadonlySet<number>;
  /** 今回、取り消しを送った run。 */
  readonly asked: Run[];
  /** 止める run が 0 本だった、前の読みの一覧の顔ぶれ。続いていなければ null。 */
  quiet: string | null;
};

/**
 * まだ止まっていない、止める相手の run を選ぶ。
 *
 * @param runs - 選ぶ元の run
 * @param lingering - 残る job だけが残っている run の ID
 * @returns 選んだ run
 */
function stoppable(runs: readonly Run[], lingering: ReadonlySet<number>): readonly Run[] {
  return runs.filter(
    (run) => isUnfinished(run) && !UNTOUCHED_WORKFLOWS.has(run.workflow) && !lingering.has(run.id),
  );
}

/**
 * まだ取り消しを送っていない、止める相手の run を選ぶ。
 *
 * @param snapshot - いまの状態
 * @param progress - 覚えておくこと
 * @returns 選んだ run
 */
function unsentCancels({ runs, lingering }: Snapshot, { asked }: HoldProgress): readonly Run[] {
  const sent = new Set(asked.map(attemptKey));

  return stoppable(runs, lingering).filter((run) => !sent.has(attemptKey(run)));
}

/**
 * 止めるときの、次の一手を決める。
 *
 * @param snapshot - いまの状態
 * @param unsent - まだ取り消しを送っていない run
 * @param progress - 覚えておくこと。止める run が無い読みが続いているかを新しくする
 * @returns 次の一手
 */
function nextHold(snapshot: Snapshot, unsent: readonly Run[], progress: HoldProgress): Step {
  const { pull, asked } = progress;
  if (unsent.length > 0) return { kind: "send", runs: currentRuns(unsent).slice(0, BATCH) };

  const left = stoppable(snapshot.runs, snapshot.lingering);
  if (left.length > 0) {
    progress.quiet = null;
    const sent = new Set(asked.map(attemptKey));

    return {
      kind: "wait",
      otherwise: unsettled(`止まりきっていない run: ${names(left)}`),
      staysBlocked: ({ listed, lingering }) => {
        const moving = stoppable(rowsFor(listed, pull.number), lingering);

        return moving.length > 0 && moving.every((run) => sent.has(attemptKey(run)));
      },
    };
  }

  const members = coversAll(snapshot, progress)
    ? snapshot.runs
        .map(({ id }) => id)
        .filter((id) => snapshot.listed.has(id))
        .sort((a, b) => a - b)
        .join()
    : null;
  if (members !== null && progress.quiet === members) {
    return end(
      settled(
        asked.length === 0
          ? `#${pull.number} に止める run はありません（${pull.head.sha}）`
          : `#${pull.number} の、一覧に見えている CI を止めました（${pull.head.sha}）`,
      ),
    );
  }
  progress.quiet = members;

  return {
    kind: "wait",
    otherwise: unsettled(`#${pull.number} の run が出そろいません。一覧を読み直してください`),
    staysBlocked: null,
  };
}

/**
 * 今回の一覧が、出るはずの run を全部返したか。
 *
 * @remarks
 * 始める前に終わっていた記録の run は、一覧に出なくてもよい。今回取り消しを送った run は、出なければならない。
 *
 * @param snapshot - いまの状態
 * @param progress - 覚えておくこと
 * @returns 1 本以上あり、欠けが無ければ true
 */
function coversAll({ runs, listed }: Snapshot, { recordedBefore, asked }: HoldProgress): boolean {
  const required = new Set(asked.map(({ id }) => id));
  const unlisted = runs.filter(({ id }) => !listed.has(id));

  return (
    runs.length > unlisted.length &&
    unlisted.every(({ id }) => recordedBefore.has(id) && !required.has(id))
  );
}

/**
 * 再開するときの、次の一手を決める。
 *
 * @param snapshot - いまの状態
 * @param unsent - まだ再実行を送っていない run
 * @param saved - 止めたときの記録
 * @param asked - 今回、再実行を送った run の ID
 * @returns 次の一手
 */
function nextResume(
  { runs }: Snapshot,
  unsent: readonly Run[],
  saved: HoldRecord,
  asked: ReadonlySet<number>,
): Step {
  const left = stillStopped(runs, saved);
  if (left.length === 0) {
    return end(
      settled(
        asked.size === 0
          ? `#${saved.pullRequest} に再開する run はありません`
          : `#${saved.pullRequest} の CI を再開しました（${asked.size} 本）`,
      ),
    );
  }

  const occupied = occupiedWorkflows(runs, saved, asked);
  const free = currentRuns(unsent).filter(({ workflow }) => !occupied.has(workflow));
  if (free.length > 0) return { kind: "send", runs: free.slice(0, BATCH) };

  return {
    kind: "wait",
    otherwise: unsettled(`再開を確かめられていない run: ${names(left)}`),
    staysBlocked: ({ listed }) => {
      const rows = rowsFor(listed, saved.pullRequest);
      if (unsent.length === 0) return stillStopped(rows, saved).some(({ id }) => asked.has(id));
      const stillOccupied = occupiedWorkflows(rows, saved, asked);

      return unsent.every(({ workflow }) => stillOccupied.has(workflow));
    },
  };
}

/**
 * いま再実行を送ると、動いている run を取り消し得る workflow を選ぶ。
 *
 * @param runs - いまの run
 * @param saved - 止めたときの記録
 * @param asked - 今回、再実行を送った run の ID
 * @returns 動いている run か、再実行がまだ見えない run の workflow
 */
function occupiedWorkflows(
  runs: readonly Run[],
  saved: HoldRecord,
  asked: ReadonlySet<number>,
): ReadonlySet<string> {
  const busy = [
    ...runs.filter(isUnfinished),
    ...stillStopped(runs, saved).filter(({ id }) => asked.has(id)),
  ];

  return new Set(busy.map(({ workflow }) => workflow));
}

/**
 * 一覧の行から、ほかの PR だけの run を除く。
 *
 * @param listed - run の一覧
 * @param number - PR の番号
 * @returns 残った行
 */
function rowsFor(listed: Glance["listed"], number: number): readonly Run[] {
  return [...listed.values()]
    .flat()
    .filter(({ pullRequests }) => pullRequests.length !== 1 || pullRequests[0] === number);
}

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
  if (!pull.base.name.startsWith(RELEASE_LINE)) {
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
 * 始めたときから head か base が変わっていれば、その理由を返す。
 *
 * @param now - いま読んだ PR
 * @param pull - 始めたときの PR
 * @returns 理由。変わっていなければ null
 */
function movedReason(now: PullRequest, pull: PullRequest): string | null {
  return sameRef(now.head, pull.head) && sameRef(now.base, pull.base)
    ? null
    : "head か base が途中で変わりました";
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
 * PR が途中で変わったときの終わり方。
 *
 * @param reason - 変わった理由
 * @param label - 送る操作の呼び名
 * @param unsent - 送っていない run
 * @returns 終わり方。送っていない run があれば、名前を添える
 */
function interrupted(reason: string, label: string, unsent: readonly Run[]): Ending {
  return unsettled(
    unsent.length === 0 ? reason : `${reason}。${label}を送っていない run: ${names(unsent)}`,
  );
}

/**
 * 終わる一手を作る。
 *
 * @param ending - 終わり方
 * @returns 次の一手
 */
function end(ending: Ending): End {
  return { kind: "end", ending };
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
