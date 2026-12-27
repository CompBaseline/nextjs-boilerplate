import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = { readonly id?: string; readonly run?: string };

const workflow = parse(readFileSync(".github/workflows/baseline-retake.yaml", "utf8")) as {
  readonly jobs: { readonly retake: { readonly steps: readonly Step[] } };
};

/** 代わりのコマンドが返すもの。書かなかったものは空を返す。 */
type Answers = {
  /** `e2e` ジョブの最後の試行。`null` はジョブが無いこと。 */
  readonly job?: { readonly conclusion: string; readonly startedAt: string } | null;
  /** 残っている画面の報告。 */
  readonly reports?: readonly { readonly id: number; readonly createdAt: string }[];
  /** この commit の E2E の実行の状態。空は実行が無いこと。 */
  readonly runStatus?: string;
  /** 比較の報告から読める対象。`null` は報告を読めないこと。 */
  readonly failed?: string | null;
  readonly missing?: string;
  readonly orphans?: string;
};

const directories: string[] = [];

/** 引数で応えを選ぶ、代わりの `gh` / `pnpm` / `make` / `unzip`。 */
const STUB = `#!/usr/bin/env bash
name="$(basename "$0")"
echo "$name $*" >> "$STUB_DIR/calls"
case "$name $*" in
  *"workflows/e2e.yaml/runs"*) [ -z "$RUN_STATUS" ] || echo "7 $RUN_STATUS" ;;
  *"/jobs?"*) [ -z "$JOB" ] || echo "$JOB" ;;
  *"/artifacts?"*) cat "$STUB_DIR/artifacts.json" ;;
  *" names "* | *" ids "*) [ "$FAILED" != '!' ] || exit 1; echo "$FAILED" ;;
  *" missing "*) printf '%s\\n' "$MISSING" ;;
  *" orphans "*) printf '%s\\n' "$ORPHANS" ;;
esac
`;

/**
 * 撮り直しの 1 つの step を、代わりのコマンドで動かす。
 *
 * @param id - step の id
 * @param answers - 代わりのコマンドが返すもの
 * @param env - step に渡す環境変数
 * @returns 終了コード、書き出した出力、呼ばれたコマンド
 */
