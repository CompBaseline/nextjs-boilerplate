import { describe, expect, it } from "vitest";

import { FEEDBACK_NOTE_BYTES, parseCodexFinding } from "./feedback-note";

const note = [
  "kind: tooling",
  "## Friction",
  "故障の理由が診断に出ない。",
  "## Evidence",
  "scripts/tool.ts の復元チェックが失敗した。",
  "## Suggested Improvement",
  "復元に失敗した段階を診断に表示する。",
].join("\n");

describe("parseCodexFinding", () => {
  it("公開できる所見を既存の分類と節に変換する", () => {
    expect(parseCodexFinding(note.replaceAll("\n", "\r\n"))).toEqual({
      kinds: ["tooling"],
      sections: {
        摩擦: "故障の理由が診断に出ない。",
        根拠: "scripts/tool.ts の復元チェックが失敗した。",
        改善案: "復元に失敗した段階を診断に表示する。",
      },
      dropped: [],
    });
    expect(parseCodexFinding(note.replace(/## Friction\n.*\n/, ""))?.sections).not.toHaveProperty(
      "摩擦",
    );
  });

  it.each([
    ["集計だけ", "道具の呼び出し 3 回"],
    ["上限超過", note + " ".repeat(FEEDBACK_NOTE_BYTES)],
    ["未知の分類", note.replace("kind: tooling", "kind: unknown")],
    ["根拠なし", note.replace("scripts/tool.ts の復元チェックが失敗した。", "")],
    ["空白だけの根拠", note.replace("scripts/tool.ts の復元チェックが失敗した。", "  ")],
    ["根拠が N/A", note.replace("scripts/tool.ts の復元チェックが失敗した。", "N/A")],
    [
      "根拠が空白付きの N/A",
      note.replace("scripts/tool.ts の復元チェックが失敗した。", "  N/A"),
    ],
    ["改善案なし", note.replace("復元に失敗した段階を診断に表示する。", "該当なし")],
    ["秘密情報らしき記述", `${note}\nDB_PASS=fixture-sensitive-value`],
    ["ローカルのパス", `${note}\n/Users/example/private.txt`],
    ["Windows のローカルパス", `${note}\nC:\\Users\\example\\private.txt`],
    ["外部 URL", `${note}\nhttps://example.com/private`],
    ["引用ブロック", `${note}\n> セッションの逐語`],
    ["制御文字", `${note}\u0000`],
    ["予定外の見出し", `${note}\n## 別の見出し`],
  ])("%s の所見を拒む", (_reason, text) => {
    expect(parseCodexFinding(text)).toBeUndefined();
  });
});
