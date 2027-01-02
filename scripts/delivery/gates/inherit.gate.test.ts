import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { CI_WORKFLOW } from "../../lib/actions-runs";
import { SCOPING_JOB } from "../../lib/judged-base";
import {
  ANSWERING_JOB,
  INHERITED,
  inheritedMark,
  outOfScopeMark,
  REPEATED_JOBS,
} from "../inherit/checks";

type Step = {
  readonly id?: string;
  readonly name?: string;
  readonly if?: string;
  readonly run?: string;
  readonly uses?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly "continue-on-error"?: boolean;
};
type Job = {
  readonly name?: string;
  readonly uses?: string;
  readonly if?: string;
  readonly needs?: string | readonly string[];
  readonly strategy?: { readonly matrix?: Readonly<Record<string, readonly unknown[]>> };
  readonly outputs?: Readonly<Record<string, string>>;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly steps?: readonly Step[];
};
type Workflow = { readonly jobs: Readonly<Record<string, Job>> };

const read = (path: string): Workflow => parse(readFileSync(path, "utf8"));
const ci = read(CI_WORKFLOW);
const answering = ci.jobs[ANSWERING_JOB];
const scoping = ci.jobs[SCOPING_JOB];
const ids = INHERITED.map(({ id }) => id);
const BASE_SHA = "a".repeat(40);
const HEAD_SHA = "b".repeat(40);

/** 起動の条件を評価する。値の無い項目は、GitHub と同じく空文字列として比べる。 */
function starts(
  condition: string,
  values: Readonly<Record<string, string>>,
  isCancelled = false,
): boolean {
  const compared = condition
    .replace(/^\$\{\{ | \}\}$/g, "")
    .replace("!cancelled()", String(!isCancelled))
    .replace(
      /([\w.-]+) ([!=]=) '([^']*)'/g,
      (_, subject: string, operator: string, value: string) =>
        String(((values[subject] ?? "") === value) === (operator === "==")),
    );
  const settled = compared.replace(/\(([^()]*)\)/g, (_, inner: string) => String(holds(inner)));

  return holds(settled);
}

/** `true` と `false` を `&&` と `||` でつないだ式を読む。 */
function holds(expression: string): boolean {
  return expression.split(" || ").some((terms) =>
    terms.split(" && ").every((term) => {
      if (term !== "true" && term !== "false") throw new Error(`読めない項です: ${term}`);

      return term === "true";
    }),
  );
}

