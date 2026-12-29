import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = {
  readonly if?: string;
  readonly run?: string;
  readonly env?: Readonly<Record<string, string>>;
};

const workflow = parse(readFileSync(".github/workflows/strip-verify.yaml", "utf8")) as {
  readonly on: Readonly<Record<string, unknown>>;
  readonly jobs: Readonly<
    Record<
      string,
      { readonly if?: string; readonly permissions?: unknown; readonly steps: readonly Step[] }
    >
  >;
};

describe("Strip Verify の起動条件", () => {
  it("昇格先への PR と手動の実行だけで起動する", () => {
    expect(workflow.on).toEqual({
      pull_request: { branches: ["develop", "staging", "production"] },
      workflow_dispatch: null,
    });
  });

  it("起動したときは、どの job もイベントやブランチで降りない", () => {
    const conditions = Object.entries(workflow.jobs).map(([name, job]) => [name, job.if]);

    expect(conditions).toEqual([
      ["strip-verify-shard", undefined],
      ["strip-verify", expect.stringMatching(/^\$\{\{ !cancelled\(\) \}\}$/)],
    ]);
  });
});

describe("Strip Verify が剥がした木の workflow に行う検査", () => {
  const job = workflow.jobs["strip-verify"];
  const steps = job?.steps ?? [];
  const position = (command: string): number => steps.findIndex(({ run }) => run === command);
  const strip = position("pnpm exec tsx scripts/setup/remove-boilerplate-only");

  it("剥がした後に、workflow の書き方と必須の宣言を検査する", () => {
    const lint = position("make actionlint actions-required-check-lint actions-zizmor");

    expect(strip).toBeGreaterThan(0);
    expect(lint).toBeGreaterThan(strip);
    expect(steps[lint]?.if).toBeUndefined();
  });

  it("PR の実行では、剥がした gate が読むのと同じ一覧を、同じ権限で読む", () => {
    const read = position("node scripts/ci-gate/index.ts --once");

    expect(read).toBeGreaterThan(strip);
    expect(steps[read]?.if).toBe("github.event_name == 'pull_request'");
    expect(steps[read]?.env?.["HEAD_SHA"]).toBe(`\${{ github.event.pull_request.head.sha }}`);
    expect(job?.permissions).toEqual({ contents: "read", actions: "read", checks: "read" });
  });
});
