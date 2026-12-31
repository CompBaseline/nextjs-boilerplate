import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { COMPARISONS } from "./after-merge/comparisons";
import { CI_WORKFLOW } from "./after-merge/decide";

type Step = {
  readonly id?: string;
  readonly name?: string;
  readonly if?: string;
  readonly run?: string;
  readonly env?: Readonly<Record<string, string>>;
};
type Job = {
  readonly name?: string;
  readonly uses?: string;
  readonly if?: string;
  readonly needs?: string;
  readonly strategy?: unknown;
  readonly outputs?: Readonly<Record<string, string>>;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly steps?: readonly Step[];
};
type Workflow = {
  readonly on: Readonly<Record<string, unknown>>;
  readonly concurrency: { readonly group: string };
  readonly jobs: Readonly<Record<string, Job>>;
};

const read = (path: string): Workflow => parse(readFileSync(path, "utf8"));
const workflow = (name: string): Workflow => read(`.github/workflows/${name}.yaml`);

const afterMerge = workflow("after-merge");
const ci = read(CI_WORKFLOW);
/** 答えの名前と、それを読む job、呼ぶ workflow。 */
const CALLS = [
  { answer: "e2e", job: "e2e", called: "e2e" },
  { answer: "vrt", job: "vrt-guard", called: "vrt-guard" },
];

/** `呼ぶ job / 呼ばれた job` の名前から、呼ばれた job を読む。 */
function calledJob(name: string): Job | undefined {
  const [caller = "", id = ""] = name.split(" / ");
  const uses = ci.jobs[caller]?.uses ?? "";

  return read(uses.replace(/^\.\//, "")).jobs[id.replace(/ \($/, "")];
}

describe("merge の後の実行", () => {
  // ----- 判定が見る PR の検査 -----
  it.each(COMPARISONS)("$name が見る job は、ci.yaml が呼ぶ job にある", (comparison) => {
    const verdict = calledJob(comparison.verdict);
    const comparing = calledJob(comparison.comparing);

    expect(verdict?.steps).toBeDefined();
    expect(verdict?.name).toBeUndefined();
    expect(comparing?.name).toBeUndefined();
    expect(comparing?.steps?.filter(({ name }) => name === comparison.step)).toHaveLength(1);
    expect(comparing?.strategy !== undefined).toBe(comparison.comparing.endsWith(" ("));
  });

  it("VRT の印は、比べて通ったときだけ付く", () => {
    const { step, comparing } = COMPARISONS.find(({ name }) => name === "vrt") ?? {};
    const mark = calledJob(comparing ?? "")?.steps?.find(({ name }) => name === step);

    expect(mark?.if).toBe(
      "steps.vrt.outputs.gate == 'run' && steps.vrt.outputs.status == 'success'",
    );
  });

  // ----- 答えの読み方 -----
  it("判定の job は、検査ごとの答えを出力にする", () => {
    const { outputs, steps } = afterMerge.jobs["decide"] ?? {};

    expect(steps?.find(({ id }) => id === "decide")?.run).toBe("node scripts/after-merge/index.ts");
    expect(outputs).toEqual(
      Object.fromEntries(
        COMPARISONS.map(({ name }) => [name, `\${{ steps.decide.outputs.${name} }}`]),
      ),
    );
    expect(CALLS.map(({ answer }) => answer)).toEqual(COMPARISONS.map(({ name }) => name));
  });

  it.each(CALLS)("$job は、省くと答えたときだけ降り、答えが無ければ走る", (call) => {
    const job = afterMerge.jobs[call.job];

    expect(job?.uses).toBe(`./.github/workflows/${call.called}.yaml`);
    expect(job?.needs).toBe("decide");
    expect(job?.if).toBe(`\${{ !cancelled() && needs.decide.outputs.${call.answer} != 'skip' }}`);
  });

  it("判定の job は、読む権限だけを持つ", () => {
    expect(Object.values(afterMerge.jobs["decide"]?.permissions ?? {})).toEqual([
      "read",
      "read",
      "read",
    ]);
  });

  // ----- 呼ばれる側 -----
  it.each(CALLS)("$called は push では起動せず、1 日 1 回は走る", ({ called }) => {
    const { on, concurrency } = workflow(called);

    expect(on).not.toHaveProperty("push");
    expect(on).toHaveProperty("workflow_call");
    expect(on["schedule"]).toHaveLength(1);
    expect(concurrency.group).toBe(`${called}-\${{ github.ref }}`);
  });

  it("日次の VRT Guard は、入力が前と同じでも比べる", () => {
    const comparing = workflow("vrt-guard").jobs["guard"]?.steps?.find(({ id }) => id === "vrt");

    expect(comparing?.env).toEqual({
      VRT_FORCE: `\${{ github.event_name == 'schedule' && '1' || '' }}`,
    });
  });
});
