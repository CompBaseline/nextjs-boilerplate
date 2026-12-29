import { describe, expect, it } from "vitest";

import { registrationContentOf, registrationValuesOf } from "./registration-content";

const VALUES = {
  lastName: "山田",
  firstName: "太郎",
  email: "taro.yamada@example.com",
  phone: "09012345678",
  postalCode: "150-0001",
  prefecture: "東京都",
  city: "渋谷区",
  street: "神宮前 1-2-3",
  building: "パークサイドレジデンス 1201",
};
const CONTENT = [
  ["lastName", "山田"],
  ["firstName", "太郎"],
  ["email", "taro.yamada@example.com"],
  ["phone", "09012345678"],
  ["postalCode", "150-0001"],
  ["prefecture", "東京都"],
  ["city", "渋谷区"],
  ["street", "神宮前 1-2-3"],
  ["building", "パークサイドレジデンス 1201"],
] as const;

describe("registrationContentOf", () => {
  // ----- 正常系 -----
  it("登録で送る項目と値だけを、尋ねる順に並べる", () => {
    expect(registrationContentOf(VALUES)).toStrictEqual(CONTENT);
  });
});

describe("registrationValuesOf", () => {
  // ----- 正常系 -----
  it("送った内容から、欄の値を元に戻す", () => {
    expect(registrationValuesOf(CONTENT)).toStrictEqual(VALUES);
  });

  // ----- 異常系 -----
  it("内容が空なら、どの欄も空にする", () => {
    expect(new Set(Object.values(registrationValuesOf([])))).toStrictEqual(new Set([""]));
  });
});
