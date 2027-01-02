// merge してよいかの決め方。規則は [README](README.md) が持つ。
import {
  currentRuns,
  isSettling,
  isUnfinished,
  REJUDGING_WORKFLOWS,
  type Run,
  type RunState,
  workflowName,
} from "../../lib/actions-runs.js";
import {
  type Check,
  CODE_SCANNING_APP,
  type Evidence,
  type Reading,
  type Scan,
} from "./answers.js";

/**
 * PR で走査をして、code scanning へ報告を送る workflow。
 *
 * @remarks
 * workflow との一致は [ci-verdict.gate.test.ts](../gates/ci-verdict.gate.test.ts) が見る。
 *
 * 呼ばれる側の workflow は自分の run を持たないので、呼ぶ側の workflow と「呼ぶ job / 呼ばれた job」で書く。
 *
 * GitHub は、秘密の値と同じ綴りを step の名前でも伏せる。伏せられる名前は使えない。
 */
export const SCANS: readonly Scan[] = [
  {
    workflow: ".github/workflows/code-scan.yaml",
    scan: { job: "code-scan", name: "Require the SARIF to exist (Bearer)" },
    report: { job: "code-scan-report", name: "Upload the SARIF to code scanning (Bearer)" },
    check: "Bearer",
  },
  {
    workflow: ".github/workflows/codeql.yaml",
    scan: { job: "codeql", name: "Perform CodeQL Analysis" },
    report: { job: "codeql", name: "Perform CodeQL Analysis" },
    check: "CodeQL",
  },
  {
    workflow: ".github/workflows/code-scan.yaml",
    scan: { job: "code-scan", name: "Require the DevSkim SARIF to exist" },
    report: { job: "code-scan-report", name: "Upload the DevSkim SARIF to code scanning" },
    check: "devskim",
  },
  {
    workflow: ".github/workflows/code-scan.yaml",
    scan: { job: "code-scan", name: "Run the SAST gate" },
    report: { job: "code-scan-report", name: "Upload the opengrep SARIF to code scanning" },
    check: "Opengrep",
  },
  {
    workflow: ".github/workflows/ci.yaml",
    scan: { job: "sonarcloud / sonarcloud", name: "Run the SonarCloud scan" },
    report: {
      job: "sonarcloud / sonarcloud-report",
      name: "Upload the SonarCloud SARIF to code scanning",
    },
    check: "SonarQube Cloud",
  },
];

/** 通らない状態と、その呼び名。 */
const BLOCKING: ReadonlyMap<RunState, string> = new Map([
  ["failed", "失敗"],
  ["cancelled", "取り消し"],
  ["running", "未完了"],
  ["waiting", "未完了"],
]);

/** 答え。 */
export type Verdict = {
  /** 確かめた head。 */
  readonly head: string;
  /** merge できない理由。無ければ、してよい。 */
  readonly reasons: readonly string[];
  /** 全体が飛ばされた検査の名前。 */
  readonly skipped: readonly string[];
};

/**
 * PR の番号を読む。
 *
 * @param value - 渡された値
 * @returns 番号
 * @throws 番号 1 つでないとき
 */
export function pullRequestNumber(value: string): number {
  if (!/^[1-9]\d*$/.test(value)) throw new Error("PR に、番号を 1 つ渡してください");

  return Number(value);
}

/**
 * PR を merge してよいかを決める。
 *
 * @param evidence - 判定に使うものの全部
 * @param now - いまの時刻（ミリ秒）
 * @returns 答え
 */
