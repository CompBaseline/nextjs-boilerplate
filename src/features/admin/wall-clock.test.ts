import { describe, expect, it, onTestFinished, vi } from "vitest";

import { instantOf, instantToWallClock, wallClockToInstant } from "./wall-clock";

/** 時間帯を替える。テストが終わると戻す。 */
function inTimeZone(timeZone: string) {
  vi.stubEnv("TZ", timeZone);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
}

describe("wallClockToInstant", () => {
  // ----- 正常系 -----
  it("壁時計の値を実行環境の時間帯で読んで瞬間の文字列へ確定させる", () => {
    expect(wallClockToInstant("2026-10-01T10:00")).toBe("2026-10-01T01:00:00.000Z");
  });

  it("空なら空文字を返す", () => {
    expect(wallClockToInstant("")).toBe("");
  });

  it("夏時間の終わりに 2 度現れる時刻は、先の方の瞬間へ確定させる", () => {
    inTimeZone("America/New_York");

    expect(wallClockToInstant("2026-11-01T01:30")).toBe("2026-11-01T05:30:00.000Z");
  });

  // ----- 異常系 -----
  it.each(["abc", "99999-01-01T00:00"])(
    "読めない値（%s）は例外を投げず、空にせず渡された値のまま返す",
    (wallClock) => {
      expect(wallClockToInstant(wallClock)).toBe(wallClock);
    },
  );

  it("夏時間へ替わるときに飛ばされる時刻は、別の時刻へ読み替えず、渡された値のまま返す", () => {
    inTimeZone("America/New_York");

    expect(wallClockToInstant("2026-03-08T02:30")).toBe("2026-03-08T02:30");
  });
});

describe("instantOf", () => {
  // ----- 正常系 -----
  it("瞬間の文字列を日時として読む", () => {
    expect(instantOf("2026-10-01T01:00:00.000Z")).toStrictEqual(
      new Date("2026-10-01T01:00:00.000Z"),
    );
  });

  it("空なら null を返す", () => {
    expect(instantOf("")).toBeNull();
  });

  // ----- 異常系 -----
  it.each([
    { name: "読めない値", text: "いつか" },
    { name: "時差の無い日時", text: "2026-10-01T10:00:00" },
    { name: "暦に無い日付", text: "2026-02-30T00:00:00.000Z" },
    { name: "暦に無い日付に時差を付けた値", text: "2026-02-30T00:00:00+09:00" },
    { name: "5 桁の年", text: "+010000-01-01T04:59:00.000Z" },
    { name: "UTC に直すと 5 桁の年になる値", text: "9999-12-31T23:59:00-05:00" },
    { name: "UTC に直すと 0 年より前になる値", text: "0000-01-01T00:00:00+09:00" },
    { name: "暦に無い月", text: "2026-13-01T00:00:00.000Z" },
  ])("$nameは、例外を投げずに null を返す", ({ text }) => {
    expect(instantOf(text)).toBeNull();
  });

  it.each(["2026-10-01T01:00:00Z", "2026-10-01T10:00:00+09:00", "2026-09-30T20:00:00-05:00"])(
    "秒より下が無くても、UTC 以外の時差でも、同じ瞬間を読む（%s）",
    (text) => {
      expect(instantOf(text)).toStrictEqual(new Date("2026-10-01T01:00:00.000Z"));
    },
  );

  it.each([
    { text: "9999-12-31T18:59:59-05:00", utc: "9999-12-31T23:59:59.000Z" },
    { text: "0000-01-01T09:00:00+09:00", utc: "0000-01-01T00:00:00.000Z" },
  ])("UTC に直しても 4 桁の年に収まる端の値は読む（$text）", ({ text, utc }) => {
    expect(instantOf(text)?.toISOString()).toBe(utc);
  });

  it("確定できずに渡された値のまま返った壁時計の値は、読めないと判定する", () => {
    expect(instantOf(wallClockToInstant("99999-01-01T00:00"))).toBeNull();
  });
});

describe("instantToWallClock", () => {
  // ----- 正常系 -----
  it("瞬間の文字列を、実行環境の時間帯の壁時計の値へ戻す", () => {
    expect(instantToWallClock("2026-09-30T15:00:00.000Z")).toBe("2026-10-01T00:00");
  });

  it("時差に秒の端数がある時代の日時も、打った値へ戻す", () => {
    expect(instantToWallClock(wallClockToInstant("0850-06-01T10:00"))).toBe("0850-06-01T10:00");
  });

  // ----- 異常系 -----
  it.each(["", "abc"])("空か読めない値（%s）は、空文字を返す", (instant) => {
    expect(instantToWallClock(instant)).toBe("");
  });
});
