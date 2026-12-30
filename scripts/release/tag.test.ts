import { describe, expect, it } from "vitest";

import {
  isSentTag,
  leftoverTagSteps,
  missingNotesSteps,
  planReleaseTag,
  releaseNotesPath,
  remoteTagNames,
} from "./tag";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const NOTES = "# v1.3.0\n\n## 変更\n\n- 一覧を足した\n";

describe("releaseNotesPath", () => {
  // ----- 正常系 -----
  it("版から .github/release の下のパスを作る", () => {
    expect(releaseNotesPath("v1.3.0")).toBe(".github/release/v1.3.0.md");
  });
});

describe("remoteTagNames", () => {
  // ----- 正常系 -----
  it("origin の答えから、タグの名前だけを並べる", () => {
    const output = `${COMMIT}\trefs/tags/v1.2.3\n${COMMIT}\trefs/tags/v1.2.4\n`;

    expect(remoteTagNames(output)).toEqual(["v1.2.3", "v1.2.4"]);
  });

  it("タグが 1 つも無ければ空を返す", () => {
    expect(remoteTagNames("")).toEqual([]);
  });

  // ----- 異常系 -----
  it("ref の行でない文は、タグと読まない", () => {
    expect(remoteTagNames("warning: refs/tags/v9.9.9 を読めません\n")).toEqual([]);
  });
});

describe("leftoverTagSteps", () => {
  // ----- 正常系 -----
  it("手元にだけ残ったタグの消し方を、案内だけで示す", () => {
    expect(leftoverTagSteps("v1.3.0")).toEqual([
      {
        kind: "log",
        message: "❌ タグ v1.3.0 が手元にだけあります。前の実行で送れなかった物かもしれません。",
      },
      {
        kind: "log",
        message:
          "   中身を確かめ、要らなければ git tag -d v1.3.0 で消してから、やり直してください。",
      },
    ]);
  });
});

describe("isSentTag", () => {
  // ----- 正常系 -----
  it("origin と手元のタグが同じ SHA なら true", () => {
    expect(isSentTag(COMMIT, COMMIT)).toBe(true);
  });

  // ----- 異常系 -----
  it.each([null, "f".repeat(40)])("origin のタグが %s なら false", (remote) => {
    expect(isSentTag(remote, COMMIT)).toBe(false);
  });
});

describe("missingNotesSteps", () => {
  // ----- 正常系 -----
  it("無かったリリースノートのパスを挙げる", () => {
    expect(missingNotesSteps("v1.3.0")).toEqual([
      {
        kind: "log",
        message: "❌ .github/release/v1.3.0.md が存在しません。タグとリリースをスキップしました。",
      },
    ]);
  });
});

describe("planReleaseTag", () => {
  const plan = planReleaseTag({
    next: "v1.3.0",
    commit: COMMIT,
    notes: NOTES,
    repository: "owner/app",
  });

  // ----- 正常系 -----
  it("渡されたコミットへ、ノートをそのまま注釈にしてタグを打つ", () => {
    expect(plan.tag).toEqual([
      {
        kind: "run",
        command: "git",
        args: ["tag", "-a", "v1.3.0", "--cleanup=verbatim", "-F", "-", COMMIT],
        input: NOTES,
      },
    ]);
  });

  it("打ったタグだけを送る", () => {
    expect(plan.push).toEqual([
      {
        kind: "run",
        command: "git",
        args: ["push", "--no-follow-tags", "origin", "refs/tags/v1.3.0:refs/tags/v1.3.0"],
      },
    ]);
  });

  it("送ったタグから、注釈と同じ中身で Release を作る", () => {
    expect(plan.publish).toEqual([
      {
        kind: "run",
        command: "gh",
        args: [
          "release",
          "create",
          "v1.3.0",
          "--repo",
          "github.com/owner/app",
          "--verify-tag",
          "--title",
          "v1.3.0",
          "--notes-file",
          "-",
        ],
        input: NOTES,
      },
      { kind: "log", message: "✅ タグを打ちました v1.3.0 on production HEAD" },
    ]);
  });

  // ----- 異常系 -----
  it("失敗したときの行は、案内を出すだけで何も走らせない", () => {
    const steps = [...plan.pushFailure, ...plan.publishFailure];

    expect(steps.map(({ kind }) => kind)).toEqual(steps.map(() => "log"));
  });

  it("送れたか分からないときは、2 つの値の比べ方と、場合ごとの続きを示す", () => {
    expect(plan.pushFailure.map((step) => (step.kind === "log" ? step.message : step))).toEqual([
      "❌ タグ v1.3.0 を送れたことを確かめられません。次の 2 つを比べてください。",
      "   git ls-remote --refs origin refs/tags/v1.3.0",
      "   git rev-parse refs/tags/v1.3.0",
      "1 つ目がエラーなら、まだ分かりません。タグを消さず、つながってから比べてください。",
      "エラーが無く、refs/tags/v1.3.0 の行も無ければ、送れていません。git tag -d v1.3.0 で消してから、やり直してください。",
      "同じ値なら、送れています。やり直さず、残りの 1 手を打ってください。",
      `   git show ${COMMIT}:.github/release/v1.3.0.md | gh release create v1.3.0 --repo github.com/owner/app --verify-tag --title v1.3.0 --notes-file -`,
      "違う値か、比べられないなら、何も打たないでください。同じ版を送った人がいないかを、先に確かめてください。",
    ]);
  });

  it("Release だけを作れなかったら、残りの 1 手を示す", () => {
    expect(plan.publishFailure).toContainEqual({
      kind: "log",
      message: `   git show ${COMMIT}:.github/release/v1.3.0.md | gh release create v1.3.0 --repo github.com/owner/app --verify-tag --title v1.3.0 --notes-file -`,
    });
  });
});
