import { describe, expect, it } from "vitest";

import { yamlValues } from "../lib/yaml-values";
import { WORKFLOW_IMAGE_QUERY } from "./workflow-image-places";

/** 参照と読んだものの、書き方の名前と値を並べる。 */
const references = (source: string): (string | undefined)[][] =>
  yamlValues(source, WORKFLOW_IMAGE_QUERY).map(({ notation, value }) => [notation, value]);

describe("WORKFLOW_IMAGE_QUERY", () => {
  // ----- 正常系 -----
  it.each([
    ["container の image", "jobs: { a: { container: { image: 'x:1' } } }", "job image", "x:1"],
    ["services の image", "jobs: { a: { services: { b: { image: 'x:1' } } } }", "job image", "x:1"],
    ["container の値", "jobs: { a: { container: 'x:1' } }", "container", "x:1"],
    ["runs の image", "runs: { image: 'docker://x:1' }", "action image", "docker://x:1"],
  ])("%s を参照として読む", (_, source, notation, value) => {
    expect(references(source)).toEqual([[notation, value]]);
  });

  it.each([
    "env: { image: a }",
    "inputs: { image: { default: a } }",
    "on: { workflow_dispatch: { inputs: { image: { default: a } } } }",
    "jobs: { image: { steps: [] } }",
    "jobs: { a: { container: { env: { image: a } } } }",
    "jobs: { a: { services: { b: { env: { image: a } } } } }",
    "jobs: { a: { outputs: { image: a } } }",
    "jobs: { a: { steps: [{ uses: b, with: { image: a } }] } }",
    "jobs: { a: { strategy: { matrix: { image: [a] } } } }",
    "jobs: { a: { container: } }",
    "runs: { steps: [{ env: { image: a } }] }",
  ])("利用者が付けた名前の image と、値の無い所を数えない: %s", (source) => {
    expect(references(source)).toEqual([]);
  });

  it("image という名前の service の中の image も、参照として読む", () => {
    expect(references("jobs: { a: { services: { image: { image: b } } } }")).toEqual([
      ["job image", "b"],
    ]);
  });

  // ----- 異常系 -----
  it.each([
    ["services の要素", "jobs: { a: { services: { b: c } } }", "services は、<名前>: の下に"],
    ["services の全体", "jobs: { a: { services: b } }", "services は、<名前>: の下に"],
    [
      "runs の image の、イメージでない値",
      "runs: { image: Dockerfile }",
      "image: docker://<image>:<tag> を 1 行で",
    ],
    [
      "runs の image の、文字列でない値",
      "runs: { image: 1 }",
      "image: docker://<image>:<tag> を 1 行で",
    ],
  ])("%s を、直し方を添えて落とす", (_, source, advice) => {
    expect(yamlValues(source, WORKFLOW_IMAGE_QUERY)).toMatchObject([
      { advice: expect.stringContaining(advice), value: undefined },
    ]);
  });

  it.each(["image: a", "jobs: { a: { image: b } }", "jobs: { a: { steps: [{ image: b }] } }"])(
    "一覧に無い場所の image は、参照か決められないと示す: %s",
    (source) => {
      expect(yamlValues(source, WORKFLOW_IMAGE_QUERY)).toMatchObject([{ misplaced: true }]);
    },
  );
});
