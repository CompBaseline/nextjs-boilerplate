import { z } from "zod";

const TOOLS = z.enum(["shell", "read", "edit", "web", "agent", "mcp", "other", "unknown"]);
const REASONS = z.enum(["permission", "timeout", "exit", "unknown"]);
const BREAKDOWN = z.array(
  z.strictObject({ tool: TOOLS, reason: REASONS, count: z.int().positive() }),
);

export type ToolFailure = z.infer<typeof BREAKDOWN>[number];

const TOOL_NAMES = new Map<string, ToolFailure["tool"]>([
  ["Bash", "shell"],
  ["exec_command", "shell"],
  ["write_stdin", "shell"],
  ["Read", "read"],
  ["Glob", "read"],
  ["Grep", "read"],
  ["Edit", "edit"],
  ["Write", "edit"],
  ["apply_patch", "edit"],
  ["WebFetch", "web"],
  ["WebSearch", "web"],
  ["web__run", "web"],
  ["Agent", "agent"],
  ["Task", "agent"],
  ["Skill", "agent"],
]);

/**
 * 観測済みの失敗を公開用の固定分類に加える。
 * @param failures - 道具と原因の分類ごとの件数
 * @param name - 同じ窓で呼び出し ID が一致した道具の名前
 * @param errorCode - 結果が明示したエラーコード
 * @param exitCode - 結果が明示した終了コード
 */
export function recordToolFailure(
  failures: Map<string, ToolFailure>,
  name: string | undefined,
  errorCode: unknown,
  exitCode?: unknown,
): void {
  const tool =
    name === undefined
      ? "unknown"
      : (TOOL_NAMES.get(name) ?? (name.startsWith("mcp__") ? "mcp" : "other"));
  const reason = toolFailureReason(errorCode, exitCode);
  const key = tool + ":" + reason;
  failures.set(key, { tool, reason, count: (failures.get(key)?.count ?? 0) + 1 });
}

/**
 * 結果が明示した値を公開用の原因分類に変換する。
 * @param errorCode - 結果のエラーコード
 * @param exitCode - 結果の終了コード
 * @returns 判別できた原因。確定できない場合は unknown
 */
export function toolFailureReason(errorCode: unknown, exitCode: unknown): ToolFailure["reason"] {
  if (errorCode === "FORBIDDEN" || errorCode === "PERMISSION_DENIED") return "permission";
  if (errorCode === "TIMEOUT" || errorCode === "ETIMEDOUT") return "timeout";
  if (typeof exitCode === "number" && Number.isInteger(exitCode) && exitCode !== 0) return "exit";
  return "unknown";
}

/**
 * 観測の総数と一致する失敗内訳を読む。
 * @param raw - 公開済み観測の内訳欄
 * @param total - 同じ観測で測った失敗数
 * @returns 固定分類と件数が揃った内訳。欠測や不整合なら undefined
 */
export function parseToolFailures(
  raw: string | undefined,
  total: number | undefined,
): ToolFailure[] | undefined {
  if (raw === undefined || total === undefined) return undefined;
  try {
    const result = BREAKDOWN.safeParse(JSON.parse(raw));
    if (!result.success) return undefined;
    const keys = new Set(result.data.map(({ tool, reason }) => tool + ":" + reason));
    const sum = result.data.reduce((count, failure) => count + failure.count, 0);
    return keys.size === result.data.length && sum === total ? result.data : undefined;
  } catch {
    return undefined;
  }
}
