import { describe, expect, it } from "vitest";

import {
  HEAD_PULLS_QUERY,
  MERGE_QUERY,
  type Merge,
  originOf,
  readHeadPulls,
  readMerge,
} from "./merge";

const MERGED = "a".repeat(40);
const BASE = "b".repeat(40);
const HEAD = "c".repeat(40);
const OTHER = "d".repeat(40);
const TREE = "e".repeat(40);
const OLD_TREE = "f".repeat(40);
const PUSH = { sha: MERGED, branch: "release/v1.0.0" };

const PULL: Merge["pulls"][number] = {
  number: 7,
  merged: true,
  mergeCommit: MERGED,
  head: HEAD,
  headBranch: "feature/a",
  base: PUSH.branch,
  fork: false,
  retargeted: 0,
};
const MERGE: Merge = {
  sha: MERGED,
  tree: TREE,
  parents: [
    { sha: BASE, tree: OLD_TREE },
    { sha: HEAD, tree: TREE },
  ],
  pulls: [PULL],
};

const pullNode = {
  number: 7,
  merged: true,
  mergeCommit: { oid: MERGED },
  headRefOid: HEAD,
  headRefName: "feature/a",
  baseRefName: PUSH.branch,
  isCrossRepository: false,
  timelineItems: { totalCount: 236, filteredCount: 0 },
};
const commitNode = {
  oid: MERGED,
  tree: { oid: TREE },
  parents: {
    totalCount: 2,
    nodes: [
      { oid: BASE, tree: { oid: OLD_TREE } },
      { oid: HEAD, tree: { oid: TREE } },
    ],
  },
  associatedPullRequests: { totalCount: 1, nodes: [pullNode] },
};

function mergeAnswer(object: unknown): unknown {
  return { data: { repository: { object } } };
}

function headPullsAnswer(
  named: readonly unknown[],
  tied: readonly unknown[],
  missing = 0,
): unknown {
  return {
    data: {
      repository: {
        pullRequests: { totalCount: named.length, nodes: named },
        object: {
          associatedPullRequests: { totalCount: tied.length + missing, nodes: tied },
        },
      },
    },
  };
}

describe("MERGE_QUERY", () => {
  it("base を変えた記録だけに絞り、絞った後の数を頼む", () => {
    expect(MERGE_QUERY).toContain(
      "itemTypes: [BASE_REF_CHANGED_EVENT, AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT]",
    );
    expect(MERGE_QUERY).toContain("{ filteredCount }");
  });
});

describe("HEAD_PULLS_QUERY", () => {
  it("状態で絞らず、ブランチの名前とコミットの両方から探す", () => {
    expect(HEAD_PULLS_QUERY).toContain("pullRequests(headRefName: $branch, first: 100)");
    expect(HEAD_PULLS_QUERY).toContain("associatedPullRequests(first: 100)");
  });
});

describe("readMerge", () => {
  // ----- 正常系 -----
  it("コミット、親、つながる PR を読む", () => {
    expect(readMerge(mergeAnswer(commitNode), MERGED)).toEqual(MERGE);
  });

  it("base を変えた回数は、種類で絞った数から読む", () => {
    const pull = { ...pullNode, timelineItems: { totalCount: 236, filteredCount: 2 } };
    const answer = mergeAnswer({
      ...commitNode,
      associatedPullRequests: { totalCount: 1, nodes: [pull] },
    });

    expect(readMerge(answer, MERGED).pulls[0]?.retargeted).toBe(2);
  });

  it("merge されていない PR は、merge のコミットを null として読む", () => {
    const pull = { ...pullNode, merged: false, mergeCommit: null };
    const answer = mergeAnswer({
      ...commitNode,
      associatedPullRequests: { totalCount: 1, nodes: [pull] },
    });

    expect(readMerge(answer, MERGED).pulls[0]).toMatchObject({ merged: false, mergeCommit: null });
  });

  // ----- 異常系 -----
  it.each([
    { title: "コミットが見つからない", object: null },
    { title: "ほかのコミットの", object: { ...commitNode, oid: OTHER } },
    {
      title: "親の一覧が欠けた",
      object: { ...commitNode, parents: { ...commitNode.parents, totalCount: 3 } },
    },
    {
      title: "PR の一覧が欠けた",
      object: { ...commitNode, associatedPullRequests: { totalCount: 2, nodes: [pullNode] } },
    },
    {
      title: "base を変えた回数の無い",
      object: {
        ...commitNode,
        associatedPullRequests: {
          totalCount: 1,
          nodes: [{ ...pullNode, timelineItems: { totalCount: 1 } }],
        },
      },
    },
  ])("$title答えは読まない", ({ object }) => {
    expect(() => readMerge(mergeAnswer(object), MERGED)).toThrow("GitHub の答えを読めません");
  });

  it("GraphQL のエラーだけの答えは読まない", () => {
    expect(() => readMerge({ errors: [{ message: "x" }] }, MERGED)).toThrow(
      "GitHub の答えを読めません",
    );
  });
});

