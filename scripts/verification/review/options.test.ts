import { describe, expect, it } from "vitest";

import { readOptions } from "./options";

const env = {
  BRANCH: "feature/1-example",
  RUN: "33",
  VRT_ONLY: "form-input--default,form-label--default",
  VRT_REVIEW_PORT: "6106",
  E2E_ONLY: "home",
  E2E_REVIEW_PORT: "3300",
};

describe("readOptions", () => {
  // ----- 正常系 -----
  it("story の対象とポートを、VRT の名前から読む", () => {
    expect(readOptions("vrt", env)).toEqual({
      kind: "vrt",
      branch: "feature/1-example",
      only: ["form-input--default", "form-label--default"],
      run: "33",
      port: 6106,
    });
  });

  it("画面の対象とポートを、E2E の名前から読む", () => {
    expect(readOptions("e2e", env)).toEqual({
      kind: "e2e",
      branch: "feature/1-example",
      only: ["home"],
      run: "33",
      port: 3300,
    });
  });

  it.each([undefined, ""])("RUN が %j なら、撮った一式を落とさない", (RUN) => {
    expect(readOptions("vrt", { ...env, RUN }).run).toBeNull();
  });

  it.each([
    ["vrt", "VRT_REVIEW_PORT", 6106],
    ["e2e", "E2E_REVIEW_PORT", 3200],
  ] as const)("%s のポートを渡さなければ、決まった番号を使う", (kind, name, port) => {
    expect(readOptions(kind, { ...env, [name]: undefined }).port).toBe(port);
  });

  it.each([
    { port: "1", RUN: "33" },
    { port: "65534", RUN: "33" },
    { port: "65535", RUN: "" },
  ])("RUN が $RUN のとき、端のポート $port を受け入れる", ({ port, RUN }) => {
    expect(readOptions("vrt", { ...env, RUN, VRT_REVIEW_PORT: port }).port).toBe(Number(port));
  });

  it("シェルが解釈する文字も、受け取った文字のまま渡す", () => {
    const branch = 'a"; $(touch x) `touch y`';

    expect(readOptions("vrt", { ...env, BRANCH: branch }).branch).toBe(branch);
  });

  // ----- 異常系 -----
  it.each([
    ["vrt", "VRT_ONLY"],
    ["e2e", "E2E_ONLY"],
  ] as const)("%s の対象を渡さなければ断る", (kind, name) => {
    expect(() => readOptions(kind, { ...env, [name]: undefined })).toThrow("見る対象が空です");
  });

  it.each([undefined, "", "--force"])("BRANCH が %j なら断る", (BRANCH) => {
    expect(() => readOptions("vrt", { ...env, BRANCH })).toThrow("BRANCH の値が不正です");
  });

  it("オプションに見える RUN を断る", () => {
    expect(() => readOptions("vrt", { ...env, RUN: "--repo" })).toThrow("RUN の値が不正です");
  });

  it.each(["", "0", "65535", "80.5", "0x50", "80 "])("ポートと読めない %j を断る", (port) => {
    expect(() => readOptions("e2e", { ...env, E2E_REVIEW_PORT: port })).toThrow(
      "E2E_REVIEW_PORT には 1 から 65534 の番号を渡してください。",
    );
  });

  it("撮った一式を配らないときも、ポートの上限を越えたら断る", () => {
    expect(() => readOptions("vrt", { ...env, RUN: "", VRT_REVIEW_PORT: "65536" })).toThrow(
      "VRT_REVIEW_PORT には 1 から 65535 の番号を渡してください。",
    );
  });
});
