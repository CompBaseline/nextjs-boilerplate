import { describe, expect, it } from "vitest";

import { USES_QUERY } from "./uses-places";
import { yamlValues } from "./yaml-values";

describe("USES_QUERY", () => {
  // ----- 正常系 -----
  it.each([
    ["job", "jobs: { a: { uses: x } }"],
    ["job の step", "jobs: { a: { steps: [{ uses: x }] } }"],
    ["composite action の step", "runs: { steps: [{ uses: x }] }"],
  ])("%s の uses を参照として読む", (_, source) => {
    expect(yamlValues(source, USES_QUERY)).toMatchObject([{ misplaced: false, value: "x" }]);
  });

  it.each([
    "env: { uses: a }",
    "inputs: { uses: {} }",
    "outputs: { uses: {} }",
    "on: { workflow_call: { inputs: { uses: {} } } }",
    "on: { workflow_call: { outputs: { uses: {} } } }",
    "on: { workflow_call: { secrets: { uses: {} } } }",
    "on: { workflow_dispatch: { inputs: { uses: {} } } }",
    "jobs: { a: { container: { env: { uses: a } } } }",
    "jobs: { a: { env: { uses: a } } }",
    "jobs: { a: { outputs: { uses: a } } }",
    "jobs: { a: { secrets: { uses: a } } }",
    "jobs: { a: { services: { uses: { env: { uses: a } } } } }",
    "jobs: { a: { steps: [{ env: { uses: a } }] } }",
    "jobs: { a: { steps: [{ with: { uses: a } }] } }",
    "jobs: { a: { strategy: { matrix: { uses: [a], include: [{ uses: a }] } } } }",
    "jobs: { a: { with: { uses: a } } }",
    "runs: { env: { uses: a } }",
    "runs: { steps: [{ env: { uses: a } }] }",
    "runs: { steps: [{ with: { uses: a } }] }",
  ])("利用者が付けた名前の uses を数えない: %s", (source) => {
    expect(yamlValues(source, USES_QUERY)).toEqual([]);
  });

  // ----- 異常系 -----
  it.each([
    "uses: x",
    "steps: [{ uses: x }]",
    "x-a: { uses: x }",
    "jobs: { a: { a: { uses: x } } }",
    "jobs: { a: { strategy: { uses: x } } }",
    "runs: { uses: x }",
  ])("schema に無い場所の uses は、参照か決められないと示す: %s", (source) => {
    expect(yamlValues(source, USES_QUERY)).toMatchObject([{ misplaced: true, value: "x" }]);
  });
});
