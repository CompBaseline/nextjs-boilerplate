import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { preparePullRequestMerge, selectQueuedUpdate, updateBlocker } from "./index";

const originalPointer = "1".repeat(40);
const headPointer = "2".repeat(40);
const basePointer = "3".repeat(40);
let repository: string;

function git(args: string[], input?: string): string {
  return execFileSync("git", args, { cwd: repository, input, encoding: "utf8" }).trimEnd();
}

function commit(
  pointer: string | undefined,
  files: Record<string, string>,
  parent?: string,
): string {
  const entries = Object.entries(files).map(([name, content]) => {
    const blob = git(["hash-object", "-w", "--stdin"], content);
    return `100644 blob ${blob}\t${name}\n`;
  });
  if (pointer) {
    const baseline = git(["mktree", "--missing"], `160000 commit ${pointer}\timages\n`);
    entries.push(`040000 tree ${baseline}\tbaseline\n`);
  }
  const tree = git(["mktree"], entries.join(""));
  return git(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", "fixture"]);
}

describe("preparePullRequestMerge", { timeout: 30_000 }, () => {
  beforeEach(() => {
    const localGitVariables = execFileSync("git", ["rev-parse", "--local-env-vars"], {
      encoding: "utf8",
    })
      .trim()
      .split("\n");
    for (const name of localGitVariables) vi.stubEnv(name, undefined);
    repository = mkdtempSync(join(tmpdir(), "resolve-baseline-conflict-test-"));
    git(["init", "--quiet", "--object-format=sha1"]);
    git(["config", "user.name", "Test"]);
    git(["config", "user.email", "test@example.com"]);
  });

  afterEach(() => {
    rmSync(repository, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  it("基準画像だけを base に合わせ、両親の変更とコミットを残す", () => {
    const ancestor = commit(originalPointer, { "shared.ts": "common" });
    const head = commit(headPointer, { "shared.ts": "common", "head.ts": "head" }, ancestor);
    const base = commit(basePointer, { "shared.ts": "common", "base.ts": "base" }, ancestor);
    git(["checkout", "--quiet", "--detach", head]);

    const result = preparePullRequestMerge(repository, head, base, false);
    expect(result?.kind).toBe("baseline");
    const merge = result?.kind === "baseline" ? result.commit : undefined;
    expect(git(["rev-list", "--parents", "-n", "1", String(merge)])).toBe(
      `${merge} ${head} ${base}`,
    );
    expect(git(["ls-tree", String(merge), "--", "baseline/images"])).toBe(
      `160000 commit ${basePointer}\tbaseline/images`,
    );
    expect(git(["show", `${merge}:head.ts`])).toBe("head");
    expect(git(["show", `${merge}:base.ts`])).toBe("base");
    expect(git(["status", "--porcelain"])).toBe("");
    expect(git(["rev-parse", "HEAD"])).toBe(head);
  });

  it("ソースにも競合があれば解消しない", () => {
    const ancestor = commit(originalPointer, { "shared.ts": "common" });
    const head = commit(headPointer, { "shared.ts": "head" }, ancestor);
    const base = commit(basePointer, { "shared.ts": "base" }, ancestor);

    expect(preparePullRequestMerge(repository, head, base, false)).toBeUndefined();
    expect(preparePullRequestMerge(repository, head, base, true)).toBeUndefined();
  });

  it("ポインターだけを変更した PR は維持する", () => {
    const ancestor = commit(originalPointer, {});
    const head = commit(headPointer, {}, ancestor);
    const base = commit(basePointer, {}, ancestor);

    expect(preparePullRequestMerge(repository, head, base, false)).toBeUndefined();
  });

  it("submodule 定義の変更を伴う PR は維持する", () => {
    const ancestor = commit(originalPointer, {});
    const head = commit(headPointer, { ".gitmodules": "" }, ancestor);
    const base = commit(basePointer, {}, ancestor);

    expect(preparePullRequestMerge(repository, head, base, false)).toBeUndefined();
  });

  it("base でポインターが削除された競合は維持する", () => {
    const ancestor = commit(originalPointer, {});
    const head = commit(headPointer, { "head.ts": "head" }, ancestor);
    const base = commit(undefined, {}, ancestor);

    expect(preparePullRequestMerge(repository, head, base, false)).toBeUndefined();
  });

  it("競合がなければマージしない", () => {
    const ancestor = commit(originalPointer, {});
    const head = commit(originalPointer, { "head.ts": "head" }, ancestor);
    const base = commit(basePointer, {}, ancestor);

    expect(preparePullRequestMerge(repository, head, base, false)).toBeUndefined();
  });

  it("取り込み要求があり競合がなければ通常の更新を選ぶ", () => {
    const ancestor = commit(originalPointer, {});
    const head = commit(originalPointer, { "head.ts": "head" }, ancestor);
    const base = commit(basePointer, {}, ancestor);

    expect(preparePullRequestMerge(repository, head, base, true)).toEqual({ kind: "clean" });
  });

  it("取り込み要求があり head が最新の base を含めば次の更新を待つ", () => {
    const base = commit(originalPointer, {});
    const head = commit(originalPointer, { "head.ts": "head" }, base);

    expect(preparePullRequestMerge(repository, head, base, true)).toEqual({ kind: "current" });
    expect(preparePullRequestMerge(repository, head, base, false)).toBeUndefined();
  });
});

function pullRequest(number: number, queued = true) {
  return {
    number,
    state: "open",
    draft: false,
    head: { ref: `feature/change-${number}`, sha: "head", repo: { full_name: "example/repo" } },
    base: { ref: "release/v0.9.0", sha: "base" },
    labels: queued ? [{ name: "sync-before-merge" }] : [],
  };
}

describe("selectQueuedUpdate", () => {
  it("GitHub のマージキューが必須ならラベル付き PR の通常更新を選ばない", () => {
    const inspect = vi.fn(() => ({ kind: "clean" as const }));

    expect(selectQueuedUpdate([pullRequest(5)], inspect, true)).toBeUndefined();
    expect(inspect).not.toHaveBeenCalled();
  });

  it("保留中とラベルのない PR を外し、更新できる最初の1件を選ぶ", () => {
    const first = pullRequest(9);
    const candidates = [pullRequest(12), pullRequest(2, false), first, pullRequest(5)];
    const inspect = vi.fn((pr: { number: number }) =>
      pr.number === 5 ? undefined : { kind: "clean" as const },
    );

    expect(selectQueuedUpdate(candidates, inspect)).toEqual({ pr: first, plan: { kind: "clean" } });
    expect(inspect.mock.calls.map(([pr]) => pr.number)).toEqual([5, 9, 12]);
  });

  it("番号が後でも最新の base を含む待機 PR があれば別の更新を始めない", () => {
    const candidates = [pullRequest(5), pullRequest(9)];

    expect(
      selectQueuedUpdate(candidates, (pr) => ({ kind: pr.number === 9 ? "current" : "clean" })),
    ).toBeUndefined();
  });

  it("自動更新対象がすべて保留なら更新しない", () => {
    expect(selectQueuedUpdate([pullRequest(5), pullRequest(9)], () => undefined)).toBeUndefined();
  });
});

describe("updateBlocker", () => {
  const target = { repository: "example/repo", branch: "release/v0.9.0", base: "new-base" };
  const pr = pullRequest(5);
  const remote = { [target.branch]: target.base, [pr.head.ref]: pr.head.sha };

  /** リモートの先端を答える代わり。知らないブランチには、本物と同じく空文字列を返す。 */
  function headOf(heads: Record<string, string>) {
    return vi.fn((branch: string) => heads[branch] ?? "");
  }

  it("PR の応答にある base のコミットが古いままでも、更新を見送らない", () => {
    const stale = { ...pr, base: { ref: target.branch, sha: "old-base" } };

    expect(updateBlocker(stale, stale, target, headOf(remote))).toBeUndefined();
  });

  it.each([
    ["ドラフトに戻った", { draft: true }],
    ["閉じられた", { state: "closed" }],
    ["base のブランチが変わった", { base: { ref: "release/v1.0.0", sha: "new-base" } }],
  ])("%s PR は、リモートに照会せずに見送る", (_, change) => {
    const ask = headOf(remote);

    expect(updateBlocker(pr, { ...pr, ...change }, target, ask)).toBe(
      "自動更新の対象から外れました",
    );
    expect(ask).not.toHaveBeenCalled();
  });

  it.each([
    ["外れた", true, false],
    ["付いた", false, true],
  ])("取り込みのラベルが%s PR は見送る", (_, before, after) => {
    expect(
      updateBlocker(pullRequest(5, before), pullRequest(5, after), target, headOf(remote)),
    ).toBe("判定した後に sync-before-merge ラベルが変わりました");
  });

  it.each([
    ["ブランチ名", { ref: "feature/renamed" }],
    ["コミット", { sha: "pushed" }],
  ])("PR の応答で head の%sが変わっていれば見送る", (_, change) => {
    const current = { ...pr, head: { ...pr.head, ...change } };

    expect(updateBlocker(pr, current, target, headOf(remote))).toBe(
      "判定した後に head が更新されました",
    );
  });

  it("リモートの head が進んでいれば見送る", () => {
    const heads = { ...remote, [pr.head.ref]: "pushed" };

    expect(updateBlocker(pr, pr, target, headOf(heads))).toBe("判定した後に head が更新されました");
  });

  it("リモートの base が進んでいれば見送る", () => {
    const heads = { ...remote, [target.branch]: "newer-base" };

    expect(updateBlocker(pr, pr, target, headOf(heads))).toBe("判定した後に base が更新されました");
  });
});
