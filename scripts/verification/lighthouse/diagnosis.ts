// 測った結果から「なぜその値になったか」を引く。数値そのものは budget.ts が判定する。

import type { ObservedPaint } from "./budget";
import { readPaint } from "./metrics";

/** 画素が動いた要素 1 つ。 */
export type ShiftedElement = {
  /** その要素が寄与した CLS。 */
  readonly score: number;
  /** 掴むための selector。 */
  readonly selector: string;
  readonly finalTop: number;
  readonly height: number;
};

/** 起動時に実行した script 1 つ。 */
type BootupScript = {
  readonly url: string;
  /** 解析・実行の合計 (ms)。 */
  readonly total: number;
  /** そのうち実行 (ms)。 */
  readonly scripting: number;
};

/** 1 画面ぶんの見立て。 */
export type Diagnosis = {
  readonly screen: string;
  readonly viewportHeight: number;
  readonly shifted: readonly ShiftedElement[];
  readonly bootup: readonly BootupScript[];
  /** 試行ごとの実測の描画。読めなかった試行は `null`。 */
  readonly paints: readonly (ObservedPaint | null)[];
};

type Lhr = {
  audits?: Record<string, { details?: { items?: unknown[] } } | undefined>;
  configSettings?: { screenEmulation?: { height?: number } };
};

const SHIFT_AUDIT = "layout-shifts";
const BOOTUP_AUDIT = "bootup-time";

/** このモジュールが自分で読む audit の id。実測の描画のぶんは `metrics.ts` が持つ。 */
export const DIAGNOSIS_AUDITS: readonly string[] = [SHIFT_AUDIT, BOOTUP_AUDIT];

/**
 * 画面 1 つの、試行ごとの結果のファイルを選ぶ。
 *
 * @param names - 出力先にあるファイルの名前
 * @param screen - 画面の名前
 * @returns 試行の順に並べたファイルの名前
 */
export function runFilesOf(names: readonly string[], screen: string): string[] {
  return names
    .flatMap((name) => {
      const [, owner, run] = /^(.+)-(\d+)\.json$/.exec(name) ?? [];

      return owner === screen ? [{ name, run: Number(run) }] : [];
    })
    .toSorted((left, right) => left.run - right.run)
    .map(({ name }) => name);
}

/**
 * 監査 1 つの明細を取り出す。
 *
 * @param lhr - Lighthouse の結果
 * @param audit - 監査の名前
 * @returns 明細の並び。監査か明細が無ければ空
 */
function itemsOf(lhr: Lhr, audit: string): unknown[] {
  return lhr.audits?.[audit]?.details?.items ?? [];
}

/**
 * 押し下げられた距離を、寄与した CLS から逆算する。
 *
 * @remarks
 * 要素が下へ押されて表示領域から出た場合を対象に、画面幅を占める要素が垂直に動いたと仮定して
 * 移動前の位置を推定する。報告されたスコアに近い候補がある場合だけ返す。
 *
 * @param element - 動いた要素
 * @param viewportHeight - viewport の高さ
 * @returns 動く前の位置と動いた距離。解けなければ `undefined`
 */
export function estimateShift(
  element: ShiftedElement,
  viewportHeight: number,
): { readonly before: number; readonly distance: number } | undefined {
  if (element.finalTop < viewportHeight || viewportHeight <= 0) {
    return undefined;
  }

  let best: { before: number; distance: number } | undefined;
  let bestGap = Number.POSITIVE_INFINITY;

  for (let before = 0; before < viewportHeight; before += 1) {
    const visible = Math.min(viewportHeight, before + element.height) - before;
    const distance = element.finalTop - before;
    const gap = Math.abs((visible / viewportHeight) * (distance / viewportHeight) - element.score);

    if (gap < bestGap) {
      bestGap = gap;
      best = { before, distance };
    }
  }

  // 解けたと言えるのは、寄与した CLS を 1% の精度で再現できたときだけ。
  return bestGap <= element.score * 0.01 ? best : undefined;
}

/**
 * LHR から見立てを引く。
 *
 * @param screen - 画面の名前
 * @param lhr - 動いた要素と script を読む、Lighthouse の結果
 * @param runs - 実測の描画を読む、同じ画面の全試行の結果
 * @defaultValue `runs` は `lhr` の 1 回だけ
 * @returns 1 画面ぶんの見立て
 */
export function readDiagnosis(
  screen: string,
  lhr: Lhr,
  runs: readonly unknown[] = [lhr],
): Diagnosis {
  const shifted = itemsOf(lhr, SHIFT_AUDIT).flatMap((raw) => {
    const item = raw as { score?: number; node?: { selector?: string; boundingRect?: unknown } };
    const rect = item.node?.boundingRect as { top?: number; height?: number } | undefined;

    return item.score === undefined || rect?.top === undefined || rect.height === undefined
      ? []
      : [
          {
            score: item.score,
            selector: item.node?.selector ?? "(要素不明)",
            finalTop: rect.top,
            height: rect.height,
          },
        ];
  });

  const bootup = itemsOf(lhr, BOOTUP_AUDIT).flatMap((raw) => {
    const item = raw as { url?: string; total?: number; scripting?: number };

    return item.url === undefined || item.total === undefined
      ? []
      : [{ url: item.url, total: item.total, scripting: item.scripting ?? 0 }];
  });

  return {
    screen,
    viewportHeight: lhr.configSettings?.screenEmulation?.height ?? 0,
    shifted,
    bootup,
    paints: runs.map(readPaint),
  };
}

/** 上位いくつまで script を挙げるか。 */
const BOOTUP_LIMIT = 3;

/**
 * 見立てを人が読む形にする。
 *
 * @param diagnosis - 1 画面ぶんの見立て
 * @returns 表示用の複数行の文字列
 */
export function formatDiagnosis(diagnosis: Diagnosis): string {
  const lines = [`📄 ${diagnosis.screen}`];

  if (diagnosis.shifted.length === 0) {
    lines.push("  画素は動いていません。");
  } else {
    lines.push("  動いた要素:");

    for (const element of diagnosis.shifted) {
      lines.push(`    ${element.score.toFixed(4)}  ${element.selector}`);

      const moved = estimateShift(element, diagnosis.viewportHeight);

      if (moved !== undefined) {
        lines.push(
          `      確定後 top=${element.finalTop} ← 動く前 top≈${moved.before}` +
            `（約 ${moved.distance} px 押し下げ）`,
        );
      }
    }
  }

  if (diagnosis.bootup.length > 0) {
    lines.push("  起動時に実行した script:");

    for (const script of [...diagnosis.bootup]
      .sort((left, right) => right.total - left.total)
      .slice(0, BOOTUP_LIMIT)) {
      lines.push(
        `    ${Math.round(script.total)} ms（実行 ${Math.round(script.scripting)} ms）  ${script.url}`,
      );
    }
  }

  for (const [index, paint] of diagnosis.paints.entries()) {
    lines.push(`  実測の描画（${index + 1} 回目）: ${describePaint(paint)}`);
  }

  return lines.join("\n");
}

/**
 * 実測の描画 1 つを、人が読む 1 行にする。
 *
 * @param paint - 実測の描画
 * @returns 時刻と対象の要素。読めなければその旨
 */
function describePaint(paint: ObservedPaint | null): string {
  if (paint === null) {
    return "取れませんでした";
  }

  const times = `最初 ${Math.round(paint.fcpMs)} ms / 最大 ${Math.round(paint.lcpMs)} ms`;

  return `${times} / 対象 ${paint.element ?? "取れませんでした"}`;
}