export function verdictOf(
  { reading, later, unreported, judged, unconfirmed }: Evidence,
  now: number,
): Verdict {
  const { pull, runs, checks, statuses, unresolved } = reading;

  return {
    head: pull.head.sha,
    reasons: [
      ...pullReasons(reading),
      ...runReasons(reading, now),
      ...checks.flatMap(checkReasons),
      ...statuses
        .filter(({ state }) => state !== "success")
        .map(({ context, state }) => `commit status が通っていません: ${context}（${state}）`),
      ...unreported.map(
        (name) => `走査をしたのに、結果の検査が無いか、報告を送っていません: ${name}`,
      ),
      ...(judged
        ? []
        : [
            "CI が、いまの base に対して調べた結果ではありません。base を取り込むか commit を足して、CI を走らせ直してください",
          ]),
      ...unconfirmed.map((id) => `検査が走っておらず、走らなくてよいと確かめられません: ${id}`),
      ...(unresolved === 0 ? [] : [`未解決の会話があります: ${unresolved} 件`]),
      ...(JSON.stringify(reading) === JSON.stringify(later)
        ? []
        : ["読んでいる間に、PR か run か検査か会話が変わりました。もう一度走らせてください"]),
    ],
    skipped: [
      ...runs.filter(({ state }) => state === "skipped").map(workflowName),
      ...checks.filter(({ state }) => state === "skipped").map(({ name }) => name),
    ],
  };
}

/**
 * PR の状態から、merge できない理由を集める。
 *
 * @param reading - 読んだ結果
 * @returns 理由
 */
function pullReasons({ pull, mergeCommit, behind }: Reading): readonly string[] {
  return [
    ...(pull.open ? [] : [`#${pull.number} は閉じています`]),
    ...(pull.mergeability === "conflicting" ? ["base と衝突しています"] : []),
    ...(pull.mergeability === "undecided" || (pull.mergeability === "clean" && mergeCommit === null)
      ? ["base へ merge した結果を、GitHub がまだ計算しています"]
      : []),
    ...(behind === 0 ? [] : [`base より ${behind} コミット遅れています`]),
  ];
}

/**
 * GitHub Actions の run から、merge できない理由を集める。
 *
 * @param reading - 読んだ結果
 * @param now - いまの時刻（ミリ秒）
 * @returns 理由
 */
function runReasons({ runs, unowned, stale }: Reading, now: number): readonly string[] {
  if (runs.length === 0 && unowned.length === 0) return ["run がまだありません"];

  return [
    ...unowned.map((run) => `どの PR の run か決められません: ${labelOf(run)}`),
    ...(isSettling([...runs, ...unowned], now)
      ? ["いちばん新しい run が作られてから 2 分たっていないので、run が出そろっていません"]
      : []),
    ...stale.map((run) => `一覧では終わった run に、終わっていない検査があります: ${labelOf(run)}`),
    ...decisive(runs).flatMap((run) => {
      const problem = BLOCKING.get(run.state);
      if (problem === undefined) return [];
      const remedy = isUnfinished(run) ? "" : "。消すには、再実行するか、新しい commit を積みます";

      return [`${problem}: ${labelOf(run)}${remedy}`];
    }),
  ];
}

/**
 * 結論を数える run を選ぶ。
 *
 * @param runs - この PR の run
 * @returns 選んだ run
 */
function decisive(runs: readonly Run[]): readonly Run[] {
  const rejudged = runs.filter(({ workflow }) => REJUDGING_WORKFLOWS.has(workflow));
  const others = runs.filter(({ workflow }) => !REJUDGING_WORKFLOWS.has(workflow));

  return [...others, ...currentRuns(rejudged)];
}

/**
 * GitHub Actions の外の検査 1 つから、merge できない理由を集める。
 *
 * @param check - 検査
 * @returns 理由
 */
function checkReasons({ app, name, state, conclusion, annotations }: Check): readonly string[] {
  const isScan = app === CODE_SCANNING_APP;
  if (isScan && annotations > 0) return [`新しい指摘があります: ${name}（${annotations} 件）`];
  if (isScan && state === "passed" && conclusion !== "success") {
    return [`走査の結果を処理できていません: ${name}（${conclusion}）`];
  }
  const problem = BLOCKING.get(state);

  return problem === undefined ? [] : [`${problem}: ${name}（${app}）`];
}

/**
 * 人に見せる run の名前。
 *
 * @param run - run
 * @returns workflow の名前と run の ID
 */
function labelOf(run: Run): string {
  return `${workflowName(run)}（run ${run.id}）`;
}
