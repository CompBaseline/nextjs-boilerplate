import { describe, expect, it } from "vitest";

import { formatReport } from "./report";

const PASSED = { id: "lint", verdict: "success", advisory: false } as const;
const FAILED = { id: "typecheck", verdict: "failure", advisory: false } as const;
const MISSING = { id: "md-lint", verdict: "missing", advisory: false } as const;
const ADVICE = { id: "deferred-checks", verdict: "failure", advisory: true } as const;

describe("formatReport", () => {
  // --- 正常系 -------------------------------------------------------

  it("全部通っていれば、結論の一覧だけにする", () => {
    expect(formatReport([PASSED], () => "読まれない記録")).toBe("✅ 通過: lint\n");
  });

  it("通っていない検査だけ、一覧の後ろに記録を付ける", () => {
    const report = formatReport([PASSED, FAILED, MISSING, ADVICE], (id) => `${id} の記録\n`);

    expect(report).toBe(
      [
        "✅ 通過: lint",
        "❌ 失敗: typecheck",
        "❌ 結論なし（走っていない）: md-lint",
        "❌ 失敗: deferred-checks",
        "",
        "===== typecheck =====",
        "typecheck の記録",
        "",
        "===== md-lint =====",
        "md-lint の記録",
        "",
      ].join("\n"),
    );
  });

  // --- 異常系 -------------------------------------------------------

  it("長い記録は、どの検査の分も末尾を残して、全体を上限に収める", () => {
    const report = formatReport(
      [PASSED, FAILED, MISSING],
      (id) => `先頭${"x".repeat(50_000)}${id}の末尾`,
    );

    expect(report.length).toBeLessThanOrEqual(40_001);
    expect(report.length).toBeGreaterThan(39_000);
    expect(report).toContain("typecheckの末尾");
    expect(report).toContain("md-lintの末尾");
    expect(report).not.toContain("先頭");
  });
});
