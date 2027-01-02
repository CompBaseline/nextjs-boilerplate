import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = { id?: string; run?: string };

/** `scripts/verification/test-report` が読み書きを許すのは作業ツリーと `/tmp` だけなので、`os.tmpdir()` は使わない。 */
const TEMPORARY = "/tmp/e2e-comment-";
const COMMENT_LIMIT = 14_000;

const suites: readonly string[] = parse(readFileSync(".github/workflows/e2e.yaml", "utf8")).jobs
  .suites.strategy.matrix.suite;
const steps: readonly Step[] = parse(readFileSync(".github/workflows/e2e-suite.yaml", "utf8")).jobs
  .run.steps;
const run = steps.find((step) => step.id === "e2e")?.run ?? "";
/** 段の名前と、その報告のファイル名。 */
const suiteStages = [...run.matchAll(/^ {4}stage (\S+) tmp\/e2e\/(\S+)/gm)].map(
  ([, name, report]) => ({
    name: String(name),
    report: String(report),
  }),
);

const stages = suiteStages.filter(({ name }) =>
  ["journeys", "maintenance", "metadata"].includes(name),
);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** 失敗を `count` 件持つ Playwright のレポート。 */
function reportOf(stage: string, count: number, lengthOf: (index: number) => number): string {
  const specs = Array.from({ length: count }, (_, index) => ({
    title: `${stage} ${index}`,
    file: "a.spec.ts",
    ok: false,
    tests: [
      {
        status: "unexpected",
        results: [{ status: "failed", error: { message: "z".repeat(lengthOf(index)) } }],
      },
    ],
  }));

  return JSON.stringify({
    stats: { unexpected: count },
    suites: [{ title: "a", file: "a.spec.ts", specs }],
  });
}

/** step を動かし、コメントの本文になるファイルと、後の step が読む判定を返す。段の本体は、落ちた数だけを決めて置き換える。 */
function commentOf(
  failures: Readonly<Record<string, number>>,
  script = run,
  lengthOf = (_index: number) => 3_000,
  suite = "journey",
) {
  const root = mkdtempSync(TEMPORARY);
  const bin = join(root, "bin");
  const reports = join(root, "reports");
  const stub = (name: string, body: string) =>
    writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });

  roots.push(root);
  mkdirSync(bin);
  mkdirSync(reports);
  const selectedStages =
    suite === "journey" ? stages : suiteStages.filter(({ name }) => name === suite);
  for (const { name, report } of selectedStages) {
    writeFileSync(join(reports, report), reportOf(name, failures[name] ?? 0, lengthOf));
  }
  const failing = selectedStages
    .filter(({ name }) => (failures[name] ?? 0) > 0)
    .map(({ name }) => (name === "journeys" || name === "visual-a11y" ? "e2e" : `e2e-${name}`));
  stub("make", `case " ${failing.join(" ")} " in *" $1 "*) exit 1 ;; esac`);
  stub(
    "pnpm",
    [
      `echo "\${!#}" >> "${join(root, "budgets")}"`,
      "shift 2",
      `"${resolve("node_modules/.bin/tsx")}" "$@"`,
      "code=$?",
      `echo "$code" >> "${join(root, "codes")}"`,
      'exit "$code"',
    ].join("\n"),
  );
  writeFileSync(join(root, "codes"), "");
  writeFileSync(join(root, "budgets"), "");

  const { status } = spawnSync(
    "bash",
    [
      "--noprofile",
      "--norc",
      "-eo",
      "pipefail",
      "-c",
      script.replaceAll("/tmp/", `${root}/`).replaceAll(" tmp/e2e/", ` ${reports}/`),
    ],
    {
      encoding: "utf8",
      env: {
        NODE_ENV: "test",
        SUITE: suite,
        PATH: `${bin}:${dirname(process.execPath)}:${process.env["PATH"]}`,
        HOME: root,
        GITHUB_OUTPUT: join(root, "output"),
      },
    },
  );
  expect(status).toBe(0);

  return {
    body: readFileSync(join(root, "e2e-failed.log"), "utf8"),
    budgets: [...readFileSync(join(root, "budgets"), "utf8").matchAll(/^--budget=(.+)$/gm)].map(
      ([, budget]) => Number(budget),
    ),
    codes: readFileSync(join(root, "codes"), "utf8").split("\n").filter(Boolean),
    verdict: /^status=(.*)$/m.exec(readFileSync(join(root, "output"), "utf8"))?.[1],
  };
}

const everyStage = (count: number) =>
  Object.fromEntries(stages.map(({ name }) => [name, count] as const));

