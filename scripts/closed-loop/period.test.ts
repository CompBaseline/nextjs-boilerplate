import { describe, expect, it } from "vitest";

import { DAY_BOUNDARY_OFFSET_SEC, resolvePeriod, toDay, toEpochSec, withinPeriod } from "./period";

/** 2026-09-09 00:00 JST。 */
const JST_DAY_START = Date.parse("2026-09-08T15:00:00Z") / 1000;

describe("DAY_BOUNDARY_OFFSET_SEC", () => {
  // ----- 正常系 -----
  it("実行環境の TZ に依らない固定値である", () => {
    expect(DAY_BOUNDARY_OFFSET_SEC).toBe(9 * 3600);
  });
});

describe("resolvePeriod", () => {
  // ----- 正常系 -----
  it("指定した日の 1 日ぶんを、両端を含めて返す", () => {
    const period = resolvePeriod("2026-09-09", "2026-09-09", 0);

    expect(period.from).toBe(JST_DAY_START);
    expect(period.to).toBe(JST_DAY_START + 86_400 - 1);
  });

  it.each([
    ["定期実行の時刻", "2026-09-06T22:00:00Z", "2026-08-31", "2026-09-06"],
    ["月曜の始まり", "2026-09-06T15:00:00Z", "2026-08-31", "2026-09-06"],
    ["日曜の終わり", "2026-09-06T14:59:59Z", "2026-08-24", "2026-08-30"],
    ["週の途中", "2026-09-09T03:00:00Z", "2026-08-31", "2026-09-06"],
    ["年をまたいだ週の後", "2027-01-05T03:00:00Z", "2026-12-28", "2027-01-03"],
  ])("省略時は、%sから見て直前に終わった月曜から日曜を取る", (_, now, from, to) => {
    expect(resolvePeriod(undefined, undefined, Date.parse(now) / 1000)).toEqual({
      from: Date.parse(`${from}T00:00:00+09:00`) / 1000,
      to: Date.parse(`${to}T23:59:59+09:00`) / 1000,
    });
  });

  it("省略した実行を毎週続けると、期間に隙間も重なりも出ない", () => {
    const first = resolvePeriod(undefined, undefined, JST_DAY_START);
    const second = resolvePeriod(undefined, undefined, JST_DAY_START + 7 * 86_400);

    expect(second.from).toBe(first.to + 1);
  });

  it.each([
    ["from だけなら、その日から始まる 7 日", "2026-09-02", undefined, "2026-09-02", "2026-09-08"],
    ["to だけなら、その日で終わる 7 日", undefined, "2026-09-08", "2026-09-02", "2026-09-08"],
  ])("%sを、基準時刻に依らず取る", (_, from, to, first, last) => {
    const expected = {
      from: Date.parse(`${first}T00:00:00+09:00`) / 1000,
      to: Date.parse(`${last}T23:59:59+09:00`) / 1000,
    };

    expect(resolvePeriod(from, to, 0)).toEqual(expected);
    expect(resolvePeriod(from, to, JST_DAY_START)).toEqual(expected);
  });

  it("うるう年の 2 月 29 日を受け取る", () => {
    expect(toDay(resolvePeriod("2028-02-29", "2028-02-29", 0).from)).toBe("2028-02-29");
  });

  it("同じ引数なら、基準時刻が動いても同じ期間になる", () => {
    expect(resolvePeriod("2026-09-01", "2026-09-07", 0)).toEqual(
      resolvePeriod("2026-09-01", "2026-09-07", 999_999_999),
    );
  });

  // ----- 異常系 -----
  it("日付の形が違えば落とす", () => {
    expect(() => resolvePeriod("2026/09/09", undefined, 0)).toThrow("YYYY-MM-DD");
  });

  it("形は合っていても暦として読めなければ、形の違いとは別の理由で落とす", () => {
    expect(() => resolvePeriod("2026-13-45", undefined, 0)).toThrow(TypeError);
    expect(() => resolvePeriod("2026-13-45", undefined, 0)).toThrow("解釈できない");
  });

  it("平年の 2 月 29 日を、翌日に読み替えず落とす", () => {
    expect(() => resolvePeriod("2026-02-29", undefined, 0)).toThrow("解釈できない");
    expect(() => resolvePeriod(undefined, "2026-02-29", 0)).toThrow("解釈できない");
  });

  it.each(["memo-2026", "2026-13-45"])("読めない指定 %s を、文言に写さない", (day) => {
    expect(() => resolvePeriod(day, undefined, 0)).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(day) }),
    );
  });

  it("期間が逆転していれば落とす", () => {
    expect(() => resolvePeriod("2026-09-10", "2026-09-01", 0)).toThrow("逆転");
  });
});

describe("withinPeriod", () => {
  const period = resolvePeriod("2026-09-09", "2026-09-09", 0);

  // ----- 正常系 -----
  it("両端を含める", () => {
    expect(withinPeriod(period.from, period)).toBe(true);
    expect(withinPeriod(period.to, period)).toBe(true);
  });

  // ----- 異常系 -----
  it("外側を含めない", () => {
    expect(withinPeriod(period.from - 1, period)).toBe(false);
    expect(withinPeriod(period.to + 1, period)).toBe(false);
  });
});

describe("toDay", () => {
  // ----- 正常系 -----
  it("日の境界と同じ側で綴る", () => {
    expect(toDay(JST_DAY_START)).toBe("2026-09-09");
  });

  it("その日の終わりも同じ日として綴る", () => {
    expect(toDay(JST_DAY_START + 86_400 - 1)).toBe("2026-09-09");
  });

  // ----- 異常系 -----
  it("境界の 1 秒前は前の日になる", () => {
    expect(toDay(JST_DAY_START - 1)).toBe("2026-09-08");
  });
});

describe("toEpochSec", () => {
  // ----- 正常系 -----
  it("ISO の時刻を秒へ直す", () => {
    expect(toEpochSec("2026-09-09T00:00:00Z")).toBe(1_788_912_000);
  });

  it("時刻が無ければ undefined を返す", () => {
    // 閉じていない issue の closedAt。
    expect(toEpochSec(null)).toBeUndefined();
  });

  // ----- 異常系 -----
  it("読めない綴りを 0 や現在時刻へ倒さない", () => {
    expect(toEpochSec("いつか")).toBeUndefined();
  });
});
