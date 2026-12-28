import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = {
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
};

type Job = {
  name?: string;
  if?: string;
  permissions?: Record<string, string>;
  steps?: Step[];
};

type Workflow = {
  on: { pull_request?: { types?: string[] } | null };
  concurrency?: { group?: string; "cancel-in-progress"?: string | boolean };
  jobs: Record<string, Job>;
};

const WORKFLOWS = ".github/workflows";
const ACTION = "./.github/actions/check-trigger";

/** ラベルでも起動し、付いたラベルで重い検査を始めるかを決める workflow。 */
const labelled = readdirSync(WORKFLOWS)
  .filter((file) => file.endsWith(".yaml"))
  .map((file) => ({
    file,
    workflow: parse(readFileSync(join(WORKFLOWS, file), "utf8")) as Workflow,
  }))
  .filter(({ workflow }) => workflow.on.pull_request?.types?.includes("labeled"))
  .flatMap(({ file, workflow }) =>
    Object.values(workflow.jobs).flatMap((job) =>
      (job.steps ?? [])
        .filter((step) => step.uses === ACTION && step.with?.["label"] !== undefined)
        .map((step) => ({ file, workflow, job, inputs: step.with ?? {} })),
    ),
  );

describe("ラベルで起動する検査の取り消し", () => {
  it("Accessibility と Lighthouse の両方を対象に含む", () => {
    expect(labelled.map(({ file }) => file)).toEqual(
      expect.arrayContaining(["a11y.yaml", "lighthouse.yaml"]),
    );
  });

  it.each(labelled)(
    "$file は、検査を求めるラベル以外では、走っている実行を取り消さない",
    ({ workflow, inputs }) => {
      expect(workflow.concurrency).toEqual({
        group: `\${{ github.workflow }}-\${{ github.ref }}`,
        "cancel-in-progress": `\${{ github.event.action != 'labeled' || github.event.label.name == '${inputs["label"]}' }}`,
      });
    },
  );

  it.each(labelled)("$file は、判断する job をどのラベルでも飛ばさない", ({ job, inputs }) => {
    expect(job.if).toBeUndefined();
    expect(inputs["github-token"]).toBe(`\${{ secrets.GITHUB_TOKEN }}`);
    expect(job.permissions?.["pull-requests"]).toBe("read");
  });

  it("必須の a11y は、名前も条件も変えずに、いつも報告する", () => {
    const job = labelled.find(({ file }) => file === "a11y.yaml")?.workflow.jobs["a11y"];

    expect(job).toBeDefined();
    expect(job?.name).toBeUndefined();
    expect(job?.if).toBeUndefined();
  });
});

describe("Lighthouse の集約", () => {
  it("計測するかを判断する job が失敗したら、緑にしない", () => {
    const job = labelled.find(({ file }) => file === "lighthouse.yaml")?.workflow.jobs[
      "lighthouse"
    ];
    const verdict = job?.steps?.find((step) => step.run === "exit 1");

    expect(verdict?.if).toMatch(
      /^\$\{\{ !cancelled\(\) && \(needs\.plan\.result != 'success' \|\| /,
    );
  });
});

describe("check-trigger", () => {
  const action = parse(readFileSync(".github/actions/check-trigger/action.yaml", "utf8")) as {
    runs: { steps: Step[] };
  };

  /** `gh` を、決めた応答を返す偽物に差し替えて判断を動かす。 */
  function decide(gh: string, env: Record<string, string> = {}) {
    const root = mkdtempSync(join(tmpdir(), "check-trigger-"));
    const output = join(root, "output");

    writeFileSync(output, "");
    writeFileSync(join(root, "gh"), `#!/bin/bash\n${gh}\n`, { mode: 0o755 });

    const { status } = spawnSync("bash", ["-c", action.runs.steps[0]?.run ?? "exit 99"], {
      env: {
        ...process.env,
        PATH: `${root}:${process.env["PATH"]}`,
        GITHUB_OUTPUT: output,
        GITHUB_REPOSITORY: "owner/repo",
        EVENT_NAME: "pull_request",
        BASE_REF: "release/v1.0.0",
        PR_NUMBER: "7",
        EVENT_LABELS: "[]",
        LABEL: "run-a11y",
        GH_TOKEN: "token",
        ...env,
      },
    });

    return { status, run: /^run=(.*)$/m.exec(readFileSync(output, "utf8"))?.[1] };
  }

  // ----- 正常系 -----
  it("読む PR と token を、起動した PR と渡された入力から取る", () => {
    expect(action.runs.steps[0]?.env).toMatchObject({
      LABEL: `\${{ inputs.label }}`,
      GH_TOKEN: `\${{ inputs.github-token }}`,
      PR_NUMBER: `\${{ github.event.pull_request.number }}`,
      EVENT_LABELS: `\${{ toJSON(github.event.pull_request.labels.*.name) }}`,
    });
  });

  it("いま付いているラベルを PR から最後のページまで読み、求めるラベルがあれば走らせる", () => {
    const gh = `[[ "$*" == *"repos/owner/repo/issues/7/labels"* ]] || exit 1
echo chore
[[ "$*" == *--paginate* ]] && echo run-a11y
exit 0`;

    expect(decide(gh)).toEqual({ status: 0, run: "true" });
  });

  it("取り消しの条件と同じく、ラベルの大文字と小文字を区別しない", () => {
    expect(decide("echo Run-A11y")).toEqual({ status: 0, run: "true" });
  });

  it("起動したときに付いていたラベルなら、外された後でも走らせる", () => {
    const env = { EVENT_LABELS: JSON.stringify(["chore", "Run-A11y"]) };

    expect(decide("exit 0", env)).toEqual({ status: 0, run: "true" });
  });

  it.each([
    ["ほかのラベルだけ", ["chore"]],
    ["名前の一部だけが同じ", ["run-a11y-later"]],
  ])("起動したときのラベルが%sなら見送る", (_, labels) => {
    expect(decide("exit 0", { EVENT_LABELS: JSON.stringify(labels) })).toEqual({
      status: 0,
      run: "false",
    });
  });

  it.each([
    ["ラベルが無い", ""],
    ["ほかのラベルだけ", "chore"],
    ["名前の一部だけが同じ", "run-a11y-later"],
  ])("%sなら見送る", (_, labels) => {
    expect(decide(`echo '${labels}'`)).toEqual({ status: 0, run: "false" });
  });

  it.each([
    ["PR でない実行", { EVENT_NAME: "schedule" }, "true"],
    ["昇格の PR", { BASE_REF: "develop" }, "true"],
    ["ラベルを渡さない呼び出し", { LABEL: "", GH_TOKEN: "" }, "false"],
  ])("%sは、ラベルを読まずに決める", (_, env, run) => {
    expect(decide("exit 1", env)).toEqual({ status: 0, run });
  });

  // ----- 異常系 -----
  it("ラベルを読めなければ、見送りの緑にせず落ちる", () => {
    expect(decide("exit 1")).toEqual({ status: 1, run: undefined });
  });

  it("起動したときのラベルを読めなければ、見送りの緑にせず落ちる", () => {
    const { status, run } = decide("exit 0", { EVENT_LABELS: "x" });

    expect(status).not.toBe(0);
    expect(run).toBeUndefined();
  });

  it("ラベルを渡して token を渡さなければ落ちる", () => {
    expect(decide("echo run-a11y", { GH_TOKEN: "" })).toEqual({ status: 1, run: undefined });
  });
});
