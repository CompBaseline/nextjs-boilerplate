import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const workflow = parse(readFileSync(".github/workflows/strip-verify.yaml", "utf8")) as {
  readonly on: Readonly<Record<string, unknown>>;
  readonly jobs: Readonly<Record<string, { readonly if?: string }>>;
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
