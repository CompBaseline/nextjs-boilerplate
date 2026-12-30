// issue の一覧の応答を、検査する形へ直す。
import { z } from "zod";

import type { IssueBody } from "./required-fields.js";

const pages = z.array(
  z.array(
    z.object({
      number: z.number(),
      title: z.string(),
      body: z.string().nullable(),
      labels: z.array(z.object({ name: z.string() })),
      pull_request: z.unknown().optional(),
    }),
  ),
);

/**
 * `gh api --paginate --slurp` が返した issue の一覧を、検査する形へ直す。
 *
 * @remarks
 * GitHub の一覧は pull request も issue として返すので、ここで除きます。
 *
 * @param raw - ページの配列を持つ JSON
 * @returns pull request を除いた issue
 * @throws JSON として読めないとき。一覧の形をしていないとき
 */
export function parseIssuePages(raw: string): readonly IssueBody[] {
  return pages
    .parse(JSON.parse(raw))
    .flat()
    .filter((issue) => issue.pull_request === undefined)
    .map(({ number, title, body, labels }) => ({
      number,
      title,
      body: body ?? "",
      labels: labels.map(({ name }) => name),
    }));
}
