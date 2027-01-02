import { describe, expect, it } from "vitest";

import { issueTitle, parseIssueSections, renderIssueBody } from "./issue";
import { toObservation } from "./observation";
import type { WindowMarks } from "./phases";
import { findingIn, type Summary } from "./summarize";
import type { TranscriptCounts } from "./transcript";

function windowOf(marks: Record<string, readonly number[]>): WindowMarks {
  return { id: "w1788885163-abc", marks };
}

/** 読解の無い窓の本文。 */
function bodyOf(window: WindowMarks): string {
  return renderIssueBody(window, toObservation(window, undefined), undefined, "材料が無かった");
}

describe("issueTitle", () => {
  // ----- 正常系 -----
  it("窓 id と閉じた日を題にする", () => {
    expect(issueTitle(windowOf({ openedAt: [0], closedAt: [1788885163] }))).toBe(
      "[feedback] 開発の窓 w1788885163-abc（2026-09-09）",
    );
  });

  // ----- 異常系 -----
  it("閉じていない窓でも窓 id は落とさない", () => {
    expect(issueTitle(windowOf({ openedAt: [0] }))).toBe("[feedback] 開発の窓 w1788885163-abc");
  });
});

describe("renderIssueBody", () => {
  it("保存済みの Codex 所見を読解結果と区別し、根拠と改善案を読み戻せる", () => {
    const window = windowOf({ openedAt: [100], closedAt: [140] });
    const sections = { 根拠: "復元が失敗した。", 改善案: "失敗した段階を表示する。" };
    const body = renderIssueBody(
      window,
      { ...toObservation(window, undefined), client: "codex" },
      { sections, kinds: ["tooling"], dropped: [] },
      "保存済みの所見",
    );

    expect(body).toContain("Codex が作業中に保存した所見");
    expect(body).not.toContain("モデルの出力なし");
    expect(parseIssueSections(body)).toEqual(sections);
  });

  it("対象別の区間を表示し、負の区間は順序逆転として伝える", () => {
    const window = {
      ...windowOf({ openedAt: [100], closedAt: [300] }),
      phaseTargets: {
        "issue:21": { implStartedAt: [150], commitAt: [160] },
        "pr:42": { commitAt: [200], reviewStartedAt: [180] },
      },
    };
    const body = bodyOf(window);
    expect(body).toContain("| [issue:21] implStartedAt → commitAt | 10 秒 |");
    expect(body).toContain("| [pr:42] commitAt → reviewStartedAt | 順序が逆（20 秒） |");
  });

  it("失敗総数と固定分類ごとの件数を並べる", () => {
    const window = windowOf({ openedAt: [100], closedAt: [140] });
    const body = renderIssueBody(
      window,
      {
        ...toObservation(window, undefined),
        toolCalls: 3,
        toolFailures: 2,
        toolFailureBreakdown: [
          { tool: "shell", reason: "timeout", count: 1 },
          { tool: "other", reason: "unknown", count: 1 },
        ],
      },
      undefined,
      "読解を省いた",
    );
    expect(body).toContain("道具の呼び出し: 3 回（うち失敗 2）");
    expect(body).toContain("道具の失敗の内訳: shell / timeout 1 回");
    expect(body).toContain("道具の失敗の内訳: other / unknown 1 回");
  });

  it("Codex の発話数を表示し、未計測のツール失敗数をゼロにしない", () => {
    const window = windowOf({ openedAt: [100], commitAt: [120], closedAt: [140] });
    const body = renderIssueBody(
      window,
      { ...toObservation(window, undefined), client: "codex", humanPrompts: 3, toolCalls: 2 },
      undefined,
      "読解を省いた",
    );

    expect(body).toContain("人の発話: 3 回");
    expect(body).toContain("道具の呼び出し: 2 回（うち失敗 未計測）");
  });
  const full = windowOf({
    openedAt: [0],
    implStartedAt: [60],
    commitAt: [120, 180],
    closedAt: [240],
  });

  // ----- 正常系 -----
  it("使ったスキルと回数を並べる", () => {
    const body = renderIssueBody(
      full,
      { ...toObservation(full, undefined), skills: { commit: 2, "submit-pr": 1 } },
      undefined,
      "読解を省いた",
    );

    expect(body).toContain("- スキル: commit 2 回 / submit-pr 1 回");
    expect(bodyOf(full)).not.toContain("- スキル:");
  });

  it("機械が読み戻す区画を先頭に置く", () => {
    const body = bodyOf(full);

    expect(body).toContain("```yaml closed-loop");
    expect(body).toContain("windowId: w1788885163-abc");
  });

  it("区間と回数を並べる", () => {
    const body = bodyOf(full);

    expect(body).toContain("| openedAt → implStartedAt | 60 秒 |");
    expect(body).toContain("- commitAt: 2 回");
    expect(body).toContain("- reviewStartedAt: 0 回");
  });

  it("打刻の所見を並べる", () => {
    const body = bodyOf(windowOf({ openedAt: [0], prOpenedAt: [120], closedAt: [240] }));

    expect(body).toContain("**段が飛んでいる**");
  });

  it("公開後レビューを時系列で表示し、順序の所見を出さない", () => {
    const body = bodyOf(
      windowOf({
        openedAt: [0],
        commitAt: [20],
        prOpenedAt: [40],
        reviewStartedAt: [113],
        closedAt: [150],
      }),
    );

    expect(body).toContain("| prOpenedAt → reviewStartedAt | 73 秒 |");
    expect(body).toContain("打刻の所見なし");
  });

  it("読解が在れば、その節を並べる", () => {
    const summary: Summary = {
      sections: { 摩擦: "ゲートを 2 回回した", 改善案: "commit スキルへ寄せる" },
      kinds: ["skill"],
      dropped: [],
    };
    const body = renderIssueBody(full, toObservation(full, undefined), summary, "読解済み");

    expect(body).toContain("## 摩擦\n\nゲートを 2 回回した");
    expect(body).toContain("## 改善案\n\ncommit スキルへ寄せる");
    expect(body).toContain("## 根拠\n\nモデルの出力なし");
  });

  it("記録から数えた値が在れば、回数に添える", () => {
    const observation = toObservation(full, {
      commands: {},
      tools: { Read: 3 },
      toolErrors: 1,
      interruptions: 2,
      humanPrompts: 8,
      firstAt: 0,
      lastAt: 240,
    });
    const body = renderIssueBody(full, observation, undefined, "モデルを呼べなかった");

    expect(body).toContain("- 道具の呼び出し: 3 回（うち失敗 1）");
    expect(body).toContain("- 中断: 2 回");
  });

  it("記録が読めた窓は、道具の回数も並べる", () => {
    const counts: TranscriptCounts = {
      commands: {},
      tools: {},
      toolErrors: 1,
      interruptions: 2,
      humanPrompts: 4,
      firstAt: 0,
      lastAt: 240,
    };
    const body = renderIssueBody(full, toObservation(full, counts), undefined, "材料が無かった");

    expect(body).toContain("- 道具の呼び出し: 0 回（うち失敗 1）");
    expect(body).toContain("- 中断: 2 回");
  });

  it("Claude の従来の観測形式では失敗と中断の省略を 0 として並べる", () => {
    const observation = {
      windowId: "w1-x",
      openedAt: 0,
      closedAt: 240,
      phases: [],
      toolCalls: 5,
    } as const;
    const body = renderIssueBody(full, observation, undefined, "材料が無かった");

    expect(body).toContain("- 道具の呼び出し: 5 回（うち失敗 0）");
    expect(body).toContain("- 中断: 0 回");
  });

  it("打刻の所見が無ければ、その旨を書く", () => {
    // 段を飛ばさず順に閉じた窓。
    const body = bodyOf(
      windowOf({ openedAt: [0], commitAt: [60], reviewStartedAt: [120], closedAt: [180] }),
    );

    expect(body).toContain("打刻の所見なし");
  });

  // ----- 異常系 -----
  it("読めなかったことを「所見なし」へ倒さない", () => {
    expect(bodyOf(full)).toContain("読解なし — 材料が無かった");
    expect(
      renderIssueBody(full, toObservation(full, undefined), undefined, "モデルを呼べなかった"),
    ).toContain("読解なし — モデルを呼べなかった");
    expect(
      renderIssueBody(full, toObservation(full, undefined), undefined, "読解を省いた"),
    ).toContain("読解なし — 読解を省いて送出した");
  });

  it("落とした節、書かれなかった節、該当なしと書かれた節を区別する", () => {
    const summary: Summary = {
      sections: { 摩擦: "x", 人の介入: "該当なし" },
      kinds: [],
      dropped: ["根拠"],
    };
    const body = renderIssueBody(full, toObservation(full, undefined), summary, "読解済み");

    expect(body).toContain("## 根拠\n\n**この節は出口の関門で落とした**");
    expect(body).toContain("## 結果\n\nモデルの出力なし");
    expect(body).toContain("## 人の介入\n\n該当なし");
  });

  it("区間を作れない窓はそう書く", () => {
    expect(bodyOf(windowOf({ openedAt: [0] }))).toContain("区間なし（打刻が 1 つ以下）");
  });

  it("記録が読めなかった窓は欠測を示し、推定した回数を書かない", () => {
    const body = bodyOf(full);

    expect(body).toContain("セッション記録の観測: 未計測");
    expect(body).not.toContain("道具の呼び出し");
    expect(body).not.toContain("- 中断:");
  });
});

