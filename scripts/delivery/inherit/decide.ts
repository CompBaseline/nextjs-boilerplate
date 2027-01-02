// `ci.yaml` へ渡す答えの組み立て。
import { errorMessage } from "../../lib/error-message.ts";
import { INHERITED } from "./checks.ts";
import { confirmInheritance, type Subject } from "./confirm.ts";
import type { Source } from "./github.ts";

/** 引き継ぐか、走らせるか。 */
export type Answer = "inherit" | "run";

/** 検査の id ごとの答えと、その理由。 */
export type Decision = {
  readonly answers: Readonly<Record<string, Answer>>;
  readonly reason: string;
};

/**
 * 検査ごとに、引き継ぐか、走らせるかを答える。
 *
 * @param source - GitHub の操作
 * @param subject - PR の head
 * @returns 検査ごとの答え。GitHub の答えを読めなければ、どれも `run`
 */
export async function decide(source: Source, subject: Subject): Promise<Decision> {
  const { ids, reason } = await confirmInheritance(source, subject).catch((error: unknown) => ({
    ids: [],
    reason: errorMessage(error),
  }));
  const inherited = new Set<string>(ids);
  const answers = INHERITED.map(({ id }): readonly [string, Answer] => [
    id,
    inherited.has(id) ? "inherit" : "run",
  ]);

  return { answers: Object.fromEntries(answers), reason };
}
