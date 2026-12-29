// workflow と composite action で、参照を書ける場所と、利用者が名前を付ける場所の一覧。
//
// 出どころは schemastore の github-workflow.json と github-action.json（2026-12-29 に参照。版の番号は
// 無い）。GitHub に書ける場所が増えたら、schema で Actions とイメージを取る項目と、利用者が名前を付ける
// マッピングを確かめて足す。
import { keysOf, namesOf, referenceIn, type YamlShape } from "./yaml-shapes.js";
import type { YamlQuery } from "./yaml-values.js";

/** 参照を書ける場所ごとの、中身の形。集めない場所なら `null`。 */
export type WorkflowPlaces = {
  /** job と step の `uses`。 */
  readonly uses: YamlShape | null;
  /** job の `container`。 */
  readonly container: YamlShape | null;
  /** job の `services`。 */
  readonly services: YamlShape | null;
  /** action の `runs.image`。 */
  readonly actionImage: YamlShape | null;
};

/**
 * workflow と composite action の、どちらも読める形を組む。
 *
 * @param places - 参照を書ける場所の、中身の形
 * @returns 文書全体の形
 */
export function workflowShape({
  uses,
  container,
  services,
  actionImage,
}: WorkflowPlaces): YamlShape {
  const step = keysOf({ env: null, uses, with: null });
  const job = keysOf({
    container,
    env: null,
    outputs: null,
    secrets: null,
    services,
    steps: step,
    strategy: keysOf({ matrix: null }),
    uses,
    with: null,
  });

  return keysOf({
    env: null,
    inputs: null,
    jobs: namesOf(job),
    on: keysOf({
      workflow_call: keysOf({ inputs: null, outputs: null, secrets: null }),
      workflow_dispatch: keysOf({ inputs: null }),
    }),
    outputs: null,
    runs: keysOf({ env: null, image: actionImage, steps: step }),
  });
}

/** `uses` に書く参照の、書き方の名前。 */
export const USES_NOTATION = "uses";

/** `uses` を集める場所。 */
export const USES_QUERY: YamlQuery = {
  key: "uses",
  isExtension: () => false,
  root: workflowShape({
    actionImage: null,
    container: keysOf({ env: null }),
    services: null,
    uses: referenceIn(USES_NOTATION),
  }),
};
