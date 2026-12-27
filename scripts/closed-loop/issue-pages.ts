// GitHub の issue の一覧を、最後のページまで確かめながら読む。
//
// 続きの有無と位置は、応答の項目の値で受け取る。1 ページでも確かめられなければ失敗とし、
// 「一覧に無い」を、起票していない根拠にさせない。
import { z } from "zod";

/** 一覧を最後まで読めなかった理由。 */
export type IssuePagesFailure = "cursor" | "limit" | "renamed" | "unreadable";

/** 一覧を最後まで読めなかったことを伝える。応答の中身は持たない。 */
export class IssuePagesError extends Error {
  readonly reason: IssuePagesFailure;

  /**
   * 理由だけを持つ失敗を作る。
   *
   * @param reason - 最後まで読めなかった理由
   */
  constructor(reason: IssuePagesFailure) {
    super(`Issue の一覧を最後まで読めません（${reason}）`);
    this.reason = reason;
  }
}

/**
 * 捕まえた失敗から、一覧を最後まで読めなかった理由を得る。
 *
 * @param error - 捕まえた値
 * @returns 伝えられた理由。ほかの失敗なら `unreadable`
 */
export function pagesFailureOf(error: unknown): IssuePagesFailure {
  return error instanceof IssuePagesError ? error.reason : "unreadable";
}

/** 一覧の求め方。 */
export type IssuePagesRequest<T> = {
  /** 読むリポジトリ。形式は `owner/repo`。 */
  readonly slug: string;
  /** 1 ページに求める件数。 */
  readonly size: number;
  /** `issues` に渡す、件数と位置のほかの引数。 */
  readonly args: string;
  /** issue ごとに求める項目。 */
  readonly fields: string;
  /** issue 1 件の形。 */
  readonly issue: z.ZodType<T>;
  /** 読んでよいページ数。指定が無ければ最後まで読む。 */
  readonly maxPages?: number;
};

/**
 * 一覧の問い合わせを組み立てる。
 *
 * @param request - 一覧の求め方
 * @returns GraphQL の問い合わせ
 */
function issuesQuery({ size, args, fields }: IssuePagesRequest<unknown>): string {
  return `
  query($owner: String!, $repo: String!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      nameWithOwner
      issues(first: ${size}, after: $cursor, ${args}) {
        nodes { ${fields} }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
`;
}

/**
 * 応答 1 つの形。
 *
 * @param request - 一覧の求め方
 * @returns 失敗を含まず、求めた件数を超えない応答だけを通す形
 */
function responseOf<T>({ issue, size }: IssuePagesRequest<T>) {
  return z.object({
    errors: z.array(z.unknown()).length(0).optional(),
    data: z.object({
      repository: z.object({
        nameWithOwner: z.string(),
        issues: z.object({
          nodes: z.array(issue).max(size),
          pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
        }),
      }),
    }),
  });
}

/**
 * issue の一覧を、ページごとに読む。
 *
 * @remarks
 * 返したページは確かめ終えていますが、一覧が揃うのは最後まで読めたときだけです。途中で失敗したら、
 * それまでのページを一覧として使わないでください。
 *
 * 改名されたリポジトリは古い名前でも読めるので、名前を毎ページ照合します。
 *
 * @param request - 一覧の求め方
 * @param gh - 読み取りの問い合わせを実行し、その JSON を返す
 * @yields 確かめ終えたページの issue
 * @throws 最後まで読めないとき、理由を持つ {@link IssuePagesError}
 */
export function* readIssuePages<T>(
  request: IssuePagesRequest<T>,
  gh: (args: readonly string[]) => string,
): Generator<readonly T[], void, undefined> {
  const { slug, maxPages = Number.POSITIVE_INFINITY } = request;
  const [owner, repo] = slug.split("/");
  const query = issuesQuery(request);
  const response = responseOf(request);
  const seen = new Set<string>();
  let position: readonly string[] = [];

  for (let page = 1; page <= maxPages; page += 1) {
    const { nameWithOwner, issues } = readPage(() =>
      response.parse(
        JSON.parse(
          gh([
            "api",
            "graphql",
            "--hostname",
            "github.com",
            "-f",
            `query=${query}`,
            "-f",
            `owner=${owner}`,
            "-f",
            `repo=${repo}`,
            ...position,
          ]),
        ),
      ),
    ).data.repository;

    if (nameWithOwner.toLowerCase() !== slug.toLowerCase()) throw new IssuePagesError("renamed");

    yield issues.nodes;

    const { hasNextPage, endCursor } = issues.pageInfo;
    if (!hasNextPage) return;
    if (!endCursor || seen.has(endCursor)) throw new IssuePagesError("cursor");

    seen.add(endCursor);
    position = ["-f", `cursor=${endCursor}`];
  }

  throw new IssuePagesError("limit");
}

/**
 * 1 ページを読み、失敗を、応答の中身を持たない形に替える。
 *
 * @param read - 問い合わせと検証
 * @returns 確かめ終えた応答
 * @throws 問い合わせか検証に失敗したとき
 */
function readPage<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw new IssuePagesError("unreadable");
  }
}
