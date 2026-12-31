import { describe, expect, it } from "vitest";

import {
  baseOverride,
  conflictedPaths,
  DIRTY_TREE_MESSAGE,
  invalidArguments,
  isBaselineStale,
  isDryRun,
  judgeMergeEnd,
  PROTECTED_BRANCH_MESSAGE,
  readPullRequestBase,
  readRefPresence,
  refuseDirtyTree,
  refuseProtectedBranch,
  USAGE_MESSAGE,
} from "./resolve";

describe("invalidArguments", () => {
  // ----- 正常系 -----
  it("引数なしを受け入れる", () => {
    expect(invalidArguments([])).toBeNull();
  });

  it("`--base=<ref>` と `--dry-run` を受け入れる", () => {
    expect(invalidArguments(["--base=release/v1.2.3", "--dry-run"])).toBeNull();
  });

  // ----- 異常系 -----
  it("知らない引数を使い方の 1 行にして返す", () => {
    expect(invalidArguments(["--force"])).toBe(`${USAGE_MESSAGE}: --force`);
  });

  it("知らない引数だけを並べ、解釈できたものは並べない", () => {
    expect(invalidArguments(["--dry-run", "--force", "extra"])).toBe(
      `${USAGE_MESSAGE}: --force extra`,
    );
  });
});

describe("baseOverride", () => {
  // ----- 正常系 -----
  it("`--base=<ref>` の値を返す", () => {
    expect(baseOverride(["--base=release/v1.2.3"])).toBe("release/v1.2.3");
  });

  it("前後の空白を落とす", () => {
    expect(baseOverride(["--base= release/v1.2.3 "])).toBe("release/v1.2.3");
  });

  it("複数回渡されたら最後の指定を採る", () => {
    expect(baseOverride(["--base=a", "--base=b"])).toBe("b");
  });

  // ----- 異常系 -----
  it("指定が無ければ null を返す", () => {
    expect(baseOverride(["--dry-run"])).toBeNull();
  });

  it("値が空の指定は指定と数えない", () => {
    expect(baseOverride(["--base=", "--base=   "])).toBeNull();
  });
});

describe("isDryRun", () => {
  // ----- 正常系 -----
  it("`--dry-run` が在れば true を返す", () => {
    expect(isDryRun(["--base=x", "--dry-run"])).toBe(true);
  });

  it("無ければ false を返す", () => {
    expect(isDryRun(["--base=x"])).toBe(false);
  });
});

describe("refuseProtectedBranch", () => {
  // ----- 正常系 -----
  it("フィーチャーブランチを通す", () => {
    expect(refuseProtectedBranch("feature/1234-add-login-form")).toBeNull();
  });

  it("前後の空白を落としてから見る", () => {
    expect(refuseProtectedBranch(" feature/x \n")).toBeNull();
  });

  // ----- 異常系 -----
  it.each(["production", "staging", "develop"])("保護ブランチ %s を拒む", (branch) => {
    expect(refuseProtectedBranch(branch)).toBe(`${PROTECTED_BRANCH_MESSAGE}（現在: ${branch}）`);
  });

  it.each(["release/v1.2.3", "hotfix/1234-cache"])("保護された族 %s を拒む", (branch) => {
    expect(refuseProtectedBranch(branch)).toBe(`${PROTECTED_BRANCH_MESSAGE}（現在: ${branch}）`);
  });

  it("名前が保護ブランチを接頭辞に持つだけの枝は通す", () => {
    expect(refuseProtectedBranch("feature/production-config")).toBeNull();
  });
});

describe("refuseDirtyTree", () => {
  // ----- 正常系 -----
  it("出力が空なら通す", () => {
    expect(refuseDirtyTree("")).toBeNull();
  });

  it("改行だけなら通す", () => {
    expect(refuseDirtyTree("\n\n")).toBeNull();
  });

  // ----- 異常系 -----
  it("変更が 1 行でもあれば拒む", () => {
    expect(refuseDirtyTree(" M src/app/page.tsx\n")).toBe(DIRTY_TREE_MESSAGE);
  });
});

describe("conflictedPaths", () => {
  // ----- 正常系 -----
  it("区切りごとに 1 パスで並べる", () => {
    expect(conflictedPaths("pnpm-lock.yaml\0src/model/session.ts\0")).toEqual([
      "pnpm-lock.yaml",
      "src/model/session.ts",
    ]);
  });

  it("空白、日本語、改行を含むパスも、そのまま返す", () => {
    expect(conflictedPaths("docs/手順 1.md \0a\nb.md\0")).toEqual(["docs/手順 1.md ", "a\nb.md"]);
  });

  it("衝突が無ければ空にする", () => {
    expect(conflictedPaths("")).toEqual([]);
  });
});

