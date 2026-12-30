import { describe, expect, it } from "vitest";

import {
  leftoverTagSteps,
  missingNotesSteps,
  planReleaseTag,
  releaseNotesPath,
  remoteTagNames,
} from "./tag";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const NOTES = "# v1.3.0\n\n## 変更\n\n- 一覧を足した\n";

/** 手順のうち、走らせるコマンドだけを 1 行ずつ並べる。 */
function commandsOf(steps: ReturnType<typeof planReleaseTag>["tag"]): string[] {
  return steps.flatMap((step) =>
    step.kind === "run" ? [[step.command, ...step.args].join(" ")] : [],
  );
}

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

  // ----- 異常系 -----
  it("タグが 1 つも無ければ空を返す", () => {
    expect(remoteTagNames("")).toEqual([]);
  });
});

describe("leftoverTagSteps", () => {
  // ----- 正常系 -----
  it("手元にだけ残ったタグの、消し方を示す", () => {
    expect(leftoverTagSteps("v1.3.0")).toContainEqual({
      kind: "log",
      message: expect.stringContaining("git tag -d v1.3.0"),
    });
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
        args: ["push", "--no-follow-tags", "origin", "refs/tags/v1.3.0"],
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
          "owner/app",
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

  it("手元のブランチも作業ツリーも動かさない", () => {
    expect(commandsOf([...plan.tag, ...plan.push, ...plan.publish])).not.toContainEqual(
      expect.stringMatching(/^git (switch|checkout|reset|restore|clean)/),
    );
  });

  // ----- 異常系 -----
  it("送れたか分からないときは、確かめ方と、どちらの場合の続きも示す", () => {
    const shown = plan.pushFailure
      .map((step) => (step.kind === "log" ? step.message : ""))
      .join("\n");

    expect(shown).toContain("git ls-remote origin refs/tags/v1.3.0");
    expect(shown).toContain("git tag -d v1.3.0");
    expect(shown).toContain("gh release create v1.3.0 --repo owner/app");
  });

  it("Release だけを作れなかったら、残りの 1 手を示す", () => {
    expect(plan.publishFailure).toContainEqual({
      kind: "log",
      message: `   git show ${COMMIT}:.github/release/v1.3.0.md | gh release create v1.3.0 --repo owner/app --verify-tag --title v1.3.0 --notes-file -`,
    });
  });
});
