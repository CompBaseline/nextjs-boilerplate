import { z } from "zod";
import { isSettling, type Run, readRuns } from "../../lib/actions-runs.js";

const Head = z.strictObject({
  pr: z.number().int().positive(),
  sha: z.string().regex(/^[a-f0-9]{40}$/),
  verifiedRunIds: z.array(z.number().int().positive()).optional(),
});
const RosterEntry = z.strictObject({
  workflow: z.string().startsWith(".github/workflows/"),
  job: z.string().min(1),
  retained: z.boolean(),
});
const Period = z.strictObject({
  heads: z.array(Head).min(1),
  templateJobs: z.array(RosterEntry).optional(),
});
const Input = z.strictObject({
  repository: z.string().regex(/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/),
  before: Period,
  after: Period,
});
const Job = z.object({
  name: z.string().min(1),
  status: z.string(),
  conclusion: z.string().nullable(),
  runner_group_name: z.string().nullable(),
  runner_name: z.string().nullable(),
  labels: z.array(z.string()),
  started_at: z.iso.datetime().nullable(),
  completed_at: z.iso.datetime().nullable(),
});

type Period = z.infer<typeof Period>;
type Head = z.infer<typeof Head>;

type JobUsage = {
  readonly workflow: string;
  readonly name: string;
  readonly started: number;
  readonly completed: number;
  readonly created: number;
};

type HeadUsage =
  | { readonly head: Head; readonly excluded: string }
  | { readonly head: Head; readonly runIds: readonly number[]; readonly jobs: readonly JobUsage[] };

type JobSummary = {
  readonly jobs: number;
  readonly runnerSeconds: number;
  readonly roundedJobMinutes: number;
  readonly elapsedSeconds: number | null;
};

type Source = {
  readonly runs: (sha: string) => Promise<readonly unknown[]>;
  readonly jobs: (id: number) => Promise<readonly unknown[]>;
};

/**
 * 比較対象の PR head とテンプレートでの分類を読む。
 * @param value - 入力ファイルから読んだ値
 * @returns 検証済みの前後期間と対象リポジトリ
 * @throws 形式が違うか、コミットまたは job の分類が重複しているとき
 */
export function readInput(value: unknown): z.infer<typeof Input> {
  const input = Input.parse(value);
  const shas = [...input.before.heads, ...input.after.heads].map(({ sha }) => sha);
  if (new Set(shas).size !== shas.length) throw new Error("同じコミットが複数回指定されています");
  for (const period of [input.before, input.after]) {
    const keys = period.templateJobs?.map(({ workflow, job }) => jobKey(workflow, job)) ?? [];
    if (new Set(keys).size !== keys.length)
      throw new Error("テンプレートの job 分類が重複しています");
  }
  return input;
}

/**
 * 比較対象になった PR head の runner 使用量を前後の期間ごとに集計する。
 * @param input - 検証済みの比較対象
 * @param source - GitHub の実行と job を読む操作
 * @param now - 実行が登録されたばかりかを判定する時刻。省略時は現在時刻
 * @returns 実測、テンプレート推計、除外と未分類の内訳
 * @throws GitHub の一覧や job の時刻を読めないとき
 */
export async function compareUsage(input: z.infer<typeof Input>, source: Source, now = Date.now()) {
  return {
    repository: input.repository,
    before: await measure(input.before, source, now),
    after: await measure(input.after, source, now),
  };
}

/**
 * ワークフローをまたぐ同名 job を区別できるキーを作る。
 * @param workflow - ワークフローのパス
 * @param name - GitHub に出る job 名
 * @returns 分類に使うキー
 */
function jobKey(workflow: string, name: string): string {
  return JSON.stringify([workflow, name]);
}

/**
 * 一期間の計測と、分類が揃ったテンプレートの推計を作る。
 * @param period - 期間に属する head と job の分類
 * @param source - GitHub の情報を読む操作
 * @param now - 一覧の登録状況を判定する時刻
 * @returns 期間の集計と head ごとの根拠
 * @throws 計測に必要な GitHub の答えを解釈できないとき
 */