describe("readPullRequestBase", () => {
  // ----- 正常系 -----
  it("PR があれば、そのベースを返す", () => {
    expect(
      readPullRequestBase({ succeeded: true, exitCode: 0, stdout: "release/v1.2.3\n", stderr: "" }),
    ).toEqual({ kind: "found", base: "release/v1.2.3" });
  });

  it("PR が無いと gh が言ったときだけ、無いと読む", () => {
    expect(
      readPullRequestBase({
        succeeded: false,
        exitCode: 1,
        stdout: "",
        stderr: 'no pull requests found for branch "feature/x"\n',
      }),
    ).toEqual({ kind: "none" });
  });

  // ----- 異常系 -----
  it.each([
    [1, "HTTP 401: Bad credentials (https://api.github.com/graphql)"],
    [1, "error connecting to api.github.com"],
    [null, "spawnSync gh ENOENT"],
    [1, "could not list: no pull requests found"],
  ])("終了コード %s の「%s」は「PR が無い」と読まず、理由を返す", (exitCode, reason) => {
    expect(
      readPullRequestBase({ succeeded: false, exitCode, stdout: "", stderr: `${reason}\n` }),
    ).toEqual({ kind: "unknown", reason });
  });

  it("成功したのに答えが空なら、確かめられなかったと読む", () => {
    expect(readPullRequestBase({ succeeded: true, exitCode: 0, stdout: "\n", stderr: "" })).toEqual(
      {
        kind: "unknown",
        reason: "gh が空の答えを返しました",
      },
    );
  });
});

describe("readRefPresence", () => {
  // ----- 正常系 -----
  it("正常に終われば、在る", () => {
    expect(readRefPresence({ succeeded: true, exitCode: 0, stdout: "aaa\n", stderr: "" })).toBe(
      true,
    );
  });

  it("1 で終われば、無い", () => {
    expect(readRefPresence({ succeeded: false, exitCode: 1, stdout: "", stderr: "" })).toBe(false);
  });

  // ----- 異常系 -----
  it.each([null, 128])("終了コードが %s なら、無いとは読まない", (exitCode) => {
    expect(readRefPresence({ succeeded: false, exitCode, stdout: "", stderr: "" })).toBeNull();
  });
});

describe("judgeMergeEnd", () => {
  const MERGED = { succeeded: true, conflicted: [], inProgress: false, contained: true };

  // ----- 正常系 -----
  it("マージが終わり、履歴に入っていれば 0", () => {
    expect(judgeMergeEnd(MERGED)).toEqual({ exitCode: 0, reason: "取り込みました" });
  });

  // ----- 異常系 -----
  it.each([
    [1, ["a.ts"]],
    [2, ["a.ts", "b.ts"]],
  ])(
    "マージの途中で未解決のパスが %i 件あれば 1 で、件数と途中のままであることを言う",
    (count, conflicted) => {
      expect(
        judgeMergeEnd({ succeeded: false, conflicted, inProgress: true, contained: false }),
      ).toEqual({
        exitCode: 1,
        reason: `衝突（未解決のパスが ${count} 件。作業ツリーは MERGING のまま）`,
      });
    },
  );

  it("未解決のパスが無いのに落ちたら、衝突と言わずに 2", () => {
    expect(judgeMergeEnd({ ...MERGED, succeeded: false, contained: false })).toEqual({
      exitCode: 2,
      reason: "衝突ではない理由で、マージが終わりませんでした（マージの途中ではない）",
    });
  });

  it("成功で終わってもマージの途中のままなら、取り込んだと言わずに 2", () => {
    expect(judgeMergeEnd({ ...MERGED, inProgress: true })).toEqual({
      exitCode: 2,
      reason: "衝突ではない理由で、マージが終わりませんでした（作業ツリーは MERGING のまま）",
    });
  });

  it("成功で終わっても履歴に入っていなければ、取り込んだと言わずに 2", () => {
    expect(judgeMergeEnd({ ...MERGED, contained: false }).exitCode).toBe(2);
  });

  it("既に履歴に入っていた参照でも、マージが落ちていれば 2", () => {
    expect(judgeMergeEnd({ ...MERGED, succeeded: false }).exitCode).toBe(2);
  });

  it("未解決のパスが残っていても、マージの途中でなければ、続けられる衝突とは言わずに 2", () => {
    expect(
      judgeMergeEnd({ succeeded: false, conflicted: ["a.ts"], inProgress: false, contained: false })
        .exitCode,
    ).toBe(2);
  });

  it.each([
    ["未解決のパス", { conflicted: null }],
    ["マージの途中かどうか", { inProgress: null }],
  ])("%sを調べられなければ、マージが成功していても 2", (_, unknown) => {
    expect(judgeMergeEnd({ ...MERGED, ...unknown })).toEqual({
      exitCode: 2,
      reason: "マージの後の状態を調べられませんでした",
    });
  });
});

describe("isBaselineStale", () => {
  const POINTED = "160000 a1 0\tbaseline/images";

  // ----- 正常系 -----
  it("手元の版が指し先と違えば true、同じなら false", () => {
    expect(isBaselineStale(POINTED, "b2")).toBe(true);
    expect(isBaselineStale(POINTED, "a1")).toBe(false);
  });

  // ----- 異常系 -----
  it.each([
    ["手元の版を調べられない", POINTED, null],
    ["指し先が無い", "", "b2"],
    ["指し先が衝突している", "160000 a1 2\tbaseline/images\n160000 c3 3\tbaseline/images", "b2"],
  ])("%sなら、ずれているとは言わない", (_, stagedEntries, head) => {
    expect(isBaselineStale(stagedEntries, head)).toBe(false);
  });
});
