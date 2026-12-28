// 週次が見る期間を決める判定。時刻の取得は入口が持ち、ここは受け取った値だけから答えを出す。
//
// 期間を**絶対日付で受け取る**のは、走らなかった週を後から取り直せるようにするためである。
// 「いつ基準の 1 週間か」が実行時刻に依存すると、取り直した集計が元の週と違う範囲を指す。

const DAY_SEC = 86_400;

const WEEK_SEC = 7 * DAY_SEC;

/** 1970-01-05。epoch から数えて最初の月曜。 */
const FIRST_MONDAY_SEC = 4 * DAY_SEC;

/**
 * 日の境目をどこに置くか。
 *
 * @remarks
 * UTC で切ると、日本時間で `8/20` を指定したつもりの期間が JST 8/20 09:00 〜 8/21 08:59 を
 * 指し、**その日の午前が丸ごと落ちます**。指定した日と集計された範囲が 9 時間ずれるのは、
 * 数字が出てしまうぶん静かな失敗です。
 *
 * 固定値にしてあるのは、実行環境の `TZ` に従わせると**同じ引数が機械によって別の期間を指す**
 * ためです。期間は絶対日付で指定する設計なので、その解釈も固定でなければ意味がありません。
 */
export const DAY_BOUNDARY_OFFSET_SEC = 9 * 3600;

/** 集計する期間。両端を含む epoch 秒。 */
export type Period = {
  readonly from: number;
  readonly to: number;
};

/**
 * `YYYY-MM-DD` を、その日の始まり（日の境目に合わせた epoch 秒）へ直す。
 *
 * @param day - `YYYY-MM-DD` の日付
 * @returns その日の始まりの epoch 秒
 * @throws 形が `YYYY-MM-DD` でないとき、暦に無い日のとき
 */
function parseDay(day: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new Error("日付は YYYY-MM-DD で指定する");
  }

  const ms = Date.parse(`${day}T00:00:00Z`);

  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day) {
    throw new TypeError("暦に無い日付は解釈できない");
  }

  return Math.floor(ms / 1000) - DAY_BOUNDARY_OFFSET_SEC;
}

/**
 * ある時刻を含む週の、月曜の始まりを返す。
 *
 * @param epochSec - 時刻（epoch 秒）
 * @returns その週の月曜の始まりの epoch 秒
 */
function startOfWeek(epochSec: number): number {
  const sinceMonday = epochSec + DAY_BOUNDARY_OFFSET_SEC - FIRST_MONDAY_SEC;

  return epochSec - (sinceMonday % WEEK_SEC);
}

/**
 * 期間を決める。
 *
 * @param from - `YYYY-MM-DD`。これだけを渡すと、その日から始まる 7 日になる
 * @param to - `YYYY-MM-DD`。これだけを渡すと、その日で終わる 7 日になる
 * @param now - 基準時刻（epoch 秒）。両方を省いたときだけ使い、直前に終わった月曜から日曜を選ぶ
 * @returns 両端を含む期間
 * @throws 日付の形が違うとき、暦に無い日のとき、`from` が `to` より後のとき
 */
export function resolvePeriod(
  from: string | undefined,
  to: string | undefined,
  now: number,
): Period {
  if (from !== undefined && to !== undefined) {
    const period = { from: parseDay(from), to: parseDay(to) + DAY_SEC - 1 };

    if (period.from > period.to) {
      throw new Error(`期間が逆転している: from=${from} to=${to}`);
    }

    return period;
  }

  if (to !== undefined) {
    const end = parseDay(to) + DAY_SEC;

    return { from: end - WEEK_SEC, to: end - 1 };
  }

  const start = from === undefined ? startOfWeek(now) - WEEK_SEC : parseDay(from);

  return { from: start, to: start + WEEK_SEC - 1 };
}

/**
 * GitHub が返す ISO の時刻を秒へ直す。
 *
 * @remarks
 * 読めなかったものを 0 や現在時刻へ倒しません。**倒すと、読めなかった窓が期間の内側や
 * 外側として静かに数えられます** —— `undefined` を返せば、呼ぶ側は集計から外すか
 * 数え直すかを選べます。
 *
 * @param iso - GitHub が返す時刻。閉じていない issue では `null`
 * @returns epoch 秒。時刻が無いか読めなければ `undefined`
 */
export function toEpochSec(iso: string | null): number | undefined {
  if (iso === null) {
    return undefined;
  }

  const seconds = Math.floor(Date.parse(iso) / 1000);

  return Number.isFinite(seconds) ? seconds : undefined;
}

/**
 * ある時刻が期間に入るか。両端を含む。
 *
 * @remarks
 * 端の扱いを 1 箇所に集めています。同じ判定を呼び出し側が書き直すと、**等号の有無が食い違って
 * 週境界の窓が静かに落ちたり二重に数えられたり**します。
 *
 * @param at - 判定する時刻（epoch 秒）
 * @param period - 期間
 * @returns 期間に入れば真
 */
export function withinPeriod(at: number, period: Period): boolean {
  return at >= period.from && at <= period.to;
}

/**
 * epoch を `YYYY-MM-DD` にする。
 *
 * @remarks
 * **境界と綴りは同じ側が持ちます。**日の境界を JST に取りながら綴りを UTC で出すと、
 * JST の朝に閉じた窓が前日の日付で並び、期間の端が 1 日ずれた形で表示されます ——
 * 期間そのものは正しいので、表示だけを見ても原因に辿り着けません。
 *
 * @param epoch - 時刻（epoch 秒）
 * @returns `YYYY-MM-DD`
 */
export function toDay(epoch: number): string {
  return new Date((epoch + DAY_BOUNDARY_OFFSET_SEC) * 1000).toISOString().slice(0, 10);
}
