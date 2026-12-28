import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { CHECKS, isJobId } from "./static-checks/outcomes";

type Step = {
  readonly id?: string;
  readonly name?: string;
  readonly if?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly run?: string;
};

const workflow = parse(readFileSync(".github/workflows/baseline-retake.yaml", "utf8")) as {
  readonly env: Readonly<Record<string, string>>;
  readonly jobs: Readonly<
    Record<
      "retake" | "report",
      {
        readonly if: string;
        readonly outputs?: Readonly<Record<string, string>>;
        readonly steps: readonly Step[];
      }
    >
  >;
};

/** 比較の 1 回の実行。 */
type Run = {
  readonly id: number;
  readonly attempt?: number;
  /** 比較のジョブの結果。`null` は、ジョブが作られる前に終わったこと。 */
  readonly job: "success" | "failure" | "cancelled" | null;
  /** 終わった時刻。無ければ、まだ動いている。 */
  readonly endedAt?: string;
  /** 実行の結果。無ければ、ジョブの結果と同じ。 */
  readonly conclusion?: string;
  /** ジョブが 1 つも作られなかったか。 */
  readonly empty?: boolean;
  /** ジョブの終わった時刻が読めないか。 */
  readonly untimed?: boolean;
};

/** 2 つの比較を中で走らせる、CI の 1 回の実行。 */
type CiRun = {
  readonly id: number;
  readonly attempt?: number;
  /** 終わった時刻。無ければ、まだ動いている。 */
  readonly endedAt?: string;
  readonly conclusion?: string;
  /** 比較を走らせるかの答え。無ければ、比較を含まない形の CI。 */
  readonly plan?: string;
  /** job の名前ごとの結論。 */
  readonly jobs?: Readonly<Record<string, string>>;
};

/** 代わりのコマンドが返すもの。書かなかったものは、空か `false` を返す。 */
type Answers = {
  /** この commit の比較の実行。無ければ、実行が無い。 */
  readonly vrt?: Run | undefined;
  readonly e2e?: Run | undefined;
  readonly ci?: CiRun;
  /** 同じ commit を head に持つ、別の PR の新しい実行。 */
  readonly foreign?: { readonly head_branch: string; readonly full_name: string };
  /** step が動く前に置いておくファイル。 */
  readonly files?: Readonly<Record<string, string>>;
  /** step が順に見る種類。無ければ、workflow に書かれたとおり。 */
  readonly kinds?: string;
  /** 残っている報告の成果物。 */
  readonly reports?: readonly { readonly id: number; readonly createdAt: string }[];
  /** 比較の報告から読める対象。`null` は報告を読めないこと。 */
  readonly failed?: string | null;
  readonly missing?: string;
  readonly orphans?: string;
  /** 一覧で `ci` の後ろに並ぶ、前の CI の実行。 */
  readonly olderCi?: CiRun;
  /** `gh` が先に返す失敗の文。1 回の呼び出しで 1 つずつ使う。 */
  readonly outages?: readonly string[];
  /** 起こした commit の、親の数と件名。 */
  readonly commit?: { readonly parents: number; readonly message: string };
  /** 開いている PR の一覧。 */
  readonly pulls?: string;
  /** この commit の検査。 */
  readonly checks?: readonly Check[];
  /** 最初の `sleep` の後に見える、この commit の検査。渡さなければ `sleep` は失敗する。 */
  readonly laterChecks?: readonly Check[];
  /** 検査の id ごとの、job の step の結論。無い id は読めない。 */
  readonly steps?: Readonly<Record<number, Readonly<Record<string, string | null>>>>;
};

/** commit に付いた検査の 1 回の試行。 */
type Check = {
  readonly name: string;
  readonly id: number;
  readonly status: string;
  readonly conclusion: string | null;
  /** 検査を始めた PR の branch と repository。無ければ、撮り直す PR のもの。 */
  readonly from?: { readonly branch: string; readonly repository: string };
  /** 検査を始めた実行の番号。無ければ 5。 */
  readonly run?: number;
  /** 実行と検査を結ぶ番号。無ければ、検査の番号から決める。 */
  readonly suite?: number;
  readonly started_at?: string;
};

const directories: string[] = [];

const START = "2026-01-02T00:00:00Z";
const EARLY = "2026-01-02T00:20:00Z";
const LATE = "2026-01-02T00:30:00Z";

/** 引数で応えを選ぶ、代わりの `gh` / `pnpm` / `make` / `unzip` / `sleep`。 */
const STUB = `#!/usr/bin/env bash
name="$(basename "$0")"
echo "$name $*" >> "$STUB_DIR/calls"
if [ "$name" = gh ] && [ -s "$STUB_DIR/outages" ]; then
  echo partial
  head -n 1 "$STUB_DIR/outages" >&2
  sed 1d "$STUB_DIR/outages" > "$STUB_DIR/rest" && mv "$STUB_DIR/rest" "$STUB_DIR/outages"
  exit 1
fi
answer() {
  local filter=.
  while [ $# -gt 0 ]; do
    [ "$1" != '--jq' ] || filter="$2"
    shift
  done
  jq -r "$filter" "$STUB_DIR/$file"
}
case "$name $*" in
  *"/pulls "*) file=pulls.json; answer "$@" ;;
  *"/commits/"*" --jq "*) file=commit.json; answer "$@" ;;
  *"workflows/vrt.yaml/runs"*) file=vrt-runs.json; answer "$@" ;;
  *"workflows/e2e.yaml/runs"*) file=e2e-runs.json; answer "$@" ;;
  *"workflows/ci.yaml/runs"*) file=ci-runs.json; answer "$@" ;;
  *"/artifacts?name=heavy-plan"*) file=plans.json; answer "$@" ;;
  "sleep "*) /bin/sleep "\${PASSES:-0}"; mv "$STUB_DIR/later-checks.json" "$STUB_DIR/checks.json" ;;
  "unzip -p "*) printf '%s' "$PLAN" ;;
  *"/runs/5/jobs?filter=latest"*) run="\${2#*/runs/}"; file="jobs-\${run%%/*}.json"; answer "$@" ;;
  *"/attempts/"*) run="\${2#*/runs/}"; file="jobs-\${run%%/*}.json"; answer "$@" ;;
  *"--paginate --slurp"*"/check-runs?"*) file=checks.json; answer "$@" ;;
  *"--paginate --slurp"*"/actions/runs?"*) file=checks.json; answer "$@" ;;
  *"/actions/runs?"*) file=checks.json; answer --jq '.[0]' ;;
  *"/check-runs?"*) file=checks.json; answer --jq '.[0]' ;;
  *"/actions/jobs/"*) file="steps-\${2##*/}.json"; answer "$@" ;;
  *"/artifacts?"*) file=artifacts.json; answer "$@" ;;
  *" names "* | *" ids "*) [ "$FAILED" != '!' ] || exit 1; echo "$FAILED" ;;
  *" missing "*) printf '%s\\n' "$MISSING" ;;
  *" orphans "*) printf '%s\\n' "$ORPHANS" ;;
  "make vrt-update"*) echo captured > tmp/vrt/report.json ;;
  "make e2e-update"*) echo captured > tmp/e2e/report.json ;;
esac
`;

/**
 * 1 つの step を、代わりのコマンドで動かす。
 *
 * @param id - step の id
 * @param answers - 代わりのコマンドが返すもの
 * @param env - step に渡す環境変数
 * @param owner - step を持つ job
 * @returns 終了コード、書き出した出力、画面への出力、呼ばれたコマンド、終わった後のファイルの読み取り
 */
