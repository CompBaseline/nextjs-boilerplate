/** 瞬間の文字列の形。時差は省けない。4 桁に収まらない年は、`toISOString` と同じく符号と 6 桁で書く。 */
const INSTANT_PATTERN =
  /^((?:\d{4}|[+-]\d{6})-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * `datetime-local` の壁時計の値を、入力した人の時間帯で瞬間の文字列へ確定させる。
 *
 * @remarks
 * **ブラウザで呼びます。** 時差を持たない日時の綴りは、ECMAScript が実行環境の時間帯で読むと
 * 定めています。ブラウザで読めばそれが入力した人の時間帯になり、日時ごとにその時点の時差で
 * 解かれるため、夏時間をまたぐ期間でもずれません。サーバで読むと配備先の時間帯になるため、
 * 確定させた瞬間だけを送ります（[`docs/design/rendering.md`](../../../docs/design/rendering.md)）。
 *
 * 夏時間へ替わるときに飛ばされる時刻は、読めない値として扱います。ECMAScript は飛ばされた分だけ後の
 * 瞬間へ読み替えるので、そのまま送ると、入力欄と違う時刻が保存されます。夏時間の終わりに 2 度現れる
 * 時刻は、先の方の瞬間になります。
 *
 * @param wallClock - `datetime-local` の値
 * @returns ISO 8601 の瞬間。空なら空文字。読めなければ渡された値のままで、{@link instantOf} が読めないと判定する
 */
export function wallClockToInstant(wallClock: string): string {
  if (wallClock === "") {
    return "";
  }

  const read = new Date(wallClock);

  if (Number.isNaN(read.getTime())) {
    return wallClock;
  }

  const instant = read.toISOString();

  return wallClock.startsWith(instantToWallClock(instant)) ? instant : wallClock;
}

/**
 * 瞬間の文字列を日時として読む。
 *
 * @remarks
 * 時差の無い値と、暦に無い日付は読みません。`Date` は前者を実行環境の時間帯で、後者を翌月の日付として
 * 読むので、送った人が決めたのと違う瞬間になります。
 *
 * @param text - 時差のある瞬間の文字列
 * @returns 読めた日時。空か読めなければ null
 */
export function instantOf(text: string): Date | null {
  const written = INSTANT_PATTERN.exec(text)?.[1];

  if (written === undefined) {
    return null;
  }

  const instant = new Date(text);
  const onCalendar = new Date(`${written}Z`);

  if (Number.isNaN(instant.getTime()) || Number.isNaN(onCalendar.getTime())) {
    return null;
  }

  return onCalendar.toISOString().startsWith(written) ? instant : null;
}

/**
 * 瞬間の文字列を、見ている人の時間帯の壁時計の値へ戻す。
 *
 * @remarks
 * **ブラウザで呼びます。** 理由は {@link wallClockToInstant} と同じです。
 *
 * @param instant - {@link wallClockToInstant} で確定させた瞬間の文字列
 * @returns `datetime-local` の値。空か読めなければ空文字
 */
export function instantToWallClock(instant: string): string {
  const read = instantOf(instant);
  if (read === null) return "";

  const date = [
    String(read.getFullYear()).padStart(4, "0"),
    twoDigits(read.getMonth() + 1),
    twoDigits(read.getDate()),
  ].join("-");

  return `${date}T${twoDigits(read.getHours())}:${twoDigits(read.getMinutes())}`;
}

/**
 * 日時の 1 区画を 2 桁に揃える。
 *
 * @param value - 区画の値
 * @returns 2 桁の文字列
 */
function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}
