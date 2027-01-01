import { z } from "zod";

import { readIssuePages } from "./issue-pages.js";
import type { Observation } from "./observation.js";
import {
  parseWorkerObservation,
  WORKER_SINK_LABEL,
  WORKER_SINK_MARKER,
} from "./worker-feedback.js";

type GitHubRead = (args: readonly string[]) => string;
type Sink =
  | { readonly kind: "found"; readonly issue: number }
  | { readonly kind: "missing" | "ambiguous" | "unavailable" };

const sinkIssue = z.object({ number: z.number().int().positive(), body: z.string() });
const commentsResponse = z.object({
  errors: z.array(z.unknown()).length(0).optional(),
  data: z.object({
    repository: z.object({
      nameWithOwner: z.string(),
      issue: sinkIssue.extend({
        state: z.literal("OPEN"),
        labels: z.object({
          nodes: z.array(z.object({ name: z.string() })),
          pageInfo: z.object({ hasNextPage: z.literal(false) }),
        }),
        comments: z.object({
          nodes: z
            .array(
              z.object({
                id: z.string(),
                body: z.string(),
                authorAssociation: z.string(),
              }),
            )
            .max(100),
          pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
        }),
      }),
    }),
  }),
});

const WORKER_COMMENTS_QUERY = `
  query WorkerComments($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      nameWithOwner
      issue(number: $number) {
        number body state
        labels(first: 100) { nodes { name } pageInfo { hasNextPage } }
        comments(first: 100, after: $cursor) {
          nodes { id body authorAssociation }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  }
`;

/**
 * 確認した origin 内で、開いた担当窓の専用 Issue を探す。
 * @param slug - 照合済みのリポジトリ
 * @param gh - GitHub の読み取り
 * @returns 一意に確認できた Issue、または書き込みを保留する理由
 */
export function findWorkerSink(slug: string, gh: GitHubRead): Sink {
  const matching = new Set<number>();
  try {
    for (const page of readIssuePages(
      {
        slug,
        size: 50,
        args: 'states: [OPEN], filterBy: { labels: ["' + WORKER_SINK_LABEL + '"] }',
        fields: "number body",
        issue: sinkIssue,
      },
      gh,
    )) {
      for (const issue of page) {
        if (issue.body.split(/\r?\n/u, 1)[0] === WORKER_SINK_MARKER) matching.add(issue.number);
      }
    }
  } catch {
    return { kind: "unavailable" };
  }

  if (matching.size > 1) return { kind: "ambiguous" };
  const issue = matching.values().next().value;
  return issue === undefined ? { kind: "missing" } : { kind: "found", issue };
}

/**
 * 専用 Issue に届いた観測コメントを最後まで読む。
 * @param slug - 照合済みのリポジトリ
 * @param number - 専用 Issue の番号
 * @param gh - GitHub の読み取り
 * @returns 投稿者と構造を確認した観測
 * @throws 対象 Issue または全ページを確認できないとき
 */
export function fetchWorkerObservations(
  slug: string,
  number: number,
  gh: GitHubRead,
): readonly Observation[] {
  const [owner, repo] = slug.split("/");
  const observations = new Map<string, Observation>();
  const seen = new Set<string>();
  let cursor: string | undefined;

  for (;;) {
    const { data } = commentsResponse.parse(
      JSON.parse(
        gh([
          "api",
          "graphql",
          "--hostname",
          "github.com",
          "-f",
          "query=" + WORKER_COMMENTS_QUERY,
          "-f",
          "owner=" + owner,
          "-f",
          "repo=" + repo,
          "-F",
          "number=" + number,
          ...(cursor === undefined ? [] : ["-f", "cursor=" + cursor]),
        ]),
      ),
    );
    const { issue, nameWithOwner } = data.repository;
    if (
      nameWithOwner.toLowerCase() !== slug.toLowerCase() ||
      issue.number !== number ||
      issue.body.split(/\r?\n/u, 1)[0] !== WORKER_SINK_MARKER ||
      !issue.labels.nodes.some(({ name }) => name === WORKER_SINK_LABEL)
    ) {
      throw new Error("担当窓の専用 Issue を再確認できません");
    }

    for (const item of issue.comments.nodes) {
      const observation = parseWorkerObservation(item.body, item.authorAssociation);
      if (observation !== undefined) observations.set(item.id, observation);
    }
    const { hasNextPage, endCursor } = issue.comments.pageInfo;
    if (!hasNextPage) return [...observations.values()];
    if (!endCursor || seen.has(endCursor)) break;
    cursor = endCursor;
    seen.add(cursor);
  }

  throw new Error("担当窓の専用 Issue のコメントを最後まで取得できません");
}