/** job の表示名から、その job を読む。`呼ぶ job / 呼ばれた job` なら呼ばれた側を読む。 */
function jobNamed(name: string): Job | undefined {
  const [caller = "", called] = name.replace(/ \(\d+\)$/, "").split(" / ");
  const job = ci.jobs[caller];
  if (called === undefined) return job;

  return read((job?.uses ?? "").replace(/^\.\//, "")).jobs[called];
}

describe("直前の commit からの引き継ぎ", () => {
  // ----- 直前の commit で確かめる検査 -----
  it.each(INHERITED)("$id が見る job は、同じ名前で実在する", ({ id, machines, verdict }) => {
    expect(ci.jobs[id]?.name).toBeUndefined();
    for (const name of [verdict, ...machines]) {
      expect(name.split(" / ")[0]).toBe(id);
      expect(jobNamed(name)?.steps).toBeDefined();
      expect(jobNamed(name)?.name).toBeUndefined();
    }
  });

  it.each(INHERITED)("$id が見る台は、検査する job の台の全部である", ({ machines }) => {
    const [first = ""] = machines;
    const base = first.replace(/ \(\d+\)$/, "");
    const matrix = jobNamed(first)?.strategy?.matrix;

    expect(machines).toEqual(
      matrix === undefined
        ? [base]
        : Object.values(matrix)
            .flat()
            .map((value) => `${base} (${value})`),
    );
  });

  it.each(INHERITED)("$id が見る step は、1 つずつあり、失敗を許さない", ({ machines, steps }) => {
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      const found = jobNamed(machines[0] ?? "")?.steps?.filter(({ name }) => name === step);

      expect(found).toHaveLength(1);
      expect(found?.[0]?.["continue-on-error"]).toBeUndefined();
    }
  });

  it("容量比較の証跡には、イベントの base SHA のビルドと容量比較の成功が必要", () => {
    const steps = ci.jobs["app-build"]?.steps;
    expect(steps?.find(({ id }) => id === "base-checkout")?.with?.["ref"]).toBe(
      `\${{ github.event.pull_request.base.sha }}`,
    );
    expect(steps?.find(({ name }) => name === "Compared the bundle with the base build")?.if).toBe(
      "steps.base-build.outcome == 'success' && steps.bundle-budget.outcome == 'success'",
    );
  });

  it.each([
    ["base と head の順に一致", `${BASE_SHA} ${HEAD_SHA}`, "matched=true\n", "decide\n"],
    ["base が不一致", `${HEAD_SHA} ${HEAD_SHA}`, "", ""],
    ["head が不一致", `${BASE_SHA} ${BASE_SHA}`, "", ""],
    ["親が読めない", "", "", ""],
  ])("合成コミットの親が %s なら証跡と判定の起動を区別する", (_, parents, marked, decided) => {
    const proof = scoping?.steps?.find(({ id }) => id === "judged-input")?.run;
    const decision = answering?.steps?.find(({ id }) => id === "decide")?.run;
    if (!proof || !decision) throw new Error("照合する step がありません");

    const shell = [
      'git() { test "$*" = "show -s --format=%P HEAD" && printf "%s\\n" "$PARENTS"; }',
      'node() { test "$*" = "scripts/delivery/inherit/index.ts" && printf "decide\\n"; }',
    ].join("\n");
    const directory = mkdtempSync(join(tmpdir(), "inherit-proof-"));
    const output = join(directory, "output");
    try {
      writeFileSync(output, "");
      const run = (step: string): string =>
        execFileSync("bash", ["-e", "-c", `${shell}\n${step}`], {
          encoding: "utf8",
          env: { ...process.env, BASE_SHA, HEAD_SHA, PARENTS: parents, GITHUB_OUTPUT: output },
        });

      run(proof);
      expect(readFileSync(output, "utf8")).toBe(marked);
      expect(run(decision)).toBe(decided);
    } finally {
      rmSync(directory, { recursive: true });
    }
  });

  it.each(INHERITED)("$id は、基準画像を取り込まない", ({ machines, verdict }) => {
    for (const name of [verdict, ...machines]) {
      for (const { uses, with: input } of jobNamed(name)?.steps ?? []) {
        expect(uses ?? "").not.toContain("setup-baselines");
        expect(input ?? {}).not.toHaveProperty("submodules");
      }
    }
  });

  it("落ちていてもよい job は、2 つの比較と ci-gate だけで、どれも実在する", () => {
    expect([...REPEATED_JOBS]).toEqual(["vrt", "e2e", "ci-gate"]);
    for (const id of REPEATED_JOBS) expect(ci.jobs).toHaveProperty(id);
  });

  // ----- 外から読むための印 -----
  it("差分が届かないと答えた検査ごとに、同じ答えで印の step を残す", () => {
    const scoped = INHERITED.filter(({ canBeOutOfScope }) => canBeOutOfScope).map(({ id }) => id);
    const marks = scoping?.steps?.filter(({ name }) => name?.startsWith(outOfScopeMark("")));

    expect(scoped).toEqual(ids.filter((id) => scoping?.outputs?.[id] !== undefined));
    expect(scoped).toEqual(["test", "dast"]);
    expect(marks?.map(({ name, if: condition }) => [name, condition])).toEqual(
      scoped.map((id) => [
        outOfScopeMark(id),
        `${(scoping?.outputs?.[id] ?? "").replace(/^\$\{\{ | \}\}$/g, "")} == 'false'`,
      ]),
    );
  });

  // ----- 答える job -----
  it("bot が既存の PR へ push したときだけ起動し、表示名は id のままである", () => {
    expect(answering?.if).toBe(
      "github.event.action == 'synchronize' && github.event.sender.type == 'Bot' && github.event.pull_request.head.repo.full_name == github.repository",
    );
    expect(answering?.needs).toBeUndefined();
    expect(answering?.name).toBeUndefined();
  });

  it("読む権限だけを持ち、依存を入れない", () => {
    expect(answering?.permissions).toEqual({
      contents: "read",
      actions: "read",
      checks: "read",
      statuses: "read",
    });
    expect(answering?.steps?.some(({ uses }) => uses?.includes("setup-deps"))).toBe(false);
  });

  it("検査ごとの答えを、同じ名前の出力にする", () => {
    const deciding = answering?.steps?.find(({ id }) => id === "decide");

    expect(deciding?.run).toContain("node scripts/delivery/inherit/index.ts");
    expect(deciding?.env).toEqual({
      BASE_SHA: `\${{ github.event.pull_request.base.sha }}`,
      GH_TOKEN: `\${{ secrets.GITHUB_TOKEN }}`,
      HEAD_SHA: `\${{ github.event.pull_request.head.sha }}`,
      PR_NUMBER: `\${{ github.event.pull_request.number }}`,
    });
    expect(answering?.outputs).toEqual(
      Object.fromEntries(ids.map((id) => [id, `\${{ steps.decide.outputs.${id} }}`])),
    );
  });

  it("引き継いだ検査ごとに、印の step を残す", () => {
    const marks = answering?.steps?.filter(({ name }) => name?.startsWith(inheritedMark("")));

    expect(marks?.map((step) => [step.name, step.if])).toEqual(
      ids.map((id) => [inheritedMark(id), `steps.decide.outputs.${id} == 'inherit'`]),
    );
  });

  // ----- 答えの読み方 -----
  it.each(ids)("%s の起動の条件は、static と引き継ぎの答えだけでできている", (id) => {
    const scoped = scoping?.outputs?.[id] !== undefined;
    const awaitsStatic = [ci.jobs[id]?.needs].flat().includes(SCOPING_JOB);

    expect(awaitsStatic).toBe(id !== "app-build");
    expect(ci.jobs[id]?.if).toBe(
      `\${{ ${[
        "!cancelled()",
        ...(awaitsStatic ? ["needs.static.result == 'success'"] : []),
        ...(scoped ? [`needs.static.outputs.${id} != 'false'`] : []),
        `(needs.inherit.result != 'success' || needs.inherit.outputs.${id} != 'inherit')`,
      ].join(" && ")} }}`,
    );
  });

  it.each(ids)("%s は、答える job が成功して引き継ぐと答えたときだけ降りる", (id) => {
    const condition = ci.jobs[id]?.if ?? "";
    const passed = { "needs.static.result": "success" };
    const answered = (result: string, answer: string): Readonly<Record<string, string>> => ({
      ...passed,
      "needs.inherit.result": result,
      [`needs.inherit.outputs.${id}`]: answer,
    });

    expect([ci.jobs[id]?.needs].flat()).toContain(ANSWERING_JOB);
    expect(starts(condition, answered("success", "inherit"))).toBe(false);
    for (const answer of ["run", "", "true"]) {
      expect([answer, starts(condition, answered("success", answer))]).toEqual([answer, true]);
    }
    for (const result of ["skipped", "failure", "cancelled"]) {
      expect([result, starts(condition, answered(result, ""))]).toEqual([result, true]);
      expect([result, starts(condition, answered(result, "inherit"))]).toEqual([result, true]);
    }
    expect(starts(condition, answered("skipped", ""), true)).toBe(false);
  });

  it("引き継ぐ検査を待つ job は、答える job が降りても、つられて降りない", () => {
    const waiting = Object.entries(ci.jobs).filter(([id, { needs }]) => {
      const awaited = [needs].flat();

      return !ids.includes(id) && ids.some((each) => awaited.includes(each));
    });

    expect(waiting).not.toEqual([]);
    for (const [id, { if: condition }] of waiting) {
      expect([id, condition]).toEqual([
        id,
        expect.stringMatching(/^(\$\{\{\s+)?(!cancelled\(\)\s+&& |always\(\)$)/),
      ]);
    }
  });

  it("ほかの job は、引き継ぎの答えを読まない", () => {
    const reading = Object.entries(ci.jobs).filter(([, { if: condition }]) =>
      condition?.includes("needs.inherit"),
    );

    expect(reading.map(([id]) => id).toSorted()).toEqual(ids.toSorted());
  });
});
