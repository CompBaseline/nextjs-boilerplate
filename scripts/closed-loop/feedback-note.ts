import { looksSecret } from "./candidates.js";
import { FINDING_KINDS, findingIn, IMPROVEMENT_SECTION, type Summary } from "./summarize.js";

export const FEEDBACK_NOTE_BYTES = 4096;

const NOTE =
  /^kind: ([a-z-]+)\n(?:## Friction\n([\s\S]*?)\n)?## Evidence\n([\s\S]*?)\n## Suggested Improvement\n([\s\S]*)$/;
const NON_PUBLIC = [
  /(?:^|\n)[ \t]*(?:#|>|\x60{3}|~{3})/,
  /(?![\n\t])[\p{Cc}\p{Default_Ignorable_Code_Point}\ufffd]/u,
  /:\/\//,
  /(?:^|[^\p{L}\p{N}_.-])(?:~\/|\$\{?HOME\}?\/|\/[^/\s])/iu,
  /(?:^|[^\p{L}\p{N}_.-])(?:[a-z]:[/\\]|\\\\)/iu,
];
const PLACEHOLDER = /^(?:n\/?a|none|tbd|todo|[-–—])\s*[.!。]?$/i;

/**
 * 公開できる保存所見を、起票時に使う分類と節に変換する。
 * @param note - 閉じた Codex の窓から読んだ所見
 * @returns 分類と根拠・改善案を持つ所見。起票条件を満たさなければ undefined
 */
export function parseCodexFinding(note: string): Summary | undefined {
  if (Buffer.byteLength(note) > FEEDBACK_NOTE_BYTES || looksSecret(note)) return undefined;
  const match = NOTE.exec(note.replaceAll("\r\n", "\n").trimEnd());
  if (match === null) return undefined;

  const [, label, friction, evidence, improvement] = match;
  const kind = FINDING_KINDS.find((entry) => entry === label);
  const grounds = findingIn(evidence?.trim());
  const suggestion = findingIn(improvement?.trim());
  if (kind === undefined || grounds === undefined || suggestion === undefined) return undefined;
  if (
    [friction ?? "", grounds, suggestion].some((text) =>
      NON_PUBLIC.some((pattern) => pattern.test(text)),
    ) ||
    [grounds, suggestion].some((text) => PLACEHOLDER.test(text))
  ) {
    return undefined;
  }

  return {
    kinds: [kind],
    sections: {
      ...(friction?.trim() ? { 摩擦: friction.trim() } : {}),
      根拠: grounds,
      [IMPROVEMENT_SECTION]: suggestion,
    },
    dropped: [],
  };
}
