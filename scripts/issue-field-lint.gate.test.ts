import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const WORKFLOW = resolve(import.meta.dirname, "..", ".github/workflows/issue-field-lint.yaml");

describe("実装タスクの検査の取り消し", () => {
  const workflow = parse(readFileSync(WORKFLOW, "utf8"));

  it("検査しない run は、検査している run を取り消さない", () => {
    expect(workflow).not.toHaveProperty("concurrency");
  });

  it("同じ issue を検査する run は、新しい方だけを残す", () => {
    expect(workflow.jobs["issue-field-lint"].concurrency).toEqual({
      group: `\${{ github.workflow }}-\${{ github.event.issue.number }}`,
      "cancel-in-progress": true,
    });
  });
});
