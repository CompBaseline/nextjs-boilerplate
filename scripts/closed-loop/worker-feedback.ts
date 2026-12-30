import { isWindowId } from "./delivery.js";
import type { Observation } from "./observation.js";
import { type Period, withinPeriod } from "./period.js";
import { dropSecretSections, FINDING_KINDS, findingIn, type Summary } from "./summarize.js";

export const WORKER_SINK_LABEL = "feedback-worker-observations";
export const WORKER_SINK_MARKER = "<!-- closed-loop-worker-sink:v1 -->";
export const WORKER_OBSERVATION_MARKER = "<!-- closed-loop-worker-observation:v1 -->";

const WORKER_SECTIONS = new Map([
  ["Friction", "摩擦"],
  ["Evidence", "根拠"],
  ["Suggested Improvement", "改善案"],
]);
const TRUSTED_AUTHORS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/**
 * 担当窓の所見を既存の Feedback Issue 形式へ変換する。
 * @param raw - ローカルに保存したチェックポイント
 * @returns 既知の分類と公開可能な３節が揃った所見。不足や拒否があれば未定義
 */
export function parseWorkerFinding(raw: string): Summary | undefined {
  if (Buffer.byteLength(raw, "utf8") > 4096) return undefined;
  const [first, ...lines] = raw.trim().split(/\r?\n/u);
  const kind = FINDING_KINDS.find((candidate) => first === "kind: " + candidate);
  if (kind === undefined) return undefined;

  const groups = new Map<string, string[]>();
  let section: string[] | undefined;
  for (const line of lines) {
    const heading = /^## (.+)$/u.exec(line)?.[1];
    if (heading !== undefined) {
      const name = WORKER_SECTIONS.get(heading);
      if (name === undefined || groups.has(name)) return undefined;
      section = [];
      groups.set(name, section);
    } else if (section !== undefined) {
      section.push(line);
    } else if (line.trim() !== "") {
      return undefined;
    }
  }

  const sections = Object.fromEntries(
    [...groups].map(([name, content]) => [name, content.join("\n").trim()]),
  );
  if ([...WORKER_SECTIONS.values()].some((name) => findingIn(sections[name]) === undefined)) {
    return undefined;
  }

  const filtered = dropSecretSections(sections, []);
  return filtered.dropped.length === 0 ? { ...filtered, kinds: [kind] } : undefined;
}

/**
 * 専用 Issue 用の計測コメントを作る。
 * @param observation - 閉じた担当窓で計測した値
 * @returns 担当窓 ID、時刻、道具の計測値を持つコメント
 */
export function renderWorkerObservation(observation: Observation): string {
  const { windowId, openedAt, closedAt, toolCalls, toolFailures, interrupts } = observation;
  const lines = [
    WORKER_OBSERVATION_MARKER,
    "```yaml closed-loop",
    "window_id: " + windowId,
    "kind: cluster-worker",
  ];
  for (const [key, value] of [
    ["opened_at", openedAt],
    ["closed_at", closedAt],
    ["tool_calls", toolCalls],
    ["tool_failures", toolFailures],
    ["interrupts", interrupts],
  ]) {
    if (value != null) lines.push(key + ": " + value);
  }
  return [...lines, "summary_state: disabled", "```"].join("\n");
}

/**
 * 投稿者と交換形式を確認し、計測コメントを読む。
 * @param body - GitHub のコメント本文
 * @param authorAssociation - GitHub が返した投稿者区分
 * @returns 公開を許された投稿者による、形式が完全に一致する観測
 */
export function parseWorkerObservation(
  body: string,
  authorAssociation: string,
): Observation | undefined {
  if (!TRUSTED_AUTHORS.has(authorAssociation)) return undefined;
  const lines = body.split("\n");
  if (lines[0] !== WORKER_OBSERVATION_MARKER || lines[1] !== "```yaml closed-loop")
    return undefined;
  const windowId = /^window_id: (.+)$/u.exec(lines[2] ?? "")?.[1];
  if (windowId === undefined || !isWindowId(windowId)) return undefined;

  const values = new Map(
    lines.flatMap((line) => {
      const match = /^([a-z_]+): (0|[1-9][0-9]*)$/u.exec(line);
      return match?.[1] === undefined ? [] : [[match[1], Number(match[2])] as const];
    }),
  );
  const openedAt = values.get("opened_at") ?? null;
  const closedAt = values.get("closed_at");
  if (
    closedAt === undefined ||
    closedAt <= 0 ||
    [...values.values()].some((n) => !Number.isSafeInteger(n))
  ) {
    return undefined;
  }

  const toolCalls = values.get("tool_calls");
  const toolFailures = values.get("tool_failures");
  const interrupts = values.get("interrupts");
  const observation: Observation = {
    windowId,
    openedAt,
    closedAt,
    phases: [],
    ...(toolCalls === undefined ? {} : { toolCalls }),
    ...(toolFailures === undefined ? {} : { toolFailures }),
    ...(interrupts === undefined ? {} : { interrupts }),
  };
  return body === renderWorkerObservation(observation) ? observation : undefined;
}

/**
 * 対象期間内に閉じた担当窓を集計する。
 * @param observations - 確認済みの観測コメント
 * @param period - 両端を含む集計期間
 * @returns 窓 ID ごとに一度だけ数えた計測値と、道具を計測できた窓の件数
 */
export function countWorkerObservations(observations: Iterable<Observation>, period: Period) {
  const seen = new Set<string>();
  let measured = 0;
  let toolCalls = 0;
  let failures = 0;
  let interrupts = 0;

  for (const observation of observations) {
    const { windowId, closedAt } = observation;
    if (closedAt === null || !withinPeriod(closedAt, period) || seen.has(windowId)) continue;
    seen.add(windowId);
    if (observation.toolCalls !== undefined) measured += 1;
    toolCalls += observation.toolCalls ?? 0;
    failures += observation.toolFailures ?? 0;
    interrupts += observation.interrupts ?? 0;
  }

  return { windows: seen.size, measured, toolCalls, failures, interrupts };
}
