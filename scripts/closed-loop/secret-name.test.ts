import { describe, expect, it } from "vitest";

import { namesSecret } from "./secret-name";

describe("namesSecret", () => {
  // ----- 正常系 -----
  it.each([
    ["名前に触れるだけの文", "token と password の扱いを決める"],
    ["オプションに触れるだけの文", "--token、--password。どちらも決める"],
    ["名前で始まる別の語の項目", "tokens: 3 / secretary: 4 / passing: 5"],
    ["英字の続きになる短い名前の項目", "bypass: 1 / compass = 2"],
    ["前に英語の語がある key の項目", "cache-key: a / sort_key = b / monkey: c"],
    ["前に日本語の語がある key の項目", "キャッシュ-key: a / 系列_key = b"],
    ["前に濁点を分けて書いた語がある key の項目", "か\u3099-key: a"],
    ["前に数字がある key の項目", "2-key: a"],
    ["前に語があり、間の印が長い key の項目", `a${"-_".repeat(40)}key: b`],
    ["語の途中にハイフンが 1 つある名前と空白", "public-token と cache-key を使う"],
    ["前に語がある key のオプション", "--sort-key a / -sort-key a"],
    ["箇条書きの名前", "- token を読む"],
    ["前の語がオプションの、別の語", "--dry-run token を読む"],
    ["空白の後の語にハイフンが無い名前", "- - token 1"],
    ["名前より後のハイフン", "token -- 説明"],
    ["空の文", ""],
  ])("%sを秘密と見なさない", (_, text) => {
    expect(namesSecret(text)).toBe(false);
  });

  // ----- 異常系 -----
  it.each(["token", "xtoken", "鍵token", "proxyauthorization", "myapi_key", "secret-access-key"])(
    "前に何が続いていても、名前 %s に区切りが続けば秘密と見なす",
    (name) => {
      const separators = [":", " = ", "：", "＝", "%3A", "%3d"];

      expect(separators.filter((mark) => !namesSecret(`${name}${mark}`))).toEqual([]);
    },
  );

  it.each(["pass", "pwd", "db_pass", "暗証pass", "key", "_key", "。key", "「key"])(
    "短い名前 %s に区切りが続けば秘密と見なす",
    (name) => {
      expect(namesSecret(`${name}: `)).toBe(true);
    },
  );

  it("名前と区切りの間に、どの記号がいくつあっても秘密と見なす", () => {
    const gaps = [..."\"'`*_])}>」）】。、,.|~-", "\\", " \n ", "** ) 。", "*".repeat(500)];

    expect(gaps.filter((gap) => !namesSecret(`token${gap}: `))).toEqual([]);
  });

  it.each(["-token", "-key", "-dbpass", "--token", "--dbpass", "---key", "-_-key"])(
    "オプション %s に空白が続けば、前の書き方に依らず秘密と見なす",
    (option) => {
      const befores = ["", "run ", "\n", "`", "**", "（", "、", "run\t", "\\n", "%20"];

      expect(befores.filter((before) => !namesSecret(`${before}${option} `))).toEqual([]);
    },
  );

  it("空白を置かずに文へ続けたオプションも、秘密と見なす", () => {
    expect(namesSecret("実行は--token ")).toBe(true);
    expect(namesSecret("a--db.token ")).toBe(true);
  });

  it("名前の先頭が、エスケープや符号化した文字と重なって見えても秘密と見なす", () => {
    expect(namesSecret("\\token: ")).toBe(true);
    expect(namesSecret("\\token%3D")).toBe(true);
    expect(namesSecret("%access_key: ")).toBe(true);
  });

  it.each(["\\n", "\\r", "\\t", "%20", "%0a"])("「%s」の直後の短い名前も秘密と見なす", (mark) => {
    expect(namesSecret(`a${mark}pass: `)).toBe(true);
    expect(namesSecret(`a${mark}key%3D`)).toBe(true);
  });

  it("名前の前後に語や印が続く長い文を、制限時間の内に判定する", () => {
    const long = ["token ", "-_", "a-", ": ", "*", "key-", "--a"].map((part) =>
      part.repeat(100_000),
    );

    expect(long.map(namesSecret)).toEqual([false, false, false, false, false, false, false]);
  });
});
