import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { listWorkflowFiles } from "../../lib/workflow-files";

type Step = {
  readonly id?: string;
  readonly uses?: string;
  readonly if?: string;
  readonly with?: { readonly tools?: string };
};
type Workflow = { readonly jobs: Readonly<Record<string, { readonly steps?: readonly Step[] }>> };

const ROOT = resolve(import.meta.dirname, "../../..");
const SETUP_MISE = "./.github/actions/setup-mise";
const SETUP_DEPS = "./.github/actions/setup-deps";
const REQUIRED_TOOLS = ["core:node", "aqua:pnpm/pnpm"];

/**
 * 依存を入れる step が動く回には、ツールを入れる step も必ず動いているか。
 *
 * @param mise - ツールを入れる step
 * @param deps - 依存を入れる step
 * @returns 条件が無いか、同じ条件か、依存の側がツールの側の成功を条件にしていれば true
 */
function runsBefore(mise: Step, deps: Step | undefined): boolean {
  return (
    mise.if === undefined ||
    mise.if === deps?.if ||
    (mise.id !== undefined && deps?.if?.includes(`steps.${mise.id}.outcome == 'success'`) === true)
  );
}

/** 依存を入れる job と、依存を入れる回には必ず先に入るツール。 */
const installing = listWorkflowFiles(ROOT).flatMap((file) => {
  const { jobs } = parse(readFileSync(join(ROOT, file), "utf8")) as Workflow;

  return Object.entries(jobs).flatMap(([job, { steps = [] }]) => {
    const at = steps.findIndex(({ uses }) => uses === SETUP_DEPS);
    if (at === -1) return [];

    const tools = steps
      .slice(0, at)
      .filter((step) => step.uses === SETUP_MISE)
      .filter((step) => runsBefore(step, steps[at]))
      .flatMap((step) => step.with?.tools?.split(/\s+/) ?? []);

    return [{ job: `${file} の ${job}`, tools }];
  });
});

describe("依存を入れる job", () => {
  // ----- 正常系 -----
  it("依存を入れる job を読めている", () => {
    expect(installing.length).toBeGreaterThanOrEqual(10);
  });

  // ----- 異常系 -----
  it("依存を入れる前に、node と pnpm を入れていない job は無い", () => {
    const lacking = installing.filter(({ tools }) =>
      REQUIRED_TOOLS.some((tool) => !tools.includes(tool)),
    );

    expect(lacking).toEqual([]);
  });
});