async function measure(period: Period, source: Source, now: number) {
  const rows: HeadUsage[] = [];
  for (const head of period.heads) rows.push(await readHead(head, source, now));

  const measured = rows.filter((row) => "jobs" in row);
  const roster = new Map(
    period.templateJobs?.map(({ workflow, job, retained }) => [jobKey(workflow, job), retained]),
  );
  const unclassified = new Map<string, { workflow: string; job: string; count: number }>();
  const perHead = measured.map(({ head, runIds, jobs }) => {
    const retained = jobs.filter(({ workflow, name }) => {
      const key = jobKey(workflow, name);
      const member = roster.get(key);
      if (member !== undefined) return member;
      const previous = unclassified.get(key);
      unclassified.set(key, { workflow, job: name, count: (previous?.count ?? 0) + 1 });
      return false;
    });
    return {
      head,
      runIds,
      upstream: summarizeHead(jobs),
      templateProjection: summarizeHead(retained),
    };
  });
  const templateComplete = period.templateJobs !== undefined && unclassified.size === 0;
  return {
    measuredHeads: measured.length,
    excluded: rows.filter((row) => "excluded" in row),
    upstream: summarizePeriod(perHead.map(({ upstream }) => upstream)),
    templateProjection: templateComplete
      ? summarizePeriod(perHead.map((row) => row.templateProjection))
      : null,
    unclassifiedTemplateJobs: [...unclassified.values()],
    heads: perHead.map((row) => ({
      ...row,
      templateProjection: templateComplete ? row.templateProjection : null,
    })),
  };
}

/**
 * PR head を比較対象にできるかを確かめ、runner を使った job を読む。
 * @param head - 比較対象の PR と head SHA
 * @param source - GitHub の情報を読む操作
 * @param now - 一覧の登録状況を判定する時刻
 * @returns 採用した job または比較対象から外した理由
 * @throws GitHub の一覧や job の時刻を読めないとき
 */
async function readHead(head: Head, source: Source, now: number): Promise<HeadUsage> {
  const runs = readRuns(await source.runs(head.sha), head.sha);
  const unlinked = runs.filter(({ pullRequests }) => pullRequests.length === 0);
  const verified = new Set(head.verifiedRunIds);
  if (verified.size !== unlinked.length || unlinked.some(({ id }) => !verified.has(id))) {
    return { head, excluded: "PR を特定できない実行があります" };
  }
  const own = runs.filter(
    ({ pullRequests }) => pullRequests.length === 0 || pullRequests.includes(head.pr),
  );
  if (own.length === 0) return { head, excluded: "PR の実行がありません" };
  if (own.some(({ pullRequests }) => pullRequests.length > 1)) {
    return { head, excluded: "複数の PR に紐づく実行があります" };
  }
  if (isSettling(own, now)) return { head, excluded: "実行一覧の登録直後です" };
  if (own.some(({ state }) => state !== "passed" && state !== "failed" && state !== "skipped")) {
    return { head, excluded: "未完了または取り消された実行があります" };
  }
  if (own.some(({ attempt }) => attempt !== 1)) {
    return { head, excluded: "再実行を含むため初回試行の比較対象外です" };
  }
  const jobs: JobUsage[] = [];
  for (const run of own) {
    const listed = await source.jobs(run.id);
    if (listed.length === 0 && run.state !== "skipped") {
      return { head, excluded: "完了した実行の job が取得できません" };
    }
    for (const row of listed) {
      const job = Job.parse(row);
      if (job.status !== "completed" || job.conclusion === null) {
        return { head, excluded: "実行一覧と job の完了状態が一致しません" };
      }
      if (job.conclusion === "skipped" || job.labels.includes("self-hosted")) continue;
      if (job.runner_name === null) {
        if (job.conclusion === "cancelled") continue;
        return { head, excluded: "job に runner の割り当て記録がありません" };
      }
      if (job.runner_group_name !== "GitHub Actions") {
        return { head, excluded: "種別を特定できない runner の job があります" };
      }
      jobs.push(jobUsage(job, run));
    }
  }
  if (JSON.stringify(runs) !== JSON.stringify(readRuns(await source.runs(head.sha), head.sha))) {
    return { head, excluded: "計測中に実行一覧が変わりました" };
  }
  return { head, jobs, runIds: own.map(({ id }) => id) };
}

