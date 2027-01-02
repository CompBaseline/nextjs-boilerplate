import { z } from "zod";

import type { MetricKey, MetricValues, ObservedPaint } from "./budget";

/**
 * Lighthouse の結果（LHR）から指標を取り出し、試行をまとめる。
 *
 * @remarks
 * 判定に使うのは LCP / CLS / TBT だけで、performance スコアは読みません。実測の描画は、LCP の
 * 値がそうなった理由を読むために添えます。
 */

/** LHR の audit id と、判定に使う名前の対応。 */
const AUDIT_IDS: Readonly<Record<MetricKey, string>> = {
  lcpMs: "largest-contentful-paint",
  clsScore: "cumulative-layout-shift",
  tbtMs: "total-blocking-time",
};

const PAINT_AUDIT = "metrics";
const ELEMENT_AUDIT = "lcp-breakdown-insight";

/** このモジュールが読む audit の id。 */
export const METRIC_AUDITS: readonly string[] = [
  ...Object.values(AUDIT_IDS),
  PAINT_AUDIT,
  ELEMENT_AUDIT,
];

const auditSchema = z.object({ numericValue: z.number().nonnegative() });

const lhrSchema = z.object({
  requestedUrl: z.string(),
  finalDisplayedUrl: z.string().optional(),
  runtimeError: z.object({ code: z.string(), message: z.string() }).optional(),
  audits: z.record(z.string(), z.unknown()),
});

const timesSchema = z.object({
  details: z.object({
    items: z.tuple(
      [
        z.object({
          observedFirstContentfulPaint: z.number(),
          observedLargestContentfulPaint: z.number(),
        }),
      ],
      z.unknown(),
    ),
  }),
});

const elementSchema = z.object({
  details: z.object({ items: z.array(z.unknown()) }),
});

const nodeSchema = z.object({
  type: z.literal("node"),
  selector: z.string().min(1),
  path: z.string().default(""),
});

/** 要素の位置の中で、部品の内側へ入る所の印。 */
const SHADOW_ENTRY = ",a,#document-fragment";

/** 要素の位置に出る、要素の名前の形。 */
const TAG_NAME = /^[A-Z][A-Z0-9-]*$/;

/** 試行 1 回ぶんの計測。 */
export type Attempt = {
  readonly values: MetricValues;
  /** 実測の描画。読めなければ `null`。 */
  readonly paint: ObservedPaint | null;
};

class MissingNavigationStart extends Error {}

/**
 * 失敗した計測を一度やり直す。トレースの起点を二度続けて失ったときだけ、もう一度測る。
 *
 * @typeParam T - 1 回分の結果
 * @param attempt - その試行の LHR を `readMetrics` で読む単発の計測。
 * @param onRetry - 再試行に進むたびに直前の失敗を受け取る。
 * @returns 成功した 1 回分の結果。
 * @throws 再試行の上限に達した場合は最後の例外をそのまま送出する。
 */
export async function measureWithRetry<T>(
  attempt: () => Promise<T>,
  onRetry: (cause: unknown) => void,
): Promise<T> {
  let firstFailure: unknown;

  try {
    return await attempt();
  } catch (cause) {
    firstFailure = cause;
    onRetry(cause);
  }

  try {
    return await attempt();
  } catch (cause) {
    if (
      !(firstFailure instanceof MissingNavigationStart && cause instanceof MissingNavigationStart)
    ) {
      throw cause;
    }

    onRetry(cause);
    return attempt();
  }
}

/**
 * LHR から指標を取り出す。
 *
 * @param lhr - Lighthouse が返した結果。
 * @returns 中央値を求める前の 1 回分の LCP / CLS / TBT。
 * @throws 計測そのものが失敗していた場合、開き終えた場所が分からないか別の画面だった場合と、指標が欠けていた場合。
 *
 * @remarks
 * `runtimeError` を持つ試行は、指標の値に関わらず失敗として扱います。
 * 予算との比較には正常に完了した計測の値だけを使います。
 */
export function readMetrics(lhr: unknown): MetricValues {
  const parsed = lhrSchema.parse(lhr);

  if (parsed.runtimeError !== undefined) {
    const { code, message } = parsed.runtimeError;
    const detail = `${parsed.requestedUrl} の計測が失敗しました: ${code} ${message}`;
    throw code === "NO_NAVSTART" ? new MissingNavigationStart(detail) : new Error(detail);
  }

  const shown = parsed.finalDisplayedUrl;

  if (shown === undefined || !URL.canParse(shown)) {
    throw new Error(`${parsed.requestedUrl} を開き終えた場所が分かりません: ${String(shown)}`);
  }

  const requested = new URL(parsed.requestedUrl);
  const { origin, pathname } = new URL(shown);

  if (origin !== requested.origin || pathname !== requested.pathname) {
    throw new Error(`${parsed.requestedUrl} を開いたら、別の画面へ送られました: ${shown}`);
  }

  /** 指標 1 つを audit から読む。欠けていれば投げる。 */
  const read = (key: MetricKey): number => {
    const audit = auditSchema.safeParse(parsed.audits[AUDIT_IDS[key]]);

    if (!audit.success) {
      throw new Error(`${parsed.requestedUrl} の LHR に ${AUDIT_IDS[key]} がありません`);
    }

    return audit.data.numericValue;
  };

  return { lcpMs: read("lcpMs"), clsScore: read("clsScore"), tbtMs: read("tbtMs") };
}

