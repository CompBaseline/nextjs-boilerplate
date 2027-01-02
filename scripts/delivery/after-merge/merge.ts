// merge のコミットを読み、同じ木を調べた PR を選ぶ。
import { count, flag, list, record, sha, text, unreadable } from "../../lib/actions-runs.ts";

/** merge のコミットと、GitHub がそれにつなげた PR を読む問い合わせ。 */
export const MERGE_QUERY = `query ($owner: String!, $name: String!, $sha: GitObjectID!) {
  repository(owner: $owner, name: $name) {
    object(oid: $sha) {
      ... on Commit {
        oid
        tree { oid }
        parents(first: 3) { totalCount nodes { oid tree { oid } } }
        associatedPullRequests(first: 10) {
          totalCount
          nodes {
            number
            merged
            mergeCommit { oid }
            headRefOid
            headRefName
            baseRefName
            isCrossRepository
            timelineItems(
              first: 1
              itemTypes: [BASE_REF_CHANGED_EVENT, AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT]
            ) { filteredCount }
          }
        }
      }
    }
  }
}`;

/** 同じ head の PR を探す問い合わせ。ブランチの名前とコミットの、両方から探す。 */
export const HEAD_PULLS_QUERY = `query ($owner: String!, $name: String!, $branch: String!, $head: GitObjectID!) {
  repository(owner: $owner, name: $name) {
    pullRequests(headRefName: $branch, first: 100) { totalCount nodes { number headRefOid } }
    object(oid: $head) {
      ... on Commit {
        associatedPullRequests(first: 100) { totalCount nodes { number headRefOid } }
      }
    }
  }
}`;

/** push されたコミットと、そのブランチ。 */
export type Push = { readonly sha: string; readonly branch: string };

/** コミットと、その木。 */
type Commit = { readonly sha: string; readonly tree: string };

/** merge のコミットにつながる PR。 */
type MergedPull = {
  readonly number: number;
  readonly merged: boolean;
  readonly mergeCommit: string | null;
  readonly head: string;
  readonly headBranch: string;
  readonly base: string;
  readonly fork: boolean;
  /** base を変えた回数。 */
  readonly retargeted: number;
};

/** push されたコミットの中身。 */
export type Merge = Commit & {
  /** 親。順に、merge 前のブランチの先頭と、PR の head。 */
  readonly parents: readonly Commit[];
  readonly pulls: readonly MergedPull[];
};

/** 同じ木を調べたはずの PR。 */
export type Origin = {
  /** merge 前のブランチの先頭。 */
  readonly base: string;
  readonly head: string;
  readonly headBranch: string;
  readonly pull: number;
};

/** PR を選んだ結果。選べなければ、その理由。 */
export type OriginAnswer =
  | { readonly found: true; readonly origin: Origin }
  | { readonly found: false; readonly reason: string };

/**
 * merge のコミットを読む。
 *
 * @param answer - {@link MERGE_QUERY} の答え
 * @param pushed - 頼んだコミット
 * @returns コミットの中身
 * @throws ほかのコミットのとき。一覧が欠けているとき。読めない項目があるとき
 */
export function readMerge(answer: unknown, pushed: string): Merge {
  const object = record(record(record(record(answer).data).repository).object);
  const own = commit(object);
  if (own.sha !== pushed) throw unreadable("頼んでいないコミットです");

  return {
    ...own,
    parents: connection(object.parents).map(commit),
    pulls: connection(object.associatedPullRequests).map(mergedPull),
  };
}

/**
 * 同じ head の PR を読む。
 *
 * @param answer - {@link HEAD_PULLS_QUERY} の答え
 * @param head - PR の head
 * @returns PR の番号。fork から作った PR も入る
 * @throws 一覧が欠けているとき。読めない項目があるとき
 */
export function readHeadPulls(answer: unknown, head: string): readonly number[] {
  const { object, pullRequests } = record(record(record(answer).data).repository);
  const numbers = [pullRequests, record(object).associatedPullRequests]
    .flatMap(connection)
    .map(record)
    .filter(({ headRefOid }) => sha(headRefOid) === head)
    .map(({ number }) => count(number));

  return [...new Set(numbers)];
}

/**
 * push されたコミットと同じ木を調べた PR を選ぶ。
 *
 * @remarks
 * PR の検査は、head と base を合わせた木で走る。base が違えば別の木を調べた結果になるので、base を
 * 一度でも変えた PR は選ばない。
 *
 * @param merge - push されたコミットの中身
 * @param push - push されたコミットと、そのブランチ
 * @returns 選んだ PR。選べなければ、その理由
 */
export function originOf(merge: Merge, push: Push): OriginAnswer {
  const [base, head, ...others] = merge.parents;
  if (base === undefined || head === undefined || others.length > 0) {
    return missing("親が 2 つの merge ではありません");
  }
  if (merge.tree !== head.tree) return missing("merge の後の木が、PR の head の木と違います");

  const [pull, ...rest] = merge.pulls;
  if (pull === undefined || rest.length > 0) return missing("PR を 1 つに決められません");
  if (!pull.merged || pull.mergeCommit !== merge.sha || pull.head !== head.sha) {
    return missing("この merge を作った PR ではありません");
  }
  if (pull.fork) return missing("fork から作った PR です");
  if (pull.base !== push.branch || pull.retargeted > 0) {
    return missing("PR の base が、このブランチだけではありません");
  }

  return {
    found: true,
    origin: { base: base.sha, head: head.sha, headBranch: pull.headBranch, pull: pull.number },
  };
}

/**
 * PR を選べなかった結果を作る。
 *
 * @param reason - 選べない理由
 * @returns 結果
 */
function missing(reason: string): OriginAnswer {
  return { found: false, reason };
}

/**
 * 1 回の答えに全部が入った一覧を読む。
 *
 * @param value - `totalCount` と `nodes` を持つ値
 * @returns 一覧の中身
 * @throws 一覧が欠けているとき
 */
function connection(value: unknown): readonly unknown[] {
  const { nodes, totalCount } = record(value);
  const items = list(nodes);
  if (count(totalCount) !== items.length) throw unreadable("件数が合いません");

  return items;
}

/**
 * コミットと、その木を読む。
 *
 * @param value - コミットの値
 * @returns コミットと木
 * @throws 読めない項目があるとき
 */
function commit(value: unknown): Commit {
  const { oid, tree } = record(value);

  return { sha: sha(oid), tree: sha(record(tree).oid) };
}

/**
 * merge のコミットにつながる PR を読む。
 *
 * @param value - PR の値
 * @returns PR
 * @throws 読めない項目があるとき
 */
function mergedPull(value: unknown): MergedPull {
  const pull = record(value);

  return {
    number: count(pull.number),
    merged: flag(pull.merged),
    mergeCommit: pull.mergeCommit === null ? null : sha(record(pull.mergeCommit).oid),
    head: sha(pull.headRefOid),
    headBranch: text(pull.headRefName),
    base: text(pull.baseRefName),
    fork: flag(pull.isCrossRepository),
    // `totalCount` は、種類で絞る前の数を返す。
    retargeted: count(record(pull.timelineItems).filteredCount),
  };
}
