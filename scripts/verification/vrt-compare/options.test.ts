import { describe, expect, it } from "vitest";

import { readOptions } from "./options";

const env = { VRT_COMPARE_PORT: "6206", VRT_COMPARE_HOST: "127.0.0.1", PR: "7" };

describe("readOptions", () => {
  // ----- 正常系 -----
  it("ポートと宛先と PR の番号を読む", () => {
    expect(readOptions(env)).toEqual({
      port: 6206,
      host: "127.0.0.1",
      pullRequest: "7",
      write: false,
    });
  });

  it.each([
    { given: undefined, write: false },
    { given: "", write: false },
    { given: "1", write: true },
  ])("VRT_COMPARE_WRITE が $given なら、投稿の指定は $write", ({ given, write }) => {
    expect(readOptions({ ...env, VRT_COMPARE_WRITE: given }).write).toBe(write);
  });

  it.each([undefined, ""])("PR が %j なら、番号を決めずに起動する", (PR) => {
    expect(readOptions({ ...env, PR }).pullRequest).toBe("");
  });

  it.each(["1", "65535"])("端のポート %s を受け入れる", (port) => {
    expect(readOptions({ ...env, VRT_COMPARE_PORT: port }).port).toBe(Number(port));
  });

  // ----- 異常系 -----
  it.each([undefined, "", "0", "65536", "80.5", "0x50", "80 "])(
    "ポートと読めない %j を断る",
    (port) => {
      expect(() => readOptions({ ...env, VRT_COMPARE_PORT: port })).toThrow(
        "VRT_COMPARE_PORT には 1 から 65535 の番号を渡してください。",
      );
    },
  );

  it.each(["0", "07", "7a", "#7", " 7"])("番号でない PR %j を断る", (PR) => {
    expect(() => readOptions({ ...env, PR })).toThrow("PR には番号を渡してください。");
  });

  it.each(["0", "true", " 1"])("投稿の指定として読めない %j を断る", (write) => {
    expect(() => readOptions({ ...env, VRT_COMPARE_WRITE: write })).toThrow(
      "VRT_COMPARE_WRITE には 1 を渡すか、何も渡さないでください。",
    );
  });

  it.each([undefined, "http://127.0.0.1"])("宛先と読めない %j を断る", (host) => {
    expect(() => readOptions({ ...env, VRT_COMPARE_HOST: host })).toThrow(
      "待ち受ける宛先を読めません",
    );
  });
});
