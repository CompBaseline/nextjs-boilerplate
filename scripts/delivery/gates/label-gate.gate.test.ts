import { spawnSync } from "node:child_process"; // boilerplate-only:line
import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { MEASUREMENTS } from "../../ci-gate/measurements";
import { MEASUREMENT_DEADLINE } from "../../ci-gate/pace";
import { stripMarkers } from "../../setup/lib/markers"; // boilerplate-only:line

type Step = {
  readonly name?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly with?: Readonly<Record<string, string>>;
};
type Job = {
  readonly if?: string;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly "timeout-minutes"?: number;
  readonly steps: readonly Step[];
};
type Workflow = {
  readonly on: { readonly pull_request?: { readonly types?: readonly string[] } | null };
  readonly concurrency?: Readonly<Record<string, unknown>>;
  readonly jobs: Readonly<Record<string, Job>>;
};

type Rule = {
  readonly parameters?: {
    readonly required_status_checks?: readonly { readonly context: string }[];
  };
};

const source = readFileSync(".github/workflows/label-gate.yaml", "utf8");
const workflow = parse(source) as Workflow;

/** 計測を待つ形の workflow。 */
// boilerplate-only:replace-begin
const waiting = parse(stripMarkers(source, "boilerplate-only").content) as Workflow;
// boilerplate-only:replace-with
// = const waiting = workflow;
// boilerplate-only:replace-end

function gate(from: Workflow): Job {
  const job = from.jobs["label-gate"];
  if (job === undefined) throw new Error("job label-gate がありません");
  return job;
}

describe("label-gate.yaml", () => {
  // boilerplate-only:begin
  it("ここでは、待たずに通り、ほかの実行を読む権限を持たない", () => {
    const command = gate(workflow).steps.at(-1)?.run ?? "exit 1";

    expect(gate(workflow).permissions).toEqual({ contents: "read" });
    expect(spawnSync("bash", ["-c", command]).status).toBe(0);
  });

  // boilerplate-only:end
  it("push とラベルのどれでも起動し、起動したら必ず走る", () => {
    expect(waiting.on).toEqual({
      pull_request: { types: ["opened", "synchronize", "reopened", "labeled"] },
    });
    expect(Object.keys(waiting.jobs)).toEqual(["label-gate"]);
    expect(gate(waiting).if).toBeUndefined();
  });

  it("PR ごとに、新しい起動が古い起動に代わる", () => {
    expect(waiting.concurrency).toEqual({
      group: `\${{ github.workflow }}-\${{ github.ref }}`,
      "cancel-in-progress": true,
    });
  });

  it("書き込みの権限を持たない", () => {
    expect(gate(waiting).permissions).toEqual({
      contents: "read",
      actions: "read",
      checks: "read",
      "pull-requests": "read",
    });
  });

  it("最後の step で、失敗をそのまま伝え、PR の head と番号を渡す", () => {
    expect(gate(waiting).steps.at(-1)).toEqual({
      name: expect.any(String),
      env: {
        GH_TOKEN: `\${{ secrets.GITHUB_TOKEN }}`,
        PR_NUMBER: `\${{ github.event.pull_request.number }}`,
        HEAD_SHA: `\${{ github.event.pull_request.head.sha }}`,
        HEAD_BRANCH: `\${{ github.event.pull_request.head.ref }}`,
      },
      run: "node scripts/ci-gate/index.ts --labels",
    });
  });

  it("gate を動かす前に、固定した Node を用意する", () => {
    expect(gate(waiting).steps.at(-2)).toMatchObject({
      uses: "./.github/actions/setup-mise",
      with: { tools: "core:node" },
    });
  });

  it("job の上限が、script の期限より長い", () => {
    expect(gate(waiting)["timeout-minutes"]).toBeGreaterThan(MEASUREMENT_DEADLINE / 60_000);
  });
});

describe("保護された branch の宣言", () => {
  it.each(["develop", "hotfix", "production", "release", "staging"])(
    "%s は、3 つの検査を必須にする",
    (name) => {
      const { rules } = JSON.parse(
        readFileSync(`.github/settings/rulesets/${name}.json`, "utf8"),
      ) as { readonly rules: readonly Rule[] };
      const required = rules.flatMap(({ parameters }) => parameters?.required_status_checks ?? []);

      expect(required.map(({ context }) => context)).toEqual([
        "ci-gate",
        "label-gate",
        "baseline-approval",
      ]);
    },
  );
});

describe("待つ計測", () => {
  it.each([...MEASUREMENTS])("%s を付けると、%s が起動して計測を決める", (label, file) => {
    const measuring = parse(readFileSync(file, "utf8")) as Workflow;
    const triggers = Object.values(measuring.jobs)
      .flatMap(({ steps = [] }) => steps)
      .filter(({ uses }) => uses === "./.github/actions/check-trigger");

    expect(measuring.on.pull_request?.types).toEqual(
      expect.arrayContaining(["opened", "synchronize", "reopened", "labeled"]),
    );
    expect(triggers.map((trigger) => trigger.with?.["label"])).toEqual([label]);
  });

  it("ラベルで計測を始める workflow の全部を待つ", () => {
    const labelled = readdirSync(".github/workflows")
      .filter((name) => name.endsWith(".yaml"))
      .map((name) => `.github/workflows/${name}`)
      .filter((file) => {
        const text = readFileSync(file, "utf8");
        const { on } = parse(text) as Workflow;
        return (
          (on.pull_request?.types ?? []).includes("labeled") &&
          text.includes("./.github/actions/check-trigger")
        );
      });

    expect(labelled.toSorted()).toEqual([...MEASUREMENTS.values()].toSorted());
  });
});