describe("readHeadPulls", () => {
  const own = { number: 7, headRefOid: HEAD };

  // ----- 正常系 -----
  it("両方の一覧にある PR は、1 つに数える", () => {
    expect(readHeadPulls(headPullsAnswer([own], [own]), HEAD)).toEqual([7]);
  });

  it("名前の違うブランチから作った、同じ head の PR も数える", () => {
    const other = { number: 8, headRefOid: HEAD };

    expect(readHeadPulls(headPullsAnswer([own], [own, other]), HEAD)).toEqual([7, 8]);
  });

  it("ブランチの名前からだけ見つかった、同じ head の PR も数える", () => {
    const other = { number: 8, headRefOid: HEAD };

    expect(readHeadPulls(headPullsAnswer([own, other], [own]), HEAD)).toEqual([7, 8]);
  });

  it("head の違う PR は数えない", () => {
    const other = { number: 8, headRefOid: OTHER };

    expect(readHeadPulls(headPullsAnswer([own, other], [own, other]), HEAD)).toEqual([7]);
  });

  // ----- 異常系 -----
  it("1 回の答えに全部が入っていなければ読まない", () => {
    expect(() => readHeadPulls(headPullsAnswer([own], [own], 1), HEAD)).toThrow("件数が合いません");
  });
});

describe("originOf", () => {
  // ----- 正常系 -----
  it("同じ木を調べた PR を選ぶ", () => {
    expect(originOf(MERGE, PUSH)).toEqual({
      found: true,
      origin: { base: BASE, head: HEAD, headBranch: "feature/a", pull: 7 },
    });
  });

  // ----- 選べないとき -----
  it.each<{ title: string; merge: Merge; reason: string }>([
    {
      title: "親が 1 つのコミット",
      merge: { ...MERGE, parents: MERGE.parents.slice(1) },
      reason: "親が 2 つの merge ではありません",
    },
    {
      title: "親が 3 つの merge",
      merge: { ...MERGE, parents: [...MERGE.parents, { sha: OTHER, tree: TREE }] },
      reason: "親が 2 つの merge ではありません",
    },
    {
      title: "PR の head と木が違う merge",
      merge: { ...MERGE, tree: OLD_TREE },
      reason: "merge の後の木が、PR の head の木と違います",
    },
    {
      title: "PR の無い merge",
      merge: { ...MERGE, pulls: [] },
      reason: "PR を 1 つに決められません",
    },
    {
      title: "2 つの PR につながる merge",
      merge: { ...MERGE, pulls: [PULL, PULL] },
      reason: "PR を 1 つに決められません",
    },
    {
      title: "merge されていない PR",
      merge: { ...MERGE, pulls: [{ ...PULL, merged: false }] },
      reason: "この merge を作った PR ではありません",
    },
    {
      title: "ほかのコミットで merge された PR",
      merge: { ...MERGE, pulls: [{ ...PULL, mergeCommit: OTHER }] },
      reason: "この merge を作った PR ではありません",
    },
    {
      title: "head が 2 番目の親と違う PR",
      merge: { ...MERGE, pulls: [{ ...PULL, head: OTHER }] },
      reason: "この merge を作った PR ではありません",
    },
    {
      title: "fork から作った PR",
      merge: { ...MERGE, pulls: [{ ...PULL, fork: true }] },
      reason: "fork から作った PR です",
    },
    {
      title: "base がほかのブランチの PR",
      merge: { ...MERGE, pulls: [{ ...PULL, base: "develop" }] },
      reason: "PR の base が、このブランチだけではありません",
    },
    {
      title: "途中で base を変えた PR",
      merge: { ...MERGE, pulls: [{ ...PULL, retargeted: 1 }] },
      reason: "PR の base が、このブランチだけではありません",
    },
  ])("$titleは選ばない", ({ merge, reason }) => {
    expect(originOf(merge, PUSH)).toEqual({ found: false, reason });
  });
});