/**
 * LHR から、実測の描画の時刻と対象の要素を取り出す。
 *
 * @param lhr - Lighthouse が返した結果
 * @returns 実測の描画。時刻を読めなければ `null`
 *
 * @remarks
 * 判定に使わない値なので、読めなくても投げません。
 */
export function readPaint(lhr: unknown): ObservedPaint | null {
  const parsed = lhrSchema.pick({ audits: true }).safeParse(lhr);

  if (!parsed.success) {
    return null;
  }

  const times = timesSchema.safeParse(parsed.data.audits[PAINT_AUDIT]).data?.details.items[0];

  if (times === undefined) {
    return null;
  }

  return {
    fcpMs: times.observedFirstContentfulPaint,
    lcpMs: times.observedLargestContentfulPaint,
    element: readElement(parsed.data.audits[ELEMENT_AUDIT]),
  };
}

/**
 * 最大の描画になった要素の selector を取り出す。
 *
 * @param audit - 要素を持つ audit
 * @returns selector。入力欄などの内側の要素なら、外側の要素の名前を前に付ける。読めなければ `null`
 */
function readElement(audit: unknown): string | null {
  const items = elementSchema.safeParse(audit).data?.details.items ?? [];
  const node = items.flatMap((item) => nodeSchema.safeParse(item).data ?? [])[0];

  if (node === undefined) {
    return null;
  }

  const host = readShadowHost(node.path);

  return host === null ? node.selector : `${host.toLowerCase()} > ${node.selector}`;
}

/**
 * 要素の位置から、部品の内側に入る直前の要素の名前を取り出す。
 *
 * @remarks
 * 位置は画面の側が決める値で、長さに上限がありません。長さに比例する時間で読み終えます。
 *
 * @param path - 要素の位置
 * @returns 外側の要素の名前。部品の内側に入らないか、名前の形でなければ `null`
 */
function readShadowHost(path: string): string | null {
  const entry = path.indexOf(SHADOW_ENTRY);

  if (entry === -1) {
    return null;
  }

  const host = path.slice(path.lastIndexOf(",", entry - 1) + 1, entry);

  return TAG_NAME.test(host) ? host : null;
}

/**
 * 中央値を返す。偶数個のときは小さい側を採る。
 *
 * @param values - 試行ごとの値
 * @returns 中央値
 * @throws 値が 1 つも無い場合。
 *
 * @remarks
 * 2 つの平均を採ると、どの試行にも存在しない値が予算の判定へ現れます。
 *
 * 平均ではなく中央値である理由は `performance-budget.yaml` の `runs.reason` が持ちます。
 */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted[Math.floor((sorted.length - 1) / 2)];

  if (middle === undefined) {
    throw new Error("試行が 1 つもありません");
  }

  return middle;
}

/**
 * 試行をまとめる。中央値は指標ごとに独立して採る。
 *
 * @param runs - 同じ画面を繰り返し計測した結果。
 * @returns 指標ごとの中央値。
 *
 * @remarks
 * 結果の組を 1 つ選ぶ形にすると、選ぶ基準にした指標以外は「たまたまその試行だった値」に
 * なります。
 */
export function aggregate(runs: readonly MetricValues[]): MetricValues {
  /** 指標 1 つの中央値を採る。 */
  const of = (key: MetricKey): number => median(runs.map((run) => run[key]));

  return { lcpMs: of("lcpMs"), clsScore: of("clsScore"), tbtMs: of("tbtMs") };
}

/**
 * LCP が中央値だった試行の、実測の描画を選ぶ。
 *
 * @param attempts - 同じ画面を繰り返し計測した結果
 * @returns 選んだ試行の実測。その試行で読めなければ `null`
 * @throws 試行が 1 つも無い場合
 *
 * @remarks
 * 時刻と要素を別々に選ぶと、どの試行にも無かった組み合わせになります。
 */
export function paintAtMedian(attempts: readonly Attempt[]): ObservedPaint | null {
  const lcpMs = median(attempts.map(({ values }) => values.lcpMs));

  const paints = attempts.flatMap(({ values, paint }) => (values.lcpMs === lcpMs ? [paint] : []));

  return paints[0] ?? null;
}
