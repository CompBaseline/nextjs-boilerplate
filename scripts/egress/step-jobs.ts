// workflow を YAML として読み、step を持つ job と、その最初の step が通信を絞っているかを取り出す。
//
// 書き換えは行の形を読んで行う（apply-check.ts）。行の側だけでは、別の字下げや書き方の job が
// 「無い」ように見えるので、ここが返す job と突き合わせる。
import { isAlias, isMap, isSeq, LineCounter } from "yaml";
import { z } from "zod";
import { parseWorkflowDocument, readJobId, readWorkflowMaps } from "../lib/workflow-files.js";
import { lineOfNode } from "../lib/yaml-values.js";

/** step を持つ job 1 つ。 */
export type StepJob = {
  readonly name: string;
  /** job のキーがある行（1 始まり）。 */
  readonly line: number;
  /**
   * 最初の step が呼ぶ bullfrog の行（1 始まり）。
   *
   * @remarks
   * その step が必ず動き、失敗すれば job を止める形で、alias を通さずに書かれているときだけ持ちます。
   * alias の先は別の job の step で、方針もその job のものになります。
   */
  readonly guardLine: number | undefined;
};

/** 必ず動き、失敗すれば job を止める bullfrog の step。 */
const guardSchema = z.object({
  uses: z.string().startsWith("bullfrogsec/bullfrog@"),
  if: z.never().optional(),
  "continue-on-error": z.never().optional(),
});

/**
 * `steps` を持つ job を並べる。
 *
 * @param file - 報告に出すパス
 * @param source - workflow の内容
 * @returns job。書かれた順
 * @throws YAML として読めないか、`jobs:` がマッピングでないとき
 */
export function readStepJobs(file: string, source: string): StepJob[] {
  const lineCounter = new LineCounter();
  const doc = parseWorkflowDocument(file, source, lineCounter);

  return readWorkflowMaps(file, doc).jobs.items.flatMap(({ key, value }) => {
    const name = readJobId(file, key);
    const job = isAlias(value) ? value.resolve(doc) : value;

    if (!isMap(job) || !job.has("steps")) return [];

    const steps = job.get("steps", true);
    const first = isSeq(steps) ? steps.items[0] : undefined;
    const guards = isMap(first) && guardSchema.safeParse(first.toJS(doc)).success;

    return [
      {
        name,
        line: lineOfNode(lineCounter, key),
        guardLine: guards ? lineOfNode(lineCounter, first.get("uses", true)) : undefined,
      },
    ];
  });
}