/**
 * runner が割り当てられた job の計測時刻を読む。
 * @param job - GitHub が返した job
 * @param run - job を実行したワークフローの実行
 * @returns 実行開始、終了、ワークフロー作成の時刻
 * @throws 時刻が欠けているか、実行順に並ばないとき
 */
function jobUsage(job: z.infer<typeof Job>, run: Run): JobUsage {
  if (job.started_at === null || job.completed_at === null) {
    throw new Error("runner が割り当てられた job に開始または終了時刻がありません");
  }
  const started = Date.parse(job.started_at);
  const completed = Date.parse(job.completed_at);
  const created = Date.parse(run.createdAt);
  if (started < created || completed < started) throw new Error("job の時刻の順序が不正です");
  return { workflow: run.workflow, name: job.name, started, completed, created };
}

/**
 * 一つの PR head の runner 使用量を集計する。
 * @param jobs - 対象範囲の runner 割り当て済み job
 * @returns job 数、runner 秒、job ごとの切り上げ分、完了までの時間
 */
function summarizeHead(jobs: readonly JobUsage[]): JobSummary {
  let runnerSeconds = 0;
  let roundedJobMinutes = 0;
  for (const { started, completed } of jobs) {
    const seconds = (completed - started) / 1000;
    runnerSeconds += seconds;
    roundedJobMinutes += Math.max(1, Math.ceil(seconds / 60));
  }
  return {
    jobs: jobs.length,
    runnerSeconds,
    roundedJobMinutes,
    elapsedSeconds:
      jobs.length === 0
        ? null
        : (Math.max(...jobs.map(({ completed }) => completed)) -
            Math.min(...jobs.map(({ created }) => created))) /
          1000,
  };
}

/**
 * 期間内で計測できた PR head の分布をまとめる。
 * @param heads - 比較対象として採用した PR head の計測結果
 * @returns 合計と中央値、完了時間の P95。計測対象が無ければ null
 */
function summarizePeriod(heads: readonly JobSummary[]) {
  if (heads.length === 0) return null;
  const summarize = (key: "jobs" | "runnerSeconds" | "roundedJobMinutes") => {
    const values = heads.map((head) => head[key]).sort((a, b) => a - b);
    return { total: values.reduce((sum, value) => sum + value, 0), median: median(values) };
  };
  const elapsed = heads.flatMap(({ elapsedSeconds }) => elapsedSeconds ?? []).sort((a, b) => a - b);
  return {
    heads: heads.length,
    jobs: summarize("jobs"),
    runnerSeconds: summarize("runnerSeconds"),
    roundedJobMinutes: summarize("roundedJobMinutes"),
    elapsedSeconds:
      elapsed.length === 0
        ? null
        : {
            median: median(elapsed),
            p95: elapsed[Math.ceil(elapsed.length * 0.95) - 1],
          },
  };
}

/**
 * 小さい順に並んだ、空でない標本の中央値を取る。
 * @param sorted - 昇順の測定値
 * @returns 偶数件では中央の二件の平均
 */
function median(sorted: readonly number[]): number {
  const start = Math.floor((sorted.length - 1) / 2);
  const end = Math.floor(sorted.length / 2) + 1;
  return sorted.slice(start, end).reduce((sum, value) => sum + value, 0) / (end - start);
}
