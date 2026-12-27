import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { IssuePagesError, pagesFailureOf, readIssuePages } from "./issue-pages";

type Gh = (args: readonly string[]) => string;

const REQUEST = {
  slug: "owner/repo",
  size: 2,
  args: "states: [OPEN]",
  fields: "number",
  issue: z.object({ number: z.number() }),
};

function page(numbers: readonly number[], endCursor: string | null, hasNextPage = true) {
  return {
    data: {
      repository: {
        nameWithOwner: "Owner/Repo",
        issues: {
          nodes: numbers.map((number) => ({ number })),
          pageInfo: { hasNextPage, endCursor },
        },
      },
    },
  };
}

function answering(...pages: readonly unknown[]) {
  const gh = vi.fn<Gh>();
  for (const answer of pages) gh.mockReturnValueOnce(JSON.stringify(answer));

  return gh;
}

function reasonOf(read: () => unknown): unknown {
  try {
    read();
  } catch (error) {
    return error instanceof IssuePagesError ? error.reason : error;
  }

  return undefined;
}

describe("IssuePagesError", () => {
  it("理由を持つ", () => {
    expect(new IssuePagesError("cursor")).toMatchObject({
      reason: "cursor",
      message: "Issue の一覧を最後まで読めません（cursor）",
    });
  });
});

describe("pagesFailureOf", () => {
  it("伝えられた理由を返し、ほかの失敗は読めなかったこととする", () => {
    expect(pagesFailureOf(new IssuePagesError("renamed"))).toBe("renamed");
    expect(pagesFailureOf(new Error("x"))).toBe("unreadable");
  });
});

describe("readIssuePages", () => {
  // ----- 正常系 -----
  it("続きの位置を渡しながら、最後のページまで読む", () => {
    const gh = answering(page([1, 2], "a=="), page([3, 4], "b"), page([5], "c", false));

    expect([...readIssuePages(REQUEST, gh)]).toEqual([
      [{ number: 1 }, { number: 2 }],
      [{ number: 3 }, { number: 4 }],
      [{ number: 5 }],
    ]);
    expect(gh.mock.calls.map(([args]) => args.slice(6))).toEqual([
      ["-f", "owner=owner", "-f", "repo=repo"],
      ["-f", "owner=owner", "-f", "repo=repo", "-f", "cursor=a=="],
      ["-f", "owner=owner", "-f", "repo=repo", "-f", "cursor=b"],
    ]);
  });

  it("件数、条件、項目を問い合わせに入れ、github.com に尋ねる", () => {
    const gh = answering(page([], null, false));

    expect([...readIssuePages(REQUEST, gh)]).toEqual([[]]);

    const [api, graphql, hostname, host, , query] = gh.mock.calls[0]?.[0] ?? [];
    expect([api, graphql, hostname, host]).toEqual(["api", "graphql", "--hostname", "github.com"]);
    expect(query?.replaceAll(/\s+/g, " ")).toContain(
      "nameWithOwner issues(first: 2, after: $cursor, states: [OPEN]) { nodes { number }",
    );
  });

  it("上限と同じページ数で終わる一覧を読む", () => {
    const gh = answering(page([1], "a"), page([2], null, false));

    expect([...readIssuePages({ ...REQUEST, maxPages: 2 }, gh)]).toHaveLength(2);
  });

  // ----- 異常系 -----
  it.each([
    ["無い", [page([1], null)], 1],
    ["空の", [page([1], "")], 1],
    ["1 つ前と同じ", [page([1], "a"), page([2], "a")], 2],
    ["もっと前と同じ", [page([1], "a"), page([2], "b"), page([3], "a")], 3],
  ])("続きがあるのに位置が%sなら、一覧の終わりとみなさない", (_, pages, calls) => {
    const gh = answering(...pages);

    expect(reasonOf(() => [...readIssuePages(REQUEST, gh)])).toBe("cursor");
    expect(gh).toHaveBeenCalledTimes(calls);
  });

  it.each([
    ["失敗を伴う", { ...page([1], null, false), errors: [{ message: "x" }] }],
    ["求めた件数を超える", page([1, 2, 3], null, false)],
    ["リポジトリの無い", { data: { repository: null } }],
    [
      "issue の形が違う",
      {
        ...page([], null, false),
        data: {
          repository: {
            nameWithOwner: "owner/repo",
            issues: { nodes: [null], pageInfo: { hasNextPage: false, endCursor: null } },
          },
        },
      },
    ],
    [
      "続きの有無が無い",
      {
        data: {
          repository: {
            nameWithOwner: "owner/repo",
            issues: { nodes: [], pageInfo: { endCursor: null } },
          },
        },
      },
    ],
  ])("%s応答を一覧として使わない", (_, answer) => {
    expect(reasonOf(() => [...readIssuePages(REQUEST, answering(answer))])).toBe("unreadable");
  });

  it("2 ページ目が別の名前のリポジトリになれば止まる", () => {
    const [first, second] = [page([1], "a"), page([2], null, false)];
    second.data.repository.nameWithOwner = "owner/renamed";

    expect(reasonOf(() => [...readIssuePages(REQUEST, answering(first, second))])).toBe("renamed");
  });

  it("上限を超えて続く一覧は、上限より先を問い合わせずに止まる", () => {
    const gh = answering(page([1], "a"), page([2], "b"));

    expect(reasonOf(() => [...readIssuePages({ ...REQUEST, maxPages: 2 }, gh)])).toBe("limit");
    expect(gh).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["壊れた JSON", () => "{private"],
    [
      "問い合わせの失敗",
      () => {
        throw new Error("private");
      },
    ],
  ])("%sでは、中身を持たない失敗にする", (_, gh) => {
    expect(() => [...readIssuePages(REQUEST, gh)]).toThrow(new IssuePagesError("unreadable"));
  });
});
