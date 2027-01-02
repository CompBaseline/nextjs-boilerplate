// 直前の commit の結果を引き継いでよいかの決まり。
import { CI_WORKFLOW, REJUDGING_WORKFLOWS, type RunState, runsOf } from "../../lib/actions-runs.ts";
import { ranThrough } from "../../lib/finished-jobs.ts";
import { isJudgedAgainst, judgedMerge } from "../../lib/judged-base.ts";
import { INHERITED, REPEATED_JOBS } from "./checks.ts";
import type { Commit, RunJobs, Source } from "./github.ts";

const IMAGES = "baseline/images";
const SUBMODULE = "submodule";

/** 引き継ぐかを決める PR の head。 */
export type Subject = {
  readonly head: string;
  /** base のブランチ。 */
  readonly base: string;
  readonly baseSha: string;
  /** PR の番号。 */
  readonly pull: number;
};

/** 引き継いでよい検査と、その理由。 */
type Inheritance = {
  /** 検査の id。1 つも引き継げなければ空。 */
  readonly ids: readonly string[];
  readonly reason: string;
};

/**
 * 直前の commit の結果を引き継いでよい検査を選ぶ。
 *
 * @param source - GitHub の操作
 * @param subject - PR の head
 * @returns 引き継いでよい検査。確かめられない条件が 1 つでもあれば、空と、その理由
 * @throws GitHub の答えを読めないとき
 */
export async function confirmInheritance(source: Source, subject: Subject): Promise<Inheritance> {
  const parent = parentOf(await source.commit(subject.head));
  if (parent === undefined) {
    return nothing("親が 1 つで、差分が基準画像の指し先だけの commit ではありません");
  }
  const kinds = await Promise.all(
    [parent, subject.head].map((commit) => source.kind(IMAGES, commit)),
  );
  if (kinds.some((kind) => kind !== SUBMODULE)) {
    return nothing("基準画像の置き場が、サブモジュールの指し先ではありません");
  }
  if ((await source.tip(subject.base)) !== subject.baseSha) {
    return nothing("PR の base の先頭が移動しました");
  }
  if ((await source.behind(subject.baseSha, parent)) !== 0) {
    return nothing("直前の commit が、いまの base の先頭を含んでいません");
  }

  const runs = await source.runs(parent);
  const { own, doubtful } = runsOf(runs, subject.pull);
  if (doubtful) return nothing("直前の commit に、どの PR のものか決められない run があります");
  const [ci, ...others] = own.filter(({ workflow }) => workflow === CI_WORKFLOW);
  if (ci === undefined || others.length > 0) {
    return nothing("直前の commit の CI を、1 つに決められません");
  }
  if (ci.state !== "passed" && ci.state !== "failed") {
    return nothing("直前の commit の CI が完了していません");
  }
  const isRed = own.some(
    ({ state, workflow }) =>
      workflow !== CI_WORKFLOW && !REJUDGING_WORKFLOWS.has(workflow) && !isClean(state),
  );
  if (isRed) return nothing("直前の commit に、通っていない run があります");

  const jobs = await source.jobs(ci.id, ci.attempt);
  const problem = problemIn(jobs, subject.baseSha);
  if (problem !== undefined) return nothing(problem);
  const merge = judgedMerge(jobs.finished);
  if (merge === undefined) return nothing("直前の CI が検査した合成コミットを確認できません");
  const { parents } = await source.commit(merge);
  if (parents.length !== 2 || parents[0] !== subject.baseSha || parents[1] !== parent) {
    return nothing("直前の CI が検査した合成コミットの親が一致しません");
  }
  await source.verifyExternal(merge);
  if (JSON.stringify(await source.runs(parent)) !== JSON.stringify(runs)) {
    return nothing("読んでいる間に、直前の commit の run が変わりました");
  }
  if ((await source.tip(subject.base)) !== subject.baseSha) {
    return nothing("PR の base の先頭が移動しました");
  }
  if (!INHERITED.every((check) => ranThrough(jobs.finished, check))) {
    return nothing("直前の commit の対象の検査すべてが、実際に走って通ったと確かめられません");
  }

  return {
    ids: INHERITED.map(({ id }) => id),
    reason: `直前の commit ${parent} で、実際に走って通っています`,
  };
}

/**
 * 基準画像の指し先だけを変えた commit の親を返す。
 *
 * @param commit - 見る commit
 * @returns 親。親が 1 つでないとき、ほかの差分があるときは undefined
 */
function parentOf({ files, parents }: Commit): string | undefined {
  const [parent, ...merged] = parents;
  const [file, ...rest] = files;
  const isRetake = file?.path === IMAGES && file.status === "modified" && rest.length === 0;

  return isRetake && merged.length === 0 ? parent : undefined;
}

/**
 * 直前の commit の CI の job に、引き継げない理由を探す。
 *
 * @param jobs - CI の job
 * @param base - PR の base の SHA
 * @returns 理由。無ければ undefined
 */
function problemIn({ finished, states }: RunJobs, base: string): string | undefined {
  if (!isJudgedAgainst(finished, base)) {
    return "直前の commit の CI が、いまの base と合わせた木を調べたと確かめられません";
  }
  const isRed = states.some(({ name, state }) => {
    const caller = name.replace(/ \/ .*/s, "");

    return !REPEATED_JOBS.has(caller) && !isClean(state);
  });

  return isRed ? "直前の commit の CI に、通っていない job があります" : undefined;
}

/**
 * 赤でも未完了でもない状態か。
 *
 * @param state - run か job の状態
 * @returns 通ったか、飛ばされていれば true
 */
function isClean(state: RunState): boolean {
  return state === "passed" || state === "skipped";
}

/**
 * 何も引き継がない答えを作る。
 *
 * @param reason - 引き継げない理由
 * @returns 答え
 */
function nothing(reason: string): Inheritance {
  return { ids: [], reason };
}