describe("E2E のコメントの本文", { timeout: 30_000 }, () => {
  // ----- 正常系 -----
  it("すべての段が通れば、空のままにする", () => {
    expect(commentOf({})).toEqual({ body: "", budgets: [], codes: [], verdict: "success" });
  });

  it("落ちた段だけを、段の見出しに続けて載せる", () => {
    const { body, verdict } = commentOf({ maintenance: 1 });

    expect(verdict).toBe("failure");
    expect(body.startsWith("## maintenance\n\n全 1 件中 **1 件が失敗**しました。")).toBe(true);
    expect(body.match(/^## /gm)).toHaveLength(1);
  });

  it.each(suites.filter((suite) => suite !== "journey"))("%s の失敗を独立して報告する", (suite) => {
    const result = commentOf({ [suite]: 1, journeys: 5 }, run, undefined, suite);
    expect(result.verdict).toBe("failure");
    expect(result.body).toContain(`## ${suite}\n`);
    expect(result.body).not.toContain("## journeys");
  });

  // ----- 境界値 -----
  it("すべての段が大きく落ちても、コメントの上限に収まり、どの段の名前も残る", () => {
    const { body, verdict } = commentOf(everyStage(30));

    expect(verdict).toBe("failure");
    expect(body.length).toBeLessThanOrEqual(COMMENT_LIMIT);
    expect((body.match(/^```/gm) ?? []).length % 2).toBe(0);
    for (const { name } of stages) {
      expect(body).toContain(`## ${name}\n`);
      expect(body).toContain(`\`${name} 0\``);
    }
  });

  it("最後の段には、14,000 字から、それまでに書いた長さを引いた残りをすべて渡す", () => {
    const { body, budgets } = commentOf(everyStage(30));
    const last = `## ${stages.at(-1)?.name}\n\n`;

    expect(budgets).toHaveLength(stages.length);
    expect(body.indexOf(last) + last.length + (budgets.at(-1) ?? 0)).toBe(COMMENT_LIMIT);
    expect(Math.min(...budgets)).toBeGreaterThan(1_900);
  });

  it("前の段が短ければ、後ろの段が残りを広く使う", () => {
    const withShortJourney = commentOf({ journeys: 1, metadata: 30 });
    const withLongJourney = commentOf({ journeys: 5, metadata: 30 });

    expect(withShortJourney.budgets.at(-1)).toBeGreaterThan(withLongJourney.budgets.at(-1) ?? 0);
  });

  it("段が 1 つ減った木でも、上限に収まる", () => {
    const [, removed] = stages;
    const script = run
      .split("\n")
      .filter((line) => !line.trimStart().startsWith(`stage ${removed?.name} `))
      .join("\n");
    const { body } = commentOf(everyStage(30), script);

    expect(body).not.toContain(`## ${removed?.name}\n`);
    expect(body.length).toBeLessThanOrEqual(COMMENT_LIMIT);
    expect(body.length).toBeGreaterThan(12_000);
  });

  it("渡しうるいちばん短い上限でも、失敗が多い段の集計を書ける", () => {
    const script = run.replace(/--budget=\$\(\(.*\)\)/, "--budget=1900");
    const { body, codes } = commentOf({ metadata: 3_000 }, script, (index) =>
      index === 0 ? 3_000 : 10,
    );

    expect(script).not.toBe(run);
    expect(codes).toEqual(["0"]);
    expect(body).toContain("全 3000 件中 **3000 件が失敗**");
    expect(body).toContain("- `metadata 0`\n");
    expect(body).not.toContain("### `");
    expect(body.length).toBeLessThanOrEqual(1_900 + "## metadata\n\n".length);
  });

  it("後ろの段の残りが少なく、詳細と全部の名前が並ばないときは、名前を全部残す", () => {
    const script = run.replace(/--budget=\$\(\(.*\)\)/, "--budget=2000");
    const { body } = commentOf({ metadata: 60 }, script, () => 1_000);

    expect(body.match(/^- `metadata \d+`$/gm)).toHaveLength(60);
    expect(body).not.toContain("### `");
    expect(body).not.toContain("- ほか");
  });

  // ----- 異常系 -----
  it("報告を作れなくても、落ちた段の見出しと、失敗の判定は残す", () => {
    const script = run.replace(/--budget=\$\(\(.*\)\)/, "--budget=10");
    const { body, codes, verdict } = commentOf({ journeys: 1, metadata: 1 }, script);

    expect(codes).toEqual(["2", "2"]);
    expect(verdict).toBe("failure");
    expect(body).toBe("## journeys\n\n## metadata\n\n");
  });
});
