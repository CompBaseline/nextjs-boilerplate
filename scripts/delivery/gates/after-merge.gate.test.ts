import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { CI_WORKFLOW } from "../../lib/actions-runs";
import { COMPARISONS } from "../after-merge/comparisons";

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
  readonly strategy?: { readonly matrix?: Readonly<Record<string, readonly unknown[]>> };
  readonly outputs?: Readonly<Record<string, string>>;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly steps?: readonly Step[];
};
type Workflow = {
  readonly on: Readonly<Record<string, unknown>>;
  readonly concurrency: { readonly group: string; readonly "cancel-in-progress": unknown };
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

  return read(uses.replace(/^\.\//, "")).jobs[id.replace(/ \(\d+\)$/, "")];
}

describe("merge の後の実行", () => {
  // ----- 判定が見る PR の検査 -----
  it.each(COMPARISONS)(
    "$name が見る job は、ci.yaml から呼ぶ job に、同じ名前である",
    (comparison) => {
      for (const name of [comparison.verdict, ...comparison.machines]) {
        const [caller = ""] = name.split(" / ");

        expect(calledJob(name)?.steps).toBeDefined();
        expect(calledJob(name)?.name).toBeUndefined();
        expect(ci.jobs[caller]?.name).toBeUndefined();
        expect(ci.jobs[caller]?.strategy).toBeUndefined();
      }
    },
  );

  it.each(COMPARISONS)("$name が見る台は、比べる job の台の全部である", ({ machines }) => {
    const [first = ""] = machines;
    const matrix = calledJob(first)?.strategy?.matrix;
    const base = first.replace(/ \(\d+\)$/, "");

    expect(Object.keys(matrix ?? {}).length).toBeLessThanOrEqual(1);
    expect(machines).toEqual(
      matrix === undefined
        ? [base]
        : Object.values(matrix)
            .flat()
            .map((value) => `${base} (${value})`),
    );
  });

  it.each(COMPARISONS)(
    "$name が見る step は、比べる job に 1 つだけある",
    ({ machines, steps }) => {
      for (const name of machines) {
        for (const step of steps) {
          expect(calledJob(name)?.steps?.filter((each) => each.name === step)).toHaveLength(1);
        }
      }
    },
  );

  it("VRT の印は、比べて通ったときだけ付く", () => {
    const { steps: [step] = [], machines = [] } =
      COMPARISONS.find(({ name }) => name === "vrt") ?? {};
    const mark = calledJob(machines[0] ?? "")?.steps?.find(({ name }) => name === step);

    expect(mark?.if).toBe(
      "steps.vrt.outputs.compared == 'true' && steps.vrt.outputs.status == 'success'",
    );
  });

  // ----- 答えの読み方 -----
  it("判定の job は、検査ごとの答えを出力にする", () => {
    const { outputs, steps } = afterMerge.jobs["decide"] ?? {};

    expect(steps?.find(({ id }) => id === "decide")?.run).toBe(
      "node scripts/delivery/after-merge/index.ts",
    );
    expect(outputs).toEqual(
      Object.fromEntries(
        COMPARISONS.map(({ name }) => [name, `\${{ steps.decide.outputs.${name} }}`]),
      ),
    );
    expect(CALLS.map(({ answer }) => answer)).toEqual(COMPARISONS.map(({ name }) => name));
  });

  it("保護ブランチへの push だけで起動する", () => {
    expect(afterMerge.on).toEqual({
      push: { branches: ["production", "staging", "develop", "release/**"] },
    });
  });

  it.each(CALLS)("$job は、判定が成功して省くと答えたときだけ降りる", (call) => {
    const job = afterMerge.jobs[call.job];

    expect(job?.uses).toBe(`./.github/workflows/${call.called}.yaml`);
    expect(job?.needs).toBe("decide");
    expect(job?.if).toBe(
      `\${{ !cancelled() && (needs.decide.result != 'success' || needs.decide.outputs.${call.answer} != 'skip') }}`,
    );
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
    const { on } = workflow(called);

    expect(on).not.toHaveProperty("push");
    expect(on).toHaveProperty("workflow_call");
    expect(on["schedule"]).toEqual([{ cron: "0 18 * * *" }]);
  });

  it.each(CALLS)("$called の日次と、ほかの実行は、互いを取り消さない", ({ called }) => {
    const { concurrency } = workflow(called);
    const daily = `\${{ github.event_name == 'schedule' && '-daily' || '' }}`;

    expect(concurrency).toEqual({
      group: `${called}${daily}-\${{ github.ref }}`,
      "cancel-in-progress": true,
    });
  });

  it("日次の VRT Guard は、入力が前と同じでも比べる", () => {
    const comparing = workflow("vrt-guard").jobs["guard"]?.steps?.find(({ id }) => id === "vrt");

    expect(comparing?.env).toEqual({
      VRT_FORCE: `\${{ github.event_name == 'schedule' && '1' || '' }}`,
    });
  });
});