describe("parseIssueSections", () => {
  const PUBLISHED = [
    "## 改善案",
    "",
    "手順を 1 つにする",
    "",
    "## 根拠",
    "",
    "**この節は出口の関門で落とした**（秘密らしき形、または記録の逐語を含んでいた）。書かれなかったのではない。",
    "",
    "---",
    "",
    "上半分は打刻と記録から機械が数えた事実、下半分は手元のモデルが読んだ結果である（ADR 0160 決定 2）。",
    "所見の正はこの issue が持ち、リポジトリの中には置かない（同 決定 4）。",
    "改善が着地したらこの issue を閉じる —— 着地の記録を別に持たない（同 決定 1）。",
    "",
  ].join("\n");

  // ----- 正常系 -----
  it("投稿済みの本文から節だけを読み、末尾の説明を最後の節に含めない", () => {
    const sections = parseIssueSections(PUBLISHED);

    expect(sections["改善案"]).toBe("手順を 1 つにする");
    expect(findingIn(sections["根拠"])).toBeUndefined();
  });

  it("改行が CRLF に変わった本文も同じに読む", () => {
    expect(parseIssueSections(PUBLISHED.replaceAll("\n", "\r\n"))).toEqual(
      parseIssueSections(PUBLISHED),
    );
  });

  it("末尾の説明より後に人が足した文は残す", () => {
    expect(parseIssueSections(`${PUBLISHED}\n追記した根拠`)["根拠"]).toContain("追記した根拠");
  });

  it("改善案が末尾の説明を引用していても、本物の末尾だけを除く", () => {
    const [, footer = ""] = PUBLISHED.split("\n---\n");
    const sections = parseIssueSections(
      PUBLISHED.replace("手順を 1 つにする", `次の説明を短くする\n\n---\n${footer.trimEnd()}`),
    );

    expect(sections["改善案"]).toContain("所見の正は");
    expect(findingIn(sections["根拠"])).toBeUndefined();
  });

  it("いま書く本文でも、中身の無い最後の節を中身があると読まない", () => {
    const window = windowOf({ openedAt: [0] });
    const summary: Summary = { sections: { 改善案: "x" }, kinds: [], dropped: [] };
    const sections = parseIssueSections(
      renderIssueBody(window, toObservation(window, undefined), summary, "読解済み"),
    );

    expect(findingIn(sections["改善案"])).toBe("x");
    expect(findingIn(sections["根拠"])).toBeUndefined();
  });

  // ----- 異常系 -----
  it("節の無い本文からは何も読まない", () => {
    expect(parseIssueSections("本文だけ")).toEqual({});
  });
});
