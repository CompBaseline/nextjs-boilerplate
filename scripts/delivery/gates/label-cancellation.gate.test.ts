import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = {
  id?: string;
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
  outputs?: Record<string, string>;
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

describe("Lighthouse の見送り", () => {
  const jobs = labelled.find(({ file }) => file === "lighthouse.yaml")?.workflow.jobs;
  const steps = jobs?.["lighthouse"]?.steps ?? [];
  const note = steps.find(({ id }) => id === "standdown");
  const post = steps.find((step) => step.if?.includes("steps.standdown.outcome"));

  /** 本文を書く step を動かし、書いた内容を返す。 */
  function compose(reason: string) {
    const root = mkdtempSync(join(tmpdir(), "lighthouse-standdown-"));
    const body = join(root, "body.md");
    const { status } = spawnSync(
      "bash",
      ["-e", "-c", (note?.run ?? "exit 99").replaceAll("/tmp/lighthouse-standdown.md", body)],
      { env: { ...process.env, REASON: reason } },
    );

    return { status, body: readFileSync(body, "utf8") };
  }

  it("計測しないと決めた pull request だけで、本文を書く", () => {
    expect(note?.if).toBe(
      `\${{ !cancelled() && github.event_name == 'pull_request' && needs.plan.result == 'success' && needs.plan.outputs.run != 'true' }}`,
    );
    expect(note?.env).toEqual({ REASON: `\${{ needs.plan.outputs.skip-reason }}` });
  });

  it("理由は、差分が届かない、入力が既に通っている、後回しの順に決める", () => {
    expect(jobs?.["plan"]?.outputs?.["skip-reason"]).toBe(
      `\${{ steps.scope.outputs.relevant != 'true' && 'unreachable' || steps.gate.outputs.decision == 'skip' && 'verified' || 'deferred' }}`,
    );
  });

  it.each([
    ["unreachable", "差分は、計測する画面に届きません"],
    ["verified", "前に予算を通っています"],
    ["deferred", "`run-lighthouse` ラベル"],
  ])("%s のときは、計測していないことを先に伝え、その理由を続ける", (reason, expected) => {
    const { status, body } = compose(reason);

    expect(status).toBe(0);
    expect(body).toMatch(/^この push では、Core Web Vitals を計測していません。/);
    expect(body).toContain("直ったことを示すものではありません");
    expect(body).toContain(expected);
  });

  it("知らない理由では落ちる", () => {
    expect(compose("").status).toBe(1);
  });

  it("理由を決める条件は、計測しないと決める条件と揃っている", () => {
    expect(jobs?.["plan"]?.outputs?.["run"]).toBe(
      `\${{ steps.scope.outputs.relevant == 'true' && steps.gate.outputs.decision != 'skip' && (steps.cadence.outputs.run == 'true' || steps.trigger.outputs.kind == 'force') }}`,
    );
  });

  it("計測する job が飛ばされても、まとめる job は始まる", () => {
    expect(jobs?.["lighthouse"]?.if).toBe(
      `\${{ !cancelled() && needs.lighthouse-shard.result != 'cancelled' }}`,
    );
  });

  it.each([
    ["同じなら、投稿してよいと答える", "abc", "current=true\n"],
    ["新しい commit へ進んでいたら、投稿してよいと答えない", "def", ""],
  ])("PR の head が%s", (_, current, expected) => {
    const root = mkdtempSync(join(tmpdir(), "lighthouse-head-"));
    const output = join(root, "output");

    writeFileSync(output, "");
    writeFileSync(
      join(root, "gh"),
      `#!/bin/bash\n[ "$*" = "api repos/owner/name/pulls/42 --jq .head.sha" ] || exit 1\necho ${current}\n`,
      { mode: 0o755 },
    );
    const { status } = spawnSync(
      "bash",
      ["-e", "-c", steps.find(({ id }) => id === "head")?.run ?? "exit 99"],
      {
        env: {
          ...process.env,
          PATH: `${root}:${process.env["PATH"]}`,
          GITHUB_OUTPUT: output,
          GITHUB_REPOSITORY: "owner/name",
          PR_NUMBER: "42",
          HEAD_SHA: "abc",
        },
      },
    );

    expect(status).toBe(0);
    expect(readFileSync(output, "utf8")).toBe(expected);
  });

  it("照らすのは、この run を起こした PR の番号と先頭の commit", () => {
    expect(steps.find(({ id }) => id === "head")?.env).toMatchObject({
      PR_NUMBER: `\${{ github.event.pull_request.number }}`,
      HEAD_SHA: `\${{ github.event.pull_request.head.sha }}`,
    });
  });

  it("計測の結果と同じコメントを、新しくは作らずに置き換える", () => {
    const measured = steps.find((step) => step.if?.includes("steps.table.outcome"));

    expect(measured?.if).toBe(
      `\${{ !cancelled() && steps.head.outputs.current == 'true' && steps.table.outcome == 'success' }}`,
    );
    expect(post?.if).toBe(
      `\${{ !cancelled() && steps.head.outputs.current == 'true' && steps.standdown.outcome == 'success' }}`,
    );
    expect(post?.uses).toBe("./.github/actions/upsert-pr-comment");
    expect(post?.with).toMatchObject({
      marker: measured?.with?.["marker"],
      status: "success",
      "body-file": "/tmp/lighthouse-standdown.md",
    });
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
        GITHUB_RUN_ATTEMPT: "1",
        EVENT_NAME: "pull_request",
        EVENT_ACTION: "synchronize",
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
      EVENT_ACTION: `\${{ github.event.action }}`,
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

  describe.each([
    ["再実行", { GITHUB_RUN_ATTEMPT: "2" }],
    ["ラベルで始まった実行", { EVENT_ACTION: "labeled" }],
    ["開き直しで始まった実行", { EVENT_ACTION: "reopened" }],
  ])("%s", (_started, again) => {
    /** いまのラベルは空で、履歴だけを返す `gh`。`--jq` の式は本物の `jq` で当てる。 */
    const history = (...events: readonly (readonly [string, string])[]): string => {
      const page = JSON.stringify(events.map(([event, name]) => ({ event, label: { name } })));
      return `[[ "$*" == *"repos/owner/repo/issues/7/labels"* ]] && exit 0
[[ "$*" == *"repos/owner/repo/issues/7/events"* && "$*" == *--paginate* ]] || exit 1
jq -r "\${@: -1}" <<< '${page}'`;
    };

    it.each([
      [
        "外されたラベル",
        [
          ["labeled", "run-a11y"],
          ["unlabeled", "run-a11y"],
        ],
      ],
      ["大文字と小文字の違うラベル", [["labeled", "Run-A11y"]]],
    ] as const)("履歴にある%sでも走らせる", (_, events) => {
      expect(decide(history(...events), again)).toEqual({ status: 0, run: "true" });
    });

    it("後から名前の変わったラベルも、起動したときの名前で走らせる", () => {
      const env = { ...again, EVENT_LABELS: '["run-a11y"]' };

      expect(decide(history(["labeled", "axe"]), env)).toEqual({ status: 0, run: "true" });
    });

    it.each([
      ["ほかのラベル", [["labeled", "run-a11y-later"]]],
      ["付いた記録の無いラベル", [["unlabeled", "run-a11y"]]],
      ["ラベルでない記録", [["renamed", "run-a11y"]]],
    ] as const)("履歴に%sしか無ければ見送る", (_, events) => {
      expect(decide(history(...events), again)).toEqual({ status: 0, run: "false" });
    });

    it("履歴を読めなければ、見送りの緑にせず落ちる", () => {
      const gh = `[[ "$*" == *"/labels"* ]] && exit 0
echo run-a11y; exit 1`;

      expect(decide(gh, again)).toEqual({ status: 1, run: undefined });
    });
  });

  it("push の初回は、外されたラベルでは走らせない", () => {
    const gh = `[[ "$*" == *"/events"* ]] && echo run-a11y
exit 0`;

    expect(decide(gh)).toEqual({ status: 0, run: "false" });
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
