// どの窓を送出済みかを覚える索引の判定。読み書きは入口([send/index.ts](send/index.ts))が持つ。
//
// `.agents/private/` に置く索引は再構築できる。送出済みか再確認する際は GitHub の窓 ID を使う。

import type { Observation } from "./observation.js";
import { isSubstantive, markAt, type WindowMarks } from "./phases.js";
import { toRepoSlug } from "./remote.js";
import type { Summary } from "./summarize.js";

export type RecordedFinding<Measured> =
  | { readonly kind: "ready"; readonly summary: Summary; readonly measured: Measured }
  | { readonly kind: "missing" | "invalid" | "unreadable" };

export type SentEntry = {
  /** 送出先の `owner/repo`（小文字）。宛先を記録していなかった頃の項目には無い。 */
  readonly repository?: string;
  readonly windowId: string;
  readonly issue: number;
  readonly workerObservation?: true;
  readonly sentAt: number;
};

/** 索引全体。窓 id を鍵にする。 */
export type SentIndex = {
  readonly entries: readonly SentEntry[];
};

type IssueOccupant = Pick<SentEntry, "repository" | "issue" | "workerObservation">;

/**
 * 2 つの項目が、同じ issue を指しうるか。
 *
 * @param a - 比べる項目
 * @param b - 比べる項目
 * @returns 番号が同じで、宛先も同じか、どちらかの宛先が分からなければ真
 */
function mayShareIssue(a: IssueOccupant, b: IssueOccupant): boolean {
  return (
    !a.workerObservation &&
    !b.workerObservation &&
    a.issue === b.issue &&
    (a.repository === undefined ||
      b.repository === undefined ||
      a.repository.toLowerCase() === b.repository.toLowerCase())
  );
}

/**
 * その issue を既に使っている窓を探す。
 *
 * @param index - 送出済みの索引
 * @param target - 調べる宛先と issue の番号
 * @returns 窓の ID。無ければ undefined
 */
export function occupantOf(index: SentIndex, target: IssueOccupant): string | undefined {
  return index.entries.find((entry) => mayShareIssue(entry, target))?.windowId;
}

/**
 * 索引に書かれた宛先が、リポジトリの綴りか。
 *
 * @param value - 索引の項目から読んだ値
 * @returns `owner/repo` の形なら真
 */
function isRepository(value: unknown): value is string {
  return typeof value === "string" && toRepoSlug(`https://github.com/${value}`) === value;
}

/**
 * 送出済み索引の妥当性を検証する。
 *
 * @remarks
 * 一部でも失われた索引を未送信の根拠にすると重複送出につながります。
 *
 * @param raw - JSON として読んだ索引
 * @returns 妥当な索引。旧来の時刻省略は 0
 * @throws 索引の形式または窓と Issue の対応が不正なとき
 */
export function parseSent(raw: unknown): SentIndex {
  if (typeof raw !== "object" || raw === null) {
    throw new SyntaxError("送出索引が不正です");
  }

  const entries = (raw as { entries?: unknown }).entries;

  if (!Array.isArray(entries)) {
    throw new SyntaxError("送出索引が不正です");
  }

  const windows = new Set<string>();
  const issues = new Map<number, IssueOccupant[]>();
  return {
    entries: entries.map((entry) => {
      if (typeof entry !== "object" || entry === null) {
        throw new SyntaxError("送出索引に不正な項目があります");
      }

      const { repository, windowId, issue, sentAt, workerObservation } = entry as Record<
        string,
        unknown
      >;

      if (
        (repository !== undefined && !isRepository(repository)) ||
        (workerObservation !== undefined && workerObservation !== true) ||
        typeof windowId !== "string" ||
        windowId === "" ||
        windows.has(windowId) ||
        typeof issue !== "number" ||
        !Number.isSafeInteger(issue) ||
        issue < 1 ||
        (sentAt !== undefined &&
          (typeof sentAt !== "number" || !Number.isSafeInteger(sentAt) || sentAt < 0))
      ) {
        throw new SyntaxError("送出索引に不正な項目があります");
      }

      const destination = repository === undefined ? {} : { repository: repository.toLowerCase() };
      const sameNumber = issues.get(issue) ?? [];

      const worker: Pick<SentEntry, "workerObservation"> =
        workerObservation === true ? { workerObservation } : {};
      if (sameNumber.some((other) => mayShareIssue(other, { ...destination, issue, ...worker }))) {
        throw new SyntaxError("送出索引に不正な項目があります");
      }

      windows.add(windowId);
      issues.set(issue, [...sameNumber, { ...destination, issue, ...worker }]);
      return { ...destination, ...worker, windowId, issue, sentAt: sentAt ?? 0 };
    }),
  };
}