function runStep(
  id: string,
  answers: Answers = {},
  env: Readonly<Record<string, string>> = {},
  owner: keyof typeof workflow.jobs = "retake",
) {
  const source = workflow.jobs[owner].steps.find((step) => step.id === id)?.run;
  const script =
    answers.kinds === undefined
      ? source
      : source?.replace("for kind in stories screens;", `for kind in ${answers.kinds};`);

  if (script === undefined) {
    throw new Error(`step ${id} がありません`);
  }

  const directory = mkdtempSync(join(tmpdir(), "baseline-retake-"));
  directories.push(directory);
  mkdirSync(join(directory, "bin"));
  for (const name of ["vrt", "e2e"]) {
    mkdirSync(join(directory, "work", "tmp", name), { recursive: true });
  }
  for (const [path, content] of Object.entries(answers.files ?? {})) {
    mkdirSync(dirname(join(directory, "work", path)), { recursive: true });
    writeFileSync(join(directory, "work", path), content);
  }

  for (const name of ["gh", "pnpm", "make", "unzip", "sleep"]) {
    writeFileSync(join(directory, "bin", name), STUB);
    chmodSync(join(directory, "bin", name), 0o755);
  }

  writeFileSync(join(directory, "calls"), "");
  writeFileSync(
    join(directory, "outages"),
    (answers.outages ?? []).map((line) => `${line}\n`).join(""),
  );
  writeFileSync(join(directory, "output"), "");
  writeFileSync(
    join(directory, "artifacts.json"),
    JSON.stringify({
      artifacts: (answers.reports ?? []).map(({ id: report, createdAt }) => ({
        id: report,
        expired: false,
        created_at: createdAt,
      })),
    }),
  );

  writeFileSync(join(directory, "pulls.json"), answers.pulls ?? "[]");
  writeFileSync(
    join(directory, "commit.json"),
    JSON.stringify({
      parents: Array.from({ length: answers.commit?.parents ?? 1 }, () => ({})),
      commit: { message: answers.commit?.message ?? "" },
    }),
  );

  const { ci } = answers;
  const ciRuns = [ci, answers.olderCi].flatMap((run) =>
    run === undefined
      ? []
      : [
          {
            id: run.id,
            run_attempt: run.attempt ?? 1,
            status: run.endedAt === undefined ? "in_progress" : "completed",
            conclusion: run.endedAt === undefined ? null : (run.conclusion ?? "failure"),
            updated_at: run.endedAt ?? START,
            head_branch: "feature/head",
            head_repository: { full_name: "owner/name" },
          },
        ],
  );
  writeFileSync(join(directory, "ci-runs.json"), JSON.stringify({ workflow_runs: ciRuns }));
  const plans =
    ci?.plan === undefined
      ? []
      : [
          { id: 49, created_at: "2026-01-01T00:00:00Z" },
          { id: 50, created_at: START },
          { id: 48, created_at: "2026-01-01T00:00:01Z" },
        ];
  writeFileSync(
    join(directory, "plans.json"),
    JSON.stringify({ total_count: plans.length, artifacts: plans }),
  );
  if (ci !== undefined) {
    const jobs = Object.entries(ci.jobs ?? {}).map(([name, conclusion]) => ({
      name,
      conclusion,
      started_at: START,
      completed_at: EARLY,
    }));
    writeFileSync(join(directory, `jobs-${ci.id}.json`), JSON.stringify({ jobs }));
  }

  for (const [file, checks] of [
    ["checks.json", answers.checks ?? []],
    ["later-checks.json", answers.laterChecks],
  ] as const) {
    if (checks === undefined) continue;
    const suites = checks.map(({ from, run, suite, ...check }) => ({
      check_runs: [{ ...check, check_suite: { id: suite ?? check.id + 100 } }],
      workflow_runs: [
        {
          id: run ?? 5,
          check_suite_id: suite ?? check.id + 100,
          head_branch: from?.branch ?? "feature/head",
          head_repository: { full_name: from?.repository ?? "owner/name" },
        },
      ],
    }));
    writeFileSync(join(directory, file), JSON.stringify(suites));
  }
  for (const [job, conclusions] of Object.entries(answers.steps ?? {})) {
    const steps = Object.entries(conclusions).map(([name, conclusion]) => ({ name, conclusion }));
    writeFileSync(join(directory, `steps-${job}.json`), JSON.stringify({ steps }));
  }

  for (const name of ["vrt", "e2e"] as const) {
    const run = answers[name];
    const foreign =
      answers.foreign === undefined
        ? []
        : [
            {
              id: 99,
              run_attempt: 1,
              status: "completed",
              conclusion: "cancelled",
              updated_at: "2026-01-02T01:00:00Z",
              head_branch: answers.foreign.head_branch,
              head_repository: { full_name: answers.foreign.full_name },
            },
          ];
    const own =
      run === undefined
        ? []
        : [
            {
              id: run.id,
              run_attempt: run.attempt ?? 1,
              status: run.endedAt === undefined ? "in_progress" : "completed",
              conclusion: run.endedAt === undefined ? null : (run.conclusion ?? run.job),
              updated_at: run.endedAt ?? START,
              head_branch: "feature/head",
              head_repository: { full_name: "owner/name" },
            },
          ];
    writeFileSync(
      join(directory, `${name}-runs.json`),
      JSON.stringify({ workflow_runs: [...foreign, ...own] }),
    );

    if (run !== undefined) {
      const jobs = [
        { name: `${name}-comment`, conclusion: "success", started_at: START },
        ...(run.job === null ? [] : [{ name, conclusion: run.job, started_at: START }]),
      ].map((job) => ({
        ...job,
        completed_at: run.untimed === true ? null : (run.endedAt ?? null),
      }));
      writeFileSync(
        join(directory, `jobs-${run.id}.json`),
        JSON.stringify({ jobs: run.empty === true ? [] : jobs }),
      );
    }
  }

  const { status, stdout, stderr } = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", script],
    {
      cwd: join(directory, "work"),
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${join(directory, "bin")}:${process.env["PATH"] ?? ""}`,
        STUB_DIR: directory,
        GH_READ: workflow.env["GH_READ"] ?? "",
        RUNNER_TEMP: directory,
        TRIGGER: "VisualRegressionTest",
        PLAN: answers.ci?.plan ?? "",
        GITHUB_OUTPUT: join(directory, "output"),
        GITHUB_REPOSITORY: "owner/name",
        HEAD_SHA: "head",
        HEAD_REF: "feature/head",
        MODE: "reported",
        FAILED: answers.failed === null ? "!" : (answers.failed ?? ""),
        MISSING: answers.missing ?? "",
        ORPHANS: answers.orphans ?? "",
        ...env,
      },
    },
  );

  return {
    status,
    stdout,
    stderr,
    outputs: Object.fromEntries(
      readFileSync(join(directory, "output"), "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    ),
    output: readFileSync(join(directory, "output"), "utf8"),
    calls: readFileSync(join(directory, "calls"), "utf8"),
    /** 残っていれば中身、無ければ `null`。 */
    fileAt: (path: string): string | null =>
      existsSync(join(directory, "work", path))
        ? readFileSync(join(directory, "work", path), "utf8")
        : null,
  };
}

/**
 * 終わった比較の 1 つが起こした実行で、撮り直すかどうかを決める。
 *
 * @param trigger - 起こした比較
 * @param answers - その時点で見える 2 つの比較
 * @returns step の結果
 */
function decideTurn(trigger: Run, answers: Answers) {
  return runStep("turn", answers, {
    RUN_ID: String(trigger.id),
    RUN_ATTEMPT: String(trigger.attempt ?? 1),
  });
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("撮り直す実行を決める step", () => {
  const RESULTS = ["success", "failure", "cancelled", "absent"] as const;
  const ORDERS = [
    { order: "VRT が先", vrtAt: EARLY, e2eAt: LATE },
    { order: "E2E が先", vrtAt: LATE, e2eAt: EARLY },
    { order: "同時", vrtAt: EARLY, e2eAt: EARLY },
  ];
  const cases = RESULTS.flatMap((vrt) =>
    RESULTS.flatMap((e2e) =>
      ORDERS.map((order) => ({
        ...order,
        vrt,
        e2e,
        times: vrt === "failure" || e2e === "failure" ? 1 : 0,
      })),
    ),
  );

  it.each(cases)(
    "VRT が $vrt、E2E が $e2e、$order なら、撮り直しは $times 回",
    ({ vrt, e2e, vrtAt, e2eAt, times }) => {
      const runs = {
        vrt: vrt === "absent" ? undefined : { id: 1, job: vrt, endedAt: vrtAt },
        e2e: e2e === "absent" ? undefined : { id: 2, job: e2e, endedAt: e2eAt },
      };
      const finished = [runs.vrt, runs.e2e].filter((run) => run !== undefined);
      /** 終わった時刻までに見える状態。それより後に終わる比較は、まだ動いている。 */
      const seenAt = (time: string, run: Run | undefined): Run | undefined =>
        run?.endedAt !== undefined && run.endedAt > time ? { id: run.id, job: run.job } : run;

      const immediately = finished.filter((run) => {
        const seen = { vrt: seenAt(run.endedAt, runs.vrt), e2e: seenAt(run.endedAt, runs.e2e) };
        return decideTurn(run, seen).outputs["act"] === "true";
      });
      const afterBoth = finished.filter((run) => decideTurn(run, runs).outputs["act"] === "true");

      expect(immediately).toHaveLength(times);
      expect(afterBoth).toEqual(immediately);
    },
    30_000,
  );

  it("再実行が終わったら、前の試行が起こした実行では撮らない", () => {
    const rerun = { id: 2, attempt: 2, job: "failure", endedAt: LATE } as const;
    const answers = { vrt: { id: 1, job: "success", endedAt: EARLY }, e2e: rerun } as const;

    expect(decideTurn({ ...rerun, attempt: 1 }, answers).outputs["act"]).toBe("false");
    expect(decideTurn(rerun, answers).outputs["act"]).toBe("true");
  });

  it("別の実行に置き換わった比較では撮らない", () => {
    const answers = { vrt: { id: 3, job: "failure", endedAt: EARLY } } as const;

    expect(decideTurn({ id: 1, job: "cancelled" }, answers).outputs["act"]).toBe("false");
  });

  it("比較の結果と、報告を探す手掛かりを渡す", () => {
    const vrt = { id: 1, job: "failure", endedAt: EARLY } as const;
    const e2e = { id: 2, job: null, conclusion: "cancelled", endedAt: LATE } as const;

    expect(decideTurn(e2e, { vrt, e2e }).outputs).toMatchObject({
      act: "true",
      stories: "failed",
      stories_run: "1",
      stories_since: START,
      stories_until: EARLY,
      screens: "stopped",
    });
  });

  it("比較のジョブの終わった時刻が読めなければ、どの報告も範囲に入らない値を渡す", () => {
    const vrt = { id: 1, job: "failure", untimed: true, endedAt: LATE } as const;
    const { outputs } = decideTurn(vrt, { vrt });

    expect(outputs).toMatchObject({ act: "true", stories: "failed" });
    expect(String(outputs["stories_until"]) < START).toBe(true);
  });

  it("ジョブが 1 つも作られずに取り消された比較が後に終わっても、撮り直しは始まる", () => {
    const vrt = { id: 1, job: "failure", endedAt: EARLY } as const;
    const e2e = { id: 2, job: null, conclusion: "cancelled", empty: true, endedAt: LATE } as const;

    expect(decideTurn(e2e, { vrt, e2e }).outputs["act"]).toBe("true");
    expect(decideTurn(vrt, { vrt, e2e }).outputs["act"]).toBe("false");
  });

  it.each([
    { from: "fork", head_branch: "feature/head", full_name: "someone/name" },
    { from: "別のブランチ", head_branch: "feature/other", full_name: "owner/name" },
  ])("同じ commit を head に持つ$fromの PR の比較は見ない", ({ head_branch, full_name }) => {
    const vrt = { id: 1, job: "failure", endedAt: EARLY } as const;
    const e2e = { id: 2, job: "success", endedAt: LATE } as const;

    expect(
      decideTurn(e2e, { vrt, e2e, foreign: { head_branch, full_name } }).outputs,
    ).toMatchObject({ act: "true", stories_run: "1", screens_run: "2" });
  });

  it.each(["success", "failure"])(
    "%s で終わった実行に比較のジョブが無ければ失敗する",
    (conclusion) => {
      const vrt = { id: 1, job: null, conclusion, endedAt: LATE } as const;

      expect(decideTurn(vrt, { vrt }).status).toBe(1);
    },
  );
});

describe("2 つの比較が CI の中で走るとき、撮り直す実行を決める step", () => {
  const PLAN = JSON.stringify({ vrt: true, e2e: true });
  const both = (vrt: string, e2e: string) => ({
    static: "success",
    "vrt / vrt": vrt,
    "e2e / e2e": e2e,
  });

  /**
   * CI の完了が起こした実行で、撮り直すかどうかを決める。
   *
   * @param ci - 起こした CI
   * @param answers - その時点で見える、ほかの実行。`ci` を渡すと、起こした CI の代わりにそれが見える
   * @returns step の結果
   */
  function decideInCi(ci: CiRun, answers: Answers = {}) {
    return runStep(
      "turn",
      { ci, ...answers },
      { TRIGGER: "CI", RUN_ID: String(ci.id), RUN_ATTEMPT: String(ci.attempt ?? 1) },
    );
  }

  it("両方が落ちたら 1 回だけ撮り、同じ CI の報告を探す手掛かりを渡す", () => {
    const ci = { id: 5, plan: PLAN, endedAt: LATE, jobs: both("failure", "failure") };

    expect(decideInCi(ci).outputs).toEqual({
      act: "true",
      running_ci: "",
      stories: "failed",
      stories_run: "5",
      stories_since: START,
      stories_until: EARLY,
      screens: "failed",
      screens_run: "5",
      screens_since: START,
      screens_until: EARLY,
    });
  });

  it.each([
    { vrt: "failure", e2e: "success", act: "true", stories: "failed", screens: "passed" },
    { vrt: "success", e2e: "timed_out", act: "true", stories: "passed", screens: "failed" },
    { vrt: "failure", e2e: "cancelled", act: "true", stories: "failed", screens: "stopped" },
    { vrt: "success", e2e: "success", act: "false", stories: "passed", screens: "passed" },
  ])("VRT が $vrt、E2E が $e2e なら、撮り直しは $act", ({ vrt, e2e, ...expected }) => {
    const ci = { id: 5, plan: PLAN, endedAt: LATE, jobs: both(vrt, e2e) };

    expect(decideInCi(ci).outputs).toMatchObject(expected);
  });

  it("軽い検査が落ちて比較が始まらなかったら、撮らない", () => {
    const jobs = { static: "failure", vrt: "skipped", e2e: "skipped" };
    const { status, outputs } = decideInCi({ id: 5, plan: PLAN, endedAt: LATE, jobs });

    expect(status).toBe(0);
    expect(outputs).toMatchObject({ act: "false", stories: "stopped", screens: "stopped" });
  });

  it("差分が届かないと決めた比較は、走っていないものとして渡す", () => {
    const plan = JSON.stringify({ vrt: true, e2e: false });
    const jobs = { static: "success", "vrt / vrt": "failure", e2e: "skipped" };
    const { outputs } = decideInCi({ id: 5, plan, endedAt: LATE, jobs });

    expect(outputs).toMatchObject({ act: "true", stories: "failed", screens: "absent" });
  });

  it("走らせると決めた比較の job が無ければ、失敗する", () => {
    const jobs = { static: "success", "vrt / vrt": "failure", "e2e / renamed": "failure" };
    const { status, outputs } = decideInCi({ id: 5, plan: PLAN, endedAt: LATE, jobs });

    expect(status).toBe(1);
    expect(outputs["act"]).toBeUndefined();
  });

  it.each(["", "[]", "not json"])("走らせるかの答えが「%s」なら、失敗する", (plan) => {
    const { status, outputs } = decideInCi({
      id: 5,
      plan,
      endedAt: LATE,
      jobs: both("failure", "failure"),
    });

    expect(status).not.toBe(0);
    expect(outputs).toEqual({});
  });

  it("一部の job だけの再実行の後も、最新の試行の一覧を 1 回だけ使う", () => {
    const ci = { id: 5, attempt: 2, plan: PLAN, endedAt: LATE, jobs: both("success", "failure") };

    expect(decideInCi(ci).outputs).toMatchObject({ act: "true", screens: "failed" });
    expect(
      runStep("turn", { ci }, { TRIGGER: "CI", RUN_ID: "5", RUN_ATTEMPT: "1" }).outputs,
    ).toEqual({ act: "false" });
  });

  it("より新しい CI があるか、まだ動いていれば撮らない", () => {
    const newer = { id: 6, plan: PLAN, endedAt: LATE, jobs: both("failure", "failure") };
    const running = { id: 5, plan: PLAN, jobs: both("failure", "failure") };

    expect(decideInCi({ id: 5 }, { ci: newer }).outputs).toEqual({ act: "false" });
    expect(decideInCi(running).outputs).toEqual({ act: "false" });
  });

  it("比較を含まない CI の完了では、比較が落ちていても何もしない", () => {
    const vrt = { id: 1, job: "failure", endedAt: EARLY } as const;
    const ci = { id: 5, endedAt: LATE, jobs: { static: "success" } };

    expect(decideInCi(ci, { vrt }).outputs).toEqual({ act: "false" });
    expect(decideTurn(vrt, { vrt, ci }).outputs).toMatchObject({ act: "true", stories_run: "1" });
  });

  it("同じ commit に両方の形があれば、完了の順によらず CI だけが撮る", () => {
    const vrt = { id: 1, job: "failure", endedAt: LATE } as const;
    const ci = { id: 5, plan: PLAN, endedAt: EARLY, jobs: both("failure", "success") };

    expect(decideTurn(vrt, { vrt, ci }).outputs).toEqual({ act: "false" });
    expect(decideInCi(ci, { vrt }).outputs).toMatchObject({ act: "true", stories_run: "5" });
  });

  it.each([
    "{}",
    "[]",
    '{"vrt":true}',
    '{"vrt":"false","e2e":null}',
    '{"vrt":true,"e2e":true} {"vrt":false,"e2e":false}',
  ])("heavy-plan が %s なら、読めないものとして失敗する", (plan) => {
    const { status, outputs } = decideInCi({
      id: 5,
      plan,
      endedAt: LATE,
      jobs: both("failure", "failure"),
    });

    expect(status).not.toBe(0);
    expect(outputs["act"]).toBeUndefined();
  });

  it("CI が 2 つ並んでいれば、新しいほうの答えだけを使う", () => {
    const newer = { id: 6, endedAt: LATE };
    const older = { id: 5, plan: PLAN, endedAt: EARLY, jobs: both("failure", "failure") };
    const { outputs, calls } = decideInCi(older, { ci: newer, olderCi: older });

    expect(outputs).toEqual({ act: "false" });
    expect(calls).toContain("/runs/6/artifacts");
    expect(calls).not.toContain("/runs/5/");
  });

  it("呼び出し側の名前の job は、始まらなかったとき以外は比較の結果にしない", () => {
    const jobs = { vrt: "failure", ...both("success", "success") };

    expect(decideInCi({ id: 5, plan: PLAN, endedAt: LATE, jobs }).outputs).toMatchObject({
      act: "false",
      stories: "passed",
    });
  });

  it("job の一覧は、起こした試行のものを読む", () => {
    const ci = { id: 5, attempt: 2, plan: PLAN, endedAt: LATE, jobs: both("failure", "failure") };
    const { outputs, calls } = decideInCi(ci);

    expect(outputs).toMatchObject({ act: "true" });
    expect(calls.match(/\/runs\/5\/.*jobs/g)).toEqual(Array(2).fill("/runs/5/attempts/2/jobs"));
    expect(calls).toContain("/artifacts/50/zip");
    expect(calls).toMatch(/^unzip -p \S+ heavy-plan\.json$/m);
  });
});

describe("fork の PR を断る前の step", () => {
  const pulls = JSON.stringify([
    {
      number: 9,
      labels: [],
      head: { sha: "head", ref: "feature/head", repo: { full_name: "someone/name" } },
      base: { ref: "main" },
    },
  ]);

  it.each<{ trigger: string; conclusion: string; jobs: Record<string, string>; found: string }>([
    { trigger: "VisualRegressionTest", conclusion: "failure", jobs: {}, found: "true" },
    { trigger: "VisualRegressionTest", conclusion: "success", jobs: {}, found: "false" },
    { trigger: "CI", conclusion: "failure", jobs: { static: "failure" }, found: "false" },
    { trigger: "CI", conclusion: "failure", jobs: { "vrt / vrt": "failure" }, found: "true" },
    { trigger: "CI", conclusion: "failure", jobs: { "e2e / e2e": "failure" }, found: "true" },
    { trigger: "CI", conclusion: "failure", jobs: { "vrt / vrt": "success" }, found: "false" },
  ])(
    "$trigger が $conclusion で、job が $jobs なら、断る対象かは $found",
    ({ trigger, conclusion, jobs, found }) => {
      const { status, outputs } = runStep(
        "pr",
        { ci: { id: 5, endedAt: LATE, jobs }, pulls },
        {
          TRIGGER: trigger,
          RUN_ID: "5",
          RUN_HEAD: "head",
          RUN_ACTOR: "someone",
          RUN_CONCLUSION: conclusion,
          HEAD_OWNER: "someone",
          HEAD_BRANCH: "feature/head",
          APP_SLUG: "",
        },
      );

      expect(status).toBe(0);
      expect(outputs["found"]).toBe(found);
    },
  );
});

describe("PR を引き当てる step", () => {
  const TIMEOUT = "Get https://api.github.com: net/http: TLS handshake timeout";
  const pull = (
    labels: readonly string[],
    ref = "feature/head",
    repo = "owner/name",
    sha = "head",
  ) =>
    JSON.stringify([
      {
        number: 9,
        labels: labels.map((name) => ({ name })),
        head: { sha, ref, repo: { full_name: repo } },
        base: { ref: "main" },
      },
    ]);
  const env = {
    RUN_ID: "5",
    RUN_HEAD: "head",
    RUN_ACTOR: "someone",
    RUN_CONCLUSION: "failure",
    RUN_URL: "https://example.com/run",
    HEAD_OWNER: "owner",
    HEAD_BRANCH: "feature/head",
    APP_SLUG: "",
    MINTED: "skipped",
  };

  it("通信の失敗とサーバーの失敗は、間を空けてやり直す", () => {
    const answers = { outages: [TIMEOUT, "gh: Bad Gateway (HTTP 502)", TIMEOUT], pulls: pull([]) };
    const { status, outputs, calls } = runStep("pr", answers, env);

    expect(status).toBe(0);
    expect(outputs).toMatchObject({ found: "true", number: "9" });
    expect(calls.match(/^sleep .*/gm)).toEqual(["sleep 2", "sleep 5", "sleep 10"]);
  });

  it("失敗の文に入った宛先の、? から後ろは残さない", () => {
    const outage = 'Get "https://example.com/a.zip?mark=1&other=2": EOF';
    const { stderr } = runStep("pr", { outages: [outage], pulls: pull([]) }, env);

    expect(stderr).toContain('"https://example.com/a.zip?…": EOF');
    expect(stderr).not.toContain("mark");
  });

  it("4 回とも失敗すれば、対象なしと読まずに失敗する", () => {
    const answers = { outages: Array<string>(4).fill(TIMEOUT), pulls: pull([]) };
    const { status, outputs, calls } = runStep("pr", answers, env);

    expect(status).not.toBe(0);
    expect(outputs).toEqual({});
    expect(calls.match(/^gh /gm)).toHaveLength(4);
  });

  it.each(["gh: Not Found (HTTP 404)", "gh: API rate limit exceeded (HTTP 403)"])(
    "%s は答えなので、やり直さない",
    (outage) => {
      const { status, calls } = runStep("pr", { outages: [outage], pulls: pull([]) }, env);

      expect(status).not.toBe(0);
      expect(calls.match(/^gh /gm)).toHaveLength(1);
    },
  );

  const GRANT = { parents: 2, message: "CI: 基準画像ポインターの競合を解消する\n\n本文" };
  const app = { ...env, RUN_ACTOR: "app[bot]", APP_SLUG: "app", MINTED: "success" };

  it.each([
    { name: "App", given: app, granted: "true" },
    { name: "別の bot", given: { ...app, RUN_ACTOR: "x[bot]" }, granted: "false" },
    { name: "鋳造に失敗したときの人", given: { ...env, MINTED: "failure" }, granted: "false" },
    {
      name: "App の無いリポジトリの bot",
      given: { ...env, RUN_ACTOR: "x[bot]" },
      granted: "false",
    },
  ])("条件に合う commit でも、撮り直してよいのは App のものだけ（$name）", ({ given, granted }) => {
    const { status, outputs } = runStep("pr", { pulls: pull([]), commit: GRANT }, given);

    expect(status).toBe(0);
    expect(outputs["auto_retake"]).toBe(granted);
  });

  it.each([
    ["親が 1 つ", { ...GRANT, parents: 1 }],
    ["件名が違う", { ...GRANT, message: `Merge\n\n${GRANT.message}` }],
  ])("App の commit でも、%sなら撮り直さない", (_name, commit) => {
    expect(runStep("pr", { pulls: pull([]), commit }, app).outputs["auto_retake"]).toBe("false");
  });

  it("App の名前を得られないときは、撮り直してよい commit なら理由を残して止まる", () => {
    const failed = { ...env, RUN_ACTOR: "app[bot]", MINTED: "failure" };
    const stopped = runStep("pr", { pulls: pull([]), commit: GRANT }, failed);
    const ordinary = runStep("pr", { pulls: pull([]) }, failed);

    expect(stopped.status).not.toBe(0);
    expect(stopped.outputs["found"]).toBeUndefined();
    expect(stopped.outputs["comment"]).toContain(env.RUN_URL);
    expect(ordinary.outputs).toMatchObject({ found: "true", auto_retake: "false" });
  });

  it.each([
    ["ラベルの付いた PR", pull(["baseline-retake"]), true],
    ["取り消しの PR", pull([], "revert-1-x"), true],
    ["ラベルの無い PR", pull(["other"]), false],
    ["先へ進んだ PR", pull(["baseline-retake"], "feature/head", "owner/name", "newer"), false],
    ["fork の PR", pull(["baseline-retake"], "feature/head", "someone/name"), false],
    ["閉じた PR", "[]", false],
  ])("理由を残せずに失敗したとき、%s へ知らせるかを決める", (_name, pulls, told) => {
    const reported = runStep("pr", { pulls }, { ...env, COMMENT: "" }, "report");
    const { status, stdout, outputs, output } = reported;

    expect({ status, stdout }).toEqual({ status: 0, stdout: "" });
    expect(outputs["number"]).toBe(told ? "9" : undefined);
    expect(output.includes("始まる前に失敗しました")).toBe(told);
    expect(output.includes(env.RUN_URL)).toBe(told);
  });

  it("残した理由があれば、ラベルを見ずにそのまま渡す", () => {
    const answers = { outages: [TIMEOUT], pulls: pull([]) };
    const { outputs, output } = runStep(
      "pr",
      answers,
      { ...env, COMMENT: "1 行目\n2 行目" },
      "report",
    );

    expect(outputs["number"]).toBe("9");
    expect(output).toContain("comment<<RETAKE_EOF\n1 行目\n2 行目\nRETAKE_EOF\n");
  });

  it("失敗した撮り直しは、理由が無くても知らせる job へ渡る", () => {
    expect(workflow.jobs.report.if.replaceAll(/\s+/g, " ")).toBe(
      "always() && needs.retake.result != 'skipped' && (needs.retake.outputs.comment != '' || needs.retake.result == 'failure')",
    );
    expect(workflow.jobs.retake.outputs?.["comment"]).toBe(
      `\${{ steps.outcome.outputs.comment || steps.pr.outputs.comment }}`,
    );
    expect(workflow.jobs.report.steps.at(-1)?.env).toMatchObject({
      BODY: `\${{ steps.pr.outputs.comment }}`,
    });
  });

  it("やり直す呼び出しは読むだけで、読む呼び出しはすべてやり直す", () => {
    const steps = Object.values(workflow.jobs).flatMap((job) => job.steps);
    const scripts = steps.map(({ run = "" }) =>
      run.replaceAll(/^\s*#.*$/gm, "").replaceAll(/\\\n\s*/g, " "),
    );
    const reads = scripts.flatMap((script) => script.match(/gh-read .*/g) ?? []);

    expect(workflow.env["GH_READ"]?.match(/\bgh .*/g)).toEqual([
      'gh api "$@" > "$out" 2> "$err"; then',
    ]);
    expect(reads.length).toBeGreaterThan(0);
    expect(scripts.filter((script) => /\bgh api\b/.test(script))).toEqual([]);
    for (const read of reads) {
      expect(read).not.toMatch(/ (?:-X|--input)\b|--method (?!GET\b)/);
      expect(/ (?:-f|-F|--field|--raw-field) /.test(read) && !read.includes("--method GET")).toBe(
        false,
      );
    }
  });
});

describe("起動の条件", () => {
  const source = parse(readFileSync(".github/workflows/baseline-retake.yaml", "utf8")) as {
    readonly on: { readonly workflow_run: { readonly workflows: readonly string[] } };
    readonly concurrency: { readonly group: string };
  };

  it("待つ workflow は、どれも実在する名前で起動する", () => {
    const names = ["vrt", "e2e", "ci"].map(
      (file) =>
        (parse(readFileSync(`.github/workflows/${file}.yaml`, "utf8")) as { name: string }).name,
    );

    expect(source.on.workflow_run.workflows).toEqual(names);
  });

  it("CI の完了は、待っている撮り直しと別の group に入る", () => {
    expect(source.concurrency.group).toContain(
      "github.event.workflow_run.name == 'CI' && 'ci' || 'comparison'",
    );
  });
});

describe.each([
  { kind: "stories", other: "screens", name: "vrt" },
  { kind: "screens", other: "stories", name: "e2e" },
])("$kind の報告を取る step", ({ kind, other, name }) => {
  const earlier = { id: 1, createdAt: "2026-01-01T00:10:00Z" };
  const latest = { id: 2, createdAt: "2026-01-02T00:10:00Z" };
  const later = { id: 3, createdAt: "2026-01-02T00:40:00Z" };
  /**
   * 片方だけを読ませる環境変数。もう片方は成功している。
   *
   * @param verdict - 読ませる側の比較の結果
   * @returns step に渡す環境変数
   */
  const env = (verdict: string) => ({
    [kind.toUpperCase()]: verdict,
    [`${kind.toUpperCase()}_RUN`]: "7",
    [`${kind.toUpperCase()}_SINCE`]: START,
    [`${kind.toUpperCase()}_UNTIL`]: LATE,
    [other.toUpperCase()]: "passed",
    [`${other.toUpperCase()}_RUN`]: "8",
    [`${other.toUpperCase()}_SINCE`]: START,
    [`${other.toUpperCase()}_UNTIL`]: LATE,
  });

  it("選んだ試行が残した報告だけを取り、前の試行と後から始まった試行の報告は取らない", () => {
    const { status, outputs, calls } = runStep(
      "reports",
      { reports: [earlier, latest, later] },
      env("failed"),
    );

    expect(status).toBe(0);
    expect(outputs).toEqual({ [kind]: "reported", [other]: "passed" });
    expect(calls).toContain(`actions/runs/7/artifacts?name=${name}-report`);
    expect(calls).toContain("actions/artifacts/2/zip");
  });

  it.each([
    { verdict: "failed", state: "unreported" },
    { verdict: "stopped", state: "unreported" },
    { verdict: "passed", state: "passed" },
    { verdict: "absent", state: "absent" },
  ])(
    "比較が $verdict で、前の試行の報告しか無ければ、取らずに $state と伝える",
    ({ verdict, state }) => {
      const { status, outputs, calls } = runStep("reports", { reports: [earlier] }, env(verdict));

      expect(status).toBe(0);
      expect(outputs).toMatchObject({ [kind]: state });
      expect(calls).not.toContain("/zip");
    },
  );
});

describe.each(["turn", "reports"])("%s が知らない種類を渡されたとき", (id) => {
  it("先へ進まず、その名前を出して失敗する", () => {
    const { status, stdout, outputs, calls } = runStep(id, { kinds: "other" });

    expect(status).toBe(1);
    expect(stdout).toContain("知らない種類です: other");
    expect(outputs).toEqual({});
    expect(calls).not.toMatch(/(?:vrt|e2e)\.yaml|\/zip/);
  });
});

describe("step の間の受け渡し", () => {
  const stepOf = (id: string) => workflow.jobs.retake.steps.find((step) => step.id === id);

  it.each(["stories", "screens"])("%s は、同じ側の比較と報告から受け取る", (kind) => {
    const prefix = kind.toUpperCase();

    expect(stepOf("reports")?.env).toMatchObject({
      [prefix]: `\${{ steps.turn.outputs.${kind} }}`,
      [`${prefix}_RUN`]: `\${{ steps.turn.outputs.${kind}_run }}`,
      [`${prefix}_SINCE`]: `\${{ steps.turn.outputs.${kind}_since }}`,
      [`${prefix}_UNTIL`]: `\${{ steps.turn.outputs.${kind}_until }}`,
    });
    expect(stepOf(`retake-${kind}`)?.if).toContain(
      `(steps.mode.outputs.mode == 'full' || steps.reports.outputs.${kind} == 'reported')`,
    );
    expect(stepOf("retake")?.env).toMatchObject({
      [prefix]: `\${{ steps.reports.outputs.${kind} }}`,
      [`${prefix}_UNCHANGED`]: `\${{ steps.retake-${kind}.outputs.unchanged }}`,
    });
    expect(stepOf("outcome")?.env).toMatchObject({
      [`${prefix}_UNCHANGED`]: `\${{ steps.retake-${kind}.outputs.unchanged }}`,
      [`${prefix}_UNREPORTED`]: expect.stringContaining(
        `steps.reports.outputs.${kind} == 'unreported'`,
      ),
    });
  });
});

describe.each([
  { id: "retake-stories", target: "vrt-update VRT_ONLY", report: "tmp/vrt/report.json" },
  { id: "retake-screens", target: "e2e-update E2E_ONLY", report: "tmp/e2e/report.json" },
])("$id", ({ id, target, report }) => {
  it("全数を撮っても、比較の報告を撮影の報告で置き換えない", () => {
    const { status, calls, fileAt } = runStep(
      id,
      { files: { [report]: "compared" } },
      { MODE: "full" },
    );

    expect(status).toBe(0);
    expect(calls.split("\n").filter((call) => call.startsWith("make "))).toEqual([
      `make ${target.split(" ")[0]}`,
    ]);
    expect(fileAt(report)).toBe("compared");
  });

  it("比較の報告が無くても、全数を撮れる", () => {
    const { status, calls } = runStep(id, {}, { MODE: "full" });

    expect(status).toBe(0);
    expect(calls.split("\n").filter((call) => call.startsWith("make "))).toEqual([
      `make ${target.split(" ")[0]}`,
    ]);
  });

  it("報告された対象と、基準画像の無い対象を撮る", () => {
    const { status, outputs, calls } = runStep(id, { failed: "b,a", missing: "c\na" });

    expect(status).toBe(0);
    expect(outputs).toEqual({ taken: "a,b,c" });
    expect(calls).toContain(`make ${target}=a,b,c`);
  });

  it("撮影対象を失った画像だけなら、撮らずに消す", () => {
    const { status, outputs, calls, fileAt } = runStep(id, {
      orphans: "old.png",
      files: { "baseline/images/old.png": "old", "baseline/images/kept.png": "kept" },
    });

    expect(status).toBe(0);
    expect(fileAt("baseline/images/old.png")).toBeNull();
    expect(fileAt("baseline/images/kept.png")).toBe("kept");
    expect(outputs).toEqual({ taken: "孤児の削除のみ" });
    expect(calls).not.toContain("make");
  });

  it("画像の差分が無ければ、撮らずに次へ進む", () => {
    const { status, outputs, calls } = runStep(id);

    expect(status).toBe(0);
    expect(outputs).toEqual({ unchanged: "true" });
    expect(calls).not.toContain("make");
  });

  it("報告を読めなければ、差分が無いとは扱わずに失敗する", () => {
    const { status, outputs } = runStep(id, { failed: null, missing: "" });

    expect(status).toBe(1);
    expect(outputs).toEqual({});
  });
});

describe("撮った対象をまとめる step", () => {
  it.each([
    { STORY_IDS: "a", SCREEN_IDS: "", ids: "a" },
    { STORY_IDS: "", SCREEN_IDS: "b", ids: "b" },
    { STORY_IDS: "a", SCREEN_IDS: "b", ids: "a,b" },
  ])("story「$STORY_IDS」と画面「$SCREEN_IDS」なら、$ids を渡す", ({ ids, ...env }) => {
    const { status, outputs } = runStep("retake", {}, env);

    expect(status).toBe(0);
    expect(outputs).toEqual({ ids });
  });

  it.each([
    { stories: "passed", screens: "passed", reasons: [] },
    {
      stories: "unchanged",
      screens: "unchanged",
      reasons: ["VRT の失敗は画像の差分ではない", "E2E の失敗は画像の差分ではない"],
    },
    {
      stories: "unreported",
      screens: "unreported",
      reasons: [
        "story に差分があるかどうかは分かりません",
        "画面に差分があるかどうかは分かりません",
      ],
    },
    { stories: "unchanged", screens: "passed", reasons: ["VRT の失敗は画像の差分ではない"] },
    { stories: "passed", screens: "unreported", reasons: ["E2E に画面の報告が無く"] },
  ])(
    "撮ったものが無く、story が $stories、画面が $screens なら、理由を残して失敗する",
    ({ stories, screens, reasons }) => {
      const { status, outputs } = runStep(
        "retake",
        {},
        {
          STORY_IDS: "",
          SCREEN_IDS: "",
          STORIES: stories === "unchanged" ? "reported" : stories,
          SCREENS: screens === "unchanged" ? "reported" : screens,
          STORIES_UNCHANGED: String(stories === "unchanged"),
          SCREENS_UNCHANGED: String(screens === "unchanged"),
        },
      );
      const sentences = (outputs["reason"] ?? "").split("。").filter((sentence) => sentence !== "");

      expect(status).toBe(1);
      expect(sentences).toHaveLength(1 + reasons.length);
      expect(outputs["reason"]).toContain("撮り直す対象がありません。");
      for (const reason of reasons) {
        expect(outputs["reason"]).toContain(reason);
      }
    },
  );
});

describe("画素を決める検査が落ちているあいだ待つ step", () => {
  const gate = workflow.jobs.retake.steps.find(({ id }) => id === "gate");
  const table = JSON.parse(gate?.env?.["PIXEL_STEPS"] ?? "{}") as Readonly<
    Record<string, { readonly inside: readonly string[]; readonly outside: readonly string[] }>
  >;
  const VERDICT = "Verify that every check has a verdict";
  const GO = { status: 0, outputs: { deferred: "false" } };

  const red = (name: string, id: number, conclusion = "failure"): Check => ({
    name,
    id,
    status: "completed",
    conclusion,
  });
  const running = (name: string, id: number, status = "in_progress"): Check => ({
    name,
    id,
    status,
    conclusion: null,
  });
  const wait = (failed: string) => ({ status: 0, outputs: { deferred: "true", failed } });

  function judge(answers: Answers, env: Readonly<Record<string, string>> = {}) {
    const { DECIDES_PIXELS = "", PIXEL_STEPS = "" } = gate?.env ?? {};
    const { status, outputs, calls } = runStep("gate", answers, {
      DECIDES_PIXELS,
      PIXEL_STEPS,
      RUNNING_CI: "",
      WAIT_SECONDS: "600",
      ...env,
    });

    return { status, outputs, waits: calls.match(/^sleep 30$/gm)?.length ?? 0 };
  }

  function decide(checks: readonly Check[], steps: Answers["steps"] = {}) {
    const { waits, ...decision } = judge({ checks, steps });
    expect(waits).toBe(0);

    return decision;
  }

  it("画素を決める検査が落ちていれば待ち、名指ししていない検査では待たない", () => {
    expect(decide([red("typecheck", 1), red("lint", 2), red("baseline-approval", 3)])).toEqual(
      wait("lint, typecheck"),
    );
    expect(decide([red("baseline-approval", 3)])).toEqual(GO);
  });

  it.each(["timed_out", "cancelled", "action_required", "知らない結論"])(
    "%s も、通っていないものとして数える",
    (conclusion) => {
      expect(decide([red("lint", 1, conclusion)])).toEqual(wait("lint"));
    },
  );

  it.each(["success", "skipped", "neutral"])("%s なら待たない", (conclusion) => {
    expect(decide([red("lint", 1, conclusion)])).toEqual(GO);
  });

  it("終わっていない検査は、終わるまで待ってから決める", () => {
    const checks = [running("storybook-build", 1)];
    const done = (conclusion: string) => [red("storybook-build", 1, conclusion)];

    expect(judge({ checks, laterChecks: done("success") })).toEqual({ ...GO, waits: 1 });
    expect(judge({ checks, laterChecks: done("failure") })).toEqual({
      ...wait("storybook-build"),
      waits: 1,
    });
  });

  it("期限までに終わらなければ、終わっていない検査を挙げて撮らない", () => {
    expect(
      judge(
        { checks: [running("lint", 1), running("baseline-approval", 2)] },
        { WAIT_SECONDS: "0" },
      ),
    ).toEqual({
      status: 0,
      outputs: { deferred: "true", unfinished: "lint" },
      waits: 0,
    });
  });

  it("待ち始めた後に期限が来れば、そこで打ち切る", () => {
    const checks = [running("lint", 1)];

    expect(
      judge({ checks, laterChecks: checks }, { WAIT_SECONDS: "2", PASSES: "2" }).outputs,
    ).toEqual({ deferred: "true", unfinished: "lint" });
  });

  it("落ちた検査があれば、終わっていない検査を待たずに撮らない", () => {
    expect(judge({ checks: [running("storybook-build", 1), red("lint", 2)] })).toEqual({
      ...wait("lint"),
      waits: 0,
    });
  });

  it("画素に関わらない失敗だけなら、終わっていない検査を待つ", () => {
    const steps = { 7: { Build: "success", "Render mode": "success", Smoke: "failure" } };
    const checks = [red("app-build", 7), running("storybook-build", 1)];
    const laterChecks = [red("app-build", 7), red("storybook-build", 1, "success")];

    expect(judge({ checks, laterChecks, steps })).toEqual({ ...GO, waits: 1 });
  });

  it.each([
    { branch: "feature/other", repository: "owner/name" },
    { branch: "feature/head", repository: "someone/name" },
  ])("同じ commit でも、$repository の $branch の検査では決めない", (from) => {
    const passed = { ...red("lint", 2, "success"), from };

    expect(decide([red("lint", 1), passed])).toEqual(wait("lint"));
    expect(decide([{ ...red("lint", 1), from }])).toEqual(GO);
  });

  it("始まった時刻や suite の番号が前後していても、番号が最大の検査を最新とする", () => {
    const passed = { ...red("lint", 1, "success"), started_at: LATE, suite: 200 };
    const failed = { ...red("lint", 2), started_at: EARLY, suite: 100 };

    expect(decide([failed, passed])).toEqual(wait("lint"));
  });

  it.each(["in_progress", "queued"])("再実行が %s なら、前の結論を使わない", (state) => {
    const checks = [running("lint", 2, state), red("lint", 1)];

    expect(judge({ checks }, { WAIT_SECONDS: "0" }).outputs).toEqual({
      deferred: "true",
      unfinished: "lint",
    });
  });

  it("CI が動いている間は、まだ一覧に無い job を、終わっていないものとして待つ", () => {
    const listed = [red("static", 1, "success"), red("app-build", 2, "success")];
    const ci = { RUNNING_CI: "5" };

    expect(judge({ checks: [], laterChecks: listed }, ci)).toEqual({ ...GO, waits: 1 });
    expect(judge({ checks: [] }, { ...ci, WAIT_SECONDS: "0" }).outputs).toEqual({
      deferred: "true",
      unfinished: "app-build, static",
    });
    expect(judge({ checks: [] })).toEqual({ ...GO, waits: 0 });
  });

  it("同じ commit の前の CI が通っていても、動いている CI の job を待つ", () => {
    const earlier = [red("static", 1, "success"), red("app-build", 2, "success")];
    const checks = earlier.map((check) => ({ ...check, run: 4 }));
    const listed = [red("static", 3, "success"), red("app-build", 4, "success")];

    const laterChecks = [...checks, ...listed];
    const partly = [...checks, ...listed.slice(0, 1)];

    expect(judge({ checks, laterChecks }, { RUNNING_CI: "5" })).toEqual({ ...GO, waits: 1 });
    expect(judge({ checks: partly, laterChecks }, { RUNNING_CI: "5" })).toEqual({
      ...GO,
      waits: 1,
    });
  });

  it("CI へ譲るときは、落ちた検査や終わらない検査があっても知らせない", () => {
    const ci = { id: 5, plan: "{}" };
    const handedOver = { deferred: "true", handed_over: "5" };
    const env = { RUNNING_CI: "5", WAIT_SECONDS: "0" };

    expect(judge({ checks: [red("lint", 1)], ci }, env).outputs).toEqual(handedOver);
    expect(judge({ checks: [running("lint", 1)], ci }, env).outputs).toEqual(handedOver);
  });

  it("待っている間に CI が比較を持つと分かれば、知らせずに CI へ譲る", () => {
    const checks = [red("static", 1, "success"), red("app-build", 2, "success")];
    const ci = { id: 5, plan: "{}" };
    const outcome = workflow.jobs.retake.steps.find((step) => step.id === "outcome");

    expect(judge({ checks, ci }, { RUNNING_CI: "5" })).toEqual({
      status: 0,
      outputs: { deferred: "true", handed_over: "5" },
      waits: 0,
    });
    expect(judge({ checks, ci: { id: 5 } }, { RUNNING_CI: "5" })).toEqual({ ...GO, waits: 0 });
    expect(outcome?.if).toContain("steps.gate.outputs.handed_over == ''");
    expect(gate?.env?.["RUNNING_CI"]).toBe(`\${{ steps.turn.outputs.running_ci }}`);
  });

  it("動いている CI の番号は、それを待つ側だけに渡す", () => {
    const vrt = { id: 1, job: "failure", endedAt: LATE } as const;

    expect(decideTurn(vrt, { vrt, ci: { id: 5 } }).outputs["running_ci"]).toBe("5");
    expect(decideTurn(vrt, { vrt, ci: { id: 5, endedAt: LATE } }).outputs["running_ci"]).toBe("");
  });

  it("後の試行が通っていれば待たない", () => {
    expect(decide([red("lint", 1), red("lint", 2, "success")])).toEqual(GO);
  });

  it.each([
    ["build が落ちている", { Build: "failure", "Render mode": "skipped", [VERDICT]: "failure" }],
    ["準備が落ちている", { "Install dependencies": "failure", Build: "skipped" }],
    ["描画モードが落ちている", { Build: "success", "Render mode": "failure" }],
    ["build と容量が落ちている", { Build: "failure", "Bundle budget": "failure" }],
    [
      "一覧に無い step が落ちている",
      { Build: "success", "Render mode": "success", "New check": "failure" },
    ],
    ["途中で打ち切られている", { Build: "cancelled", "Render mode": null }],
    [
      "容量が落ち、描画モードが打ち切られている",
      { "Render mode": "cancelled", "Bundle budget": "failure" },
    ],
    [
      "容量が落ち、一覧に無い step が打ち切られている",
      {
        Build: "success",
        "Render mode": "success",
        "Bundle budget": "failure",
        "New check": "cancelled",
      },
    ],
    [
      "描画モードが走らず、起動が落ちている",
      { Build: "success", "Render mode": "skipped", Smoke: "failure" },
    ],
    [
      "結論の無い検査だけがある",
      { Build: "success", "Render mode": "success", [VERDICT]: "failure" },
    ],
    ["落ちた step が見つからない", { Build: "success", "Render mode": "success" }],
  ])("app-build で、%sなら待つ", (_name, steps) => {
    expect(decide([red("app-build", 7)], { 7: steps })).toEqual(wait("app-build"));
  });

  const STATIC = ["Tokens drift", "Component classes", "shadcn manifest", "Typecheck", "Lint"];

  it.each([...STATIC, "New check"])("static で、%s が通っていなければ待つ", (name) => {
    const passed = Object.fromEntries(STATIC.map((step) => [step, "success"]));

    for (const conclusion of ["failure", "cancelled"]) {
      const steps = { 7: { ...passed, "Markdown lint": "failure", [name]: conclusion } };
      expect(decide([red("static", 7)], steps)).toEqual(wait("static"));
    }
  });

  it("static で落ちたのが画素に関わらない検査だけなら待たない", () => {
    const passed = Object.fromEntries(STATIC.map((step) => [step, "success"]));

    expect(decide([red("static", 7)], { 7: { ...passed, "Markdown lint": "failure" } })).toEqual(
      GO,
    );
  });

  it("app-build で落ちたのが画素に関わらない検査だけなら待たない", () => {
    const steps = {
      Build: "success",
      "Render mode": "success",
      "Bundle budget": "failure",
      Smoke: "failure",
    };
    const all = { ...steps, [VERDICT]: "failure" };

    expect(decide([red("app-build", 7)], { 7: all })).toEqual(GO);
    expect(decide([red("app-build", 7), red("lint", 1)], { 7: all })).toEqual(wait("lint"));
  });

  it("job の step を読めなければ、撮り直さずに失敗する", () => {
    const { status, outputs } = decide([red("app-build", 7)]);

    expect(status).not.toBe(0);
    expect(outputs).toEqual({});
  });

  it.each([
    ["true", true],
    ["false", false],
  ])(
    "終わらない検査があって見送ったことを、ラベルの有無（%s）に合わせて伝える",
    (labelled, kept) => {
      const { status, fileAt } = runStep(
        "outcome",
        {},
        {
          DEFERRED: "true",
          FAILED: "",
          UNFINISHED: "lint",
          LABELLED: labelled,
          SHA: "",
          REASON: "",
        },
      );

      const comment = fileAt("comment.md") ?? "";
      const env = workflow.jobs.retake.steps.find((step) => step.id === "outcome")?.env;

      expect(status).toBe(0);
      expect(comment).toContain("他のチェックが終わらないため");
      expect(comment).toContain("撮り直していません: lint");
      expect(comment).toContain("比較を再実行すると");
      expect(comment.includes("ラベルは付けたままです")).toBe(kept);
      expect(env).toMatchObject({ UNFINISHED: `\${{ steps.gate.outputs.unfinished }}` });
    },
  );

  it("通っていない検査があって見送ったことを、その名前とともに伝える", () => {
    const { status, fileAt } = runStep(
      "outcome",
      {},
      { DEFERRED: "true", FAILED: "lint, static", UNFINISHED: "", LABELLED: "true", SHA: "" },
    );

    expect(status).toBe(0);
    expect(fileAt("comment.md")).toContain("撮り直していません: lint, static");
    expect(fileAt("comment.md")).toContain("ラベルは付けたままです");
  });

  it.each(Object.keys(table))("%s の検査は、止めるものと止めないものに漏れなく分かれる", (job) => {
    const { jobs } = parse(readFileSync(".github/workflows/ci.yaml", "utf8")) as {
      readonly jobs: Readonly<Record<string, { readonly steps: readonly Step[] }>>;
    };
    const steps = jobs[job]?.steps ?? [];
    const listed = [...(table[job]?.inside ?? []), ...(table[job]?.outside ?? [])];
    const checks = isJobId(job) ? CHECKS[job] : [];
    const names = checks.map((check) => steps.find(({ id }) => id === check.id)?.name);

    const mayStandDown = checks.filter(({ standsDown }) => standsDown !== undefined);

    expect(listed.toSorted()).toEqual(names.toSorted());
    for (const { id } of mayStandDown) {
      expect(table[job]?.inside).not.toContain(steps.find((step) => step.id === id)?.name);
    }
    for (const listedName of [...listed, VERDICT]) {
      expect(steps.filter(({ name }) => name === listedName)).toHaveLength(1);
    }
  });
});