function runStep(id: string, answers: Answers = {}, env: Readonly<Record<string, string>> = {}) {
  const script = workflow.jobs.retake.steps.find((step) => step.id === id)?.run;

  if (script === undefined) {
    throw new Error(`step ${id} がありません`);
  }

  const directory = mkdtempSync(join(tmpdir(), "baseline-retake-"));
  directories.push(directory);
  mkdirSync(join(directory, "bin"));
  mkdirSync(join(directory, "work"));

  for (const name of ["gh", "pnpm", "make", "unzip"]) {
    writeFileSync(join(directory, "bin", name), STUB);
    chmodSync(join(directory, "bin", name), 0o755);
  }

  writeFileSync(join(directory, "calls"), "");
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

  const job = answers.job ?? null;
  const { status } = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", script],
    {
      cwd: join(directory, "work"),
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${join(directory, "bin")}:${process.env["PATH"] ?? ""}`,
        STUB_DIR: directory,
        GITHUB_OUTPUT: join(directory, "output"),
        GITHUB_REPOSITORY: "owner/name",
        HEAD_SHA: "head",
        RUN_ID: "7",
        STORIES: "true",
        MODE: "reported",
        RUN_STATUS: answers.runStatus ?? "completed",
        JOB: job === null ? "" : `${job.conclusion} ${job.startedAt}`,
        FAILED: answers.failed === null ? "!" : (answers.failed ?? ""),
        MISSING: answers.missing ?? "",
        ORPHANS: answers.orphans ?? "",
        ...env,
      },
    },
  );

  return {
    status,
    outputs: Object.fromEntries(
      readFileSync(join(directory, "output"), "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    ),
    calls: readFileSync(join(directory, "calls"), "utf8"),
  };
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("画面の報告を取る step", () => {
  const failedJob = { conclusion: "failure", startedAt: "2026-01-02T00:00:00Z" };
  const earlier = { id: 1, createdAt: "2026-01-01T00:10:00Z" };
  const latest = { id: 2, createdAt: "2026-01-02T00:10:00Z" };

  it("最後の試行が残した報告を取る", () => {
    const { status, outputs, calls } = runStep("screens", {
      job: failedJob,
      reports: [earlier, latest],
    });

    expect(status).toBe(0);
    expect(outputs).toMatchObject({ found: "true", unreported: "false" });
    expect(calls).toContain("actions/artifacts/2/zip");
  });

  it("最後の試行が成功していれば、前の試行の報告を取らない", () => {
    const { status, outputs, calls } = runStep("screens", {
      job: { ...failedJob, conclusion: "success" },
      reports: [earlier],
    });

    expect(status).toBe(0);
    expect(outputs).toEqual({
      found: "false",
      pending: "false",
      absent: "false",
      unreported: "false",
    });
    expect(calls).not.toContain("/zip");
  });

  it("最後の試行が報告を残さず落ちたら、報告が無いと伝える", () => {
    const { status, outputs, calls } = runStep("screens", { job: failedJob, reports: [earlier] });

    expect(status).toBe(0);
    expect(outputs).toMatchObject({ found: "false", unreported: "true" });
    expect(calls).not.toContain("/zip");
  });

  it.each([
    { runStatus: "in_progress", state: "pending" },
    { runStatus: "", state: "absent" },
  ])("E2E の実行の状態が「$runStatus」なら、$state と伝える", ({ runStatus, state }) => {
    const { status, outputs } = runStep("screens", { runStatus, job: failedJob });

    expect(status).toBe(0);
    expect(outputs).toMatchObject({ found: "false", unreported: "false", [state]: "true" });
  });

  it("e2e ジョブが見つからなければ失敗する", () => {
    expect(runStep("screens", { reports: [latest] }).status).toBe(1);
  });
});

describe.each([
  { id: "retake-stories", target: "vrt-update VRT_ONLY" },
  { id: "retake-screens", target: "e2e-update E2E_ONLY" },
])("$id", ({ id, target }) => {
  it("報告された対象と、基準画像の無い対象を撮る", () => {
    const { status, outputs, calls } = runStep(id, { failed: "b,a", missing: "c\na" });

    expect(status).toBe(0);
    expect(outputs).toEqual({ taken: "a,b,c" });
    expect(calls).toContain(`make ${target}=a,b,c`);
  });

  it("撮影対象を失った画像だけなら、撮らずに消す", () => {
    const { status, outputs, calls } = runStep(id, { orphans: "old.png" });

    expect(status).toBe(0);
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
    { state: "差分が無い", env: {}, reason: "撮り直す対象がありません。" },
    {
      state: "E2E が画像の外で落ちた",
      env: { SCREENS_UNCHANGED: "true" },
      reason: "撮り直しでは直りません。",
    },
    {
      state: "画面の報告が無い",
      env: { SCREENS_UNREPORTED: "true" },
      reason: "画面に差分があるかどうかは分かりません。",
    },
    {
      state: "E2E が終わっていない",
      env: { SCREENS_PENDING: "true" },
      reason: "画面は E2E がまだ判定していません。",
    },
  ])("撮ったものが無く、$state なら、その理由を残して失敗する", ({ env, reason }) => {
    const { status, outputs } = runStep(
      "retake",
      {},
      {
        STORY_IDS: "",
        SCREEN_IDS: "",
        SCREENS_PENDING: "",
        SCREENS_UNREPORTED: "",
        SCREENS_UNCHANGED: "",
        ...env,
      },
    );

    expect(status).toBe(1);
    expect(outputs["reason"]?.endsWith(reason)).toBe(true);
  });
});
