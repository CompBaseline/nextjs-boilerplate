import { z } from "zod";

import { IssuePagesError, readIssuePages } from "./issue-pages.js";
import { ORIGIN_RENAMED } from "./remote.js";

const MAX_PAGES = 50;
const PAGE_SIZE = 50;

const issue = z.object({
  number: z.number().int().positive(),
  body: z.string(),
  createdAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  stateReason: z.string().nullable(),
  labels: z.object({
    nodes: z.array(z.object({ name: z.string() })),
    pageInfo: z.object({ hasNextPage: z.literal(false) }),
  }),
});

type Issue = z.infer<typeof issue>;

type History =
  | { readonly complete: true; readonly issues: readonly Issue[] }
  | {
      readonly complete: false;
      readonly diagnostic: string;
    };

/**
 * 週次集計に使うフィードバック Issue を取得する。
 *
 * @param slug - GitHub のリポジトリ名。形式は `owner/repo`。
 * @param gh - 読み取りクエリを実行し、その JSON を返す。
 * @param maxPages - 1回の集計で取得できる最大ページ数。
 * @returns 最後のページまで取得した履歴、または取得できた範囲の診断。
 * @remarks
 * 再計測は期間より前に着地した改善と、窓の終了より遅れて投稿された所見を使います。
 * 投稿時刻で API の取得範囲を絞ると、この両方を集計から落とします。
 *
 * 改名されたリポジトリは、古い名前でも読めます。そのまま書き込むと、返る URL が `slug` と食い違い、
 * 途中で止めることになるので、読む段で止めます。
 */
export function fetchWeeklyHistory(
  slug: string,
  gh: (args: readonly string[]) => string,
  maxPages = MAX_PAGES,
): History {
  const issues = new Map<number, Issue>();
  let pages = 0;

  try {
    for (const nodes of readIssuePages(
      {
        slug,
        size: PAGE_SIZE,
        args: 'filterBy: { labels: ["feedback"] }, orderBy: { field: CREATED_AT, direction: DESC }',
        fields: `number body createdAt closedAt stateReason
          labels(first: 100) { nodes { name } pageInfo { hasNextPage } }`,
        issue,
        maxPages,
      },
      gh,
    )) {
      pages += 1;
      for (const item of nodes) issues.set(item.number, item);
    }
  } catch (error) {
    const reason = error instanceof IssuePagesError ? error.reason : "unreadable";
    if (reason === "renamed") {
      return { complete: false, diagnostic: `何も書かずに止まりました。${ORIGIN_RENAMED}` };
    }

    return incomplete(
      issues,
      {
        cursor: `${pages} ページ目の次ページを特定できません`,
        limit: `取得上限の ${maxPages} ページに達しました`,
        unreadable: `${pages + 1} ページ目を取得または検証できません`,
      }[reason],
    );
  }

  return { complete: true, issues: [...issues.values()] };
}

/**
 * 集計に使えない途中経過を表示用にまとめる。
 *
 * @param issues - 検証済みのページで得られた Issue。
 * @param reason - 入力やレスポンス本文を含まない取得停止理由。
 * @returns 途中までに取得した件数と投稿時刻の範囲。
 */
function incomplete(issues: ReadonlyMap<number, Issue>, reason: string): History {
  const dates = Array.from(issues.values(), (item) => item.createdAt).sort();
  const range = dates.length === 0 ? "取得範囲なし" : `投稿時刻 ${dates[0]} 〜 ${dates.at(-1)}`;

  return {
    complete: false,
    diagnostic: `履歴取得が不完全です。${reason}。取得済み ${issues.size} 件（${range}）。`,
  };
}
