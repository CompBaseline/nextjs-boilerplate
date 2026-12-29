// workflow と composite action で、`uses` の参照を書ける場所と、利用者が名前を付ける場所の一覧。
//
// 出どころは schemastore の github-workflow.json と github-action.json（2026-12-29 に参照。版の番号は
// 無い）。GitHub に書ける場所が増えたら、schema で `uses` と、利用者が名前を付けるマッピングを確かめて足す。
import { keysOf, namesOf, referenceIn } from "./yaml-shapes.js";
import type { YamlQuery } from "./yaml-values.js";

/** `uses` に書く参照の、書き方の名前。 */
export const USES_NOTATION = "uses";

const REFERENCE = referenceIn(USES_NOTATION);

const STEP = keysOf({ env: null, uses: REFERENCE, with: null });

const JOB = keysOf({
  container: keysOf({ env: null }),
  env: null,
  outputs: null,
  secrets: null,
  services: null,
  steps: STEP,
  strategy: keysOf({ matrix: null }),
  uses: REFERENCE,
  with: null,
});

/** `uses` を集める場所。workflow と composite action のどちらも、この 1 つで読む。 */
export const USES_QUERY: YamlQuery = {
  key: "uses",
  isExtension: () => false,
  root: keysOf({
    env: null,
    inputs: null,
    jobs: namesOf(JOB),
    on: keysOf({
      workflow_call: keysOf({ inputs: null, outputs: null, secrets: null }),
      workflow_dispatch: keysOf({ inputs: null }),
    }),
    outputs: null,
    runs: keysOf({ env: null, steps: STEP }),
  }),
};
