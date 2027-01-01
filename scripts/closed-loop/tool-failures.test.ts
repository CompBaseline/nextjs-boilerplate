import { describe, expect, it } from "vitest";

import {
  parseToolFailures,
  recordToolFailure,
  type ToolFailure,
  toolFailureReason,
} from "./tool-failures";

describe("toolFailureReason", () => {
  it("終了コードで失敗を確定し、明示された専用の分類を優先する", () => {
    expect(toolFailureReason(undefined, 2)).toBe("exit");
    expect(toolFailureReason("TIMEOUT", 2)).toBe("timeout");
    expect(toolFailureReason(undefined, 0)).toBe("unknown");
  });
});

describe("recordToolFailure", () => {
  it("既知の道具と原因を組にして数え、非公開の名前や出力を保持しない", () => {
    const failures = new Map<string, ToolFailure>();
    recordToolFailure(failures, "Bash", "TIMEOUT");
    recordToolFailure(failures, "exec_command", "ETIMEDOUT");
    recordToolFailure(failures, "Bash", undefined, 2);
    recordToolFailure(failures, "mcp__private__example", "FORBIDDEN");
    recordToolFailure(failures, "private-tool", "private-error", 0);
    recordToolFailure(failures, undefined, "PERMISSION_DENIED");
    recordToolFailure(failures, "Read", undefined, "2");
    recordToolFailure(failures, "Read", undefined, 2.5);

    expect([...failures.values()]).toEqual([
      { tool: "shell", reason: "timeout", count: 2 },
      { tool: "shell", reason: "exit", count: 1 },
      { tool: "mcp", reason: "permission", count: 1 },
      { tool: "other", reason: "unknown", count: 1 },
      { tool: "unknown", reason: "permission", count: 1 },
      { tool: "read", reason: "unknown", count: 2 },
    ]);
  });
});

describe("parseToolFailures", () => {
  const group = { tool: "shell", reason: "timeout", count: 1 };
  const raw = JSON.stringify([group]);

  it("公開可能な分類と件数が同じ観測の失敗総数に一致する場合だけ読む", () => {
    expect(parseToolFailures(raw, 1)).toEqual([group]);
    expect(parseToolFailures(raw, 2)).toBeUndefined();
    expect(parseToolFailures(JSON.stringify([group, group]), 2)).toBeUndefined();
    expect(
      parseToolFailures(JSON.stringify([{ ...group, tool: "private-name" }]), 1),
    ).toBeUndefined();
  });

  it("旧形式や壊れた内訳を観測済みとして扱わない", () => {
    expect(parseToolFailures(undefined, 1)).toBeUndefined();
    expect(parseToolFailures(raw, undefined)).toBeUndefined();
    expect(parseToolFailures("[", 1)).toBeUndefined();
  });
});