/**
 * 閉じた未送出の窓を、試行印、保存所見、または窓の観測から選ぶ。
 *
 * @param windows - 作業窓の一覧。
 * @param index - 送出済みの窓の索引。
 * @param measure - 段階打刻がない窓に帰属する観測を読む。
 * @param attempted - 投稿結果が未確認の試行印が残っている窓か。
 * @param recorded - Codex の保存所見の判定。通常の観測で選ぶ窓なら undefined。
 * @returns 送出・照合候補、理由ごとの対象外件数、必要な所見や観測を読めない窓。
 * @remarks
 * 段階打刻がなくても確認できた失敗・中断を拾います。両方を確認して 0 件だった場合と欠測を分けます。
 * 試行印が残る窓は所見や観測を読み直さずに候補へ残します。記録が消えても、投稿済みかもしれない窓の照合を続けるためです。
 */
export function selectSendWindows<
  T extends WindowMarks & { readonly worker?: unknown },
  Measured extends { readonly observation: Pick<Observation, "toolFailures" | "interrupts"> },
>(
  windows: readonly T[],
  index: SentIndex,
  measure: (window: T) => Measured,
  attempted: (window: T) => boolean = () => false,
  recorded: (window: T) => RecordedFinding<Measured> | undefined = () => undefined,
) {
  const known = new Set(index.entries.map((entry) => entry.windowId));
  const pending: { window: T; measured?: Measured; finding?: Summary }[] = [];
  const unreadable: T[] = [];
  const excluded = {
    sent: 0,
    open: 0,
    noStumble: 0,
    unmeasured: 0,
    missing: 0,
    invalid: 0,
    unreadable: 0,
  };

  for (const window of windows) {
    if (known.has(window.id)) {
      excluded.sent += 1;
    } else if (markAt(window, "closedAt") === null) {
      excluded.open += 1;
    } else if (window.worker !== undefined || attempted(window)) {
      pending.push({ window });
    } else {
      const finding = recorded(window);
      if (finding !== undefined && finding.kind !== "ready") {
        excluded[finding.kind] += 1;
        if (finding.kind === "unreadable") unreadable.push(window);
        continue;
      }
      const saved = finding === undefined ? {} : { finding: finding.summary };
      if (isSubstantive(window)) {
        pending.push(
          finding === undefined ? { window } : { window, ...saved, measured: finding.measured },
        );
        continue;
      }
      const measured = finding?.measured ?? measure(window);
      const { toolFailures, interrupts } = measured.observation;
      if (
        (toolFailures !== undefined && toolFailures > 0) ||
        (interrupts !== undefined && interrupts > 0)
      ) {
        pending.push({ window, ...saved, measured });
      } else if (toolFailures === undefined || interrupts === undefined) {
        excluded.unmeasured += 1;
        unreadable.push(window);
      } else {
        excluded.noStumble += 1;
      }
    }
  }

  return { pending, excluded, unreadable };
}

/**
 * 送出済みを 1 件足す。同じ窓が既に在れば置き換える。
 *
 * @param index - 足す前の索引
 * @param entry - 足す項目
 * @returns 足した後の索引
 * @throws 別の窓が、同じ宛先か宛先の分からない項目で、同じ番号を使っているとき
 */
export function withSent(index: SentIndex, entry: SentEntry): SentIndex {
  const others = index.entries.filter((item) => item.windowId !== entry.windowId);

  if (occupantOf({ entries: others }, entry) !== undefined) {
    throw new SyntaxError("送出索引に不正な項目があります");
  }

  return { entries: [...others, entry] };
}
