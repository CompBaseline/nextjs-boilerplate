import { describe, expect, it } from "vitest";

import { remoteRefSha } from "./remote-ref";

describe("remoteRefSha", () => {
  // ----- 正常系 -----
  it("名前が一致する ref の SHA を返す", () => {
    expect(remoteRefSha("aaa\trefs/heads/production\n", "refs/heads/production")).toBe("aaa");
  });

  it("末尾だけが同じ別の ref が先に並んでも、完全に一致するほうを選ぶ", () => {
    const output = "aaa\trefs/heads/feature/refs/heads/production\nbbb\trefs/heads/production\n";

    expect(remoteRefSha(output, "refs/heads/production")).toBe("bbb");
  });

  // ----- 異常系 -----
  it("末尾だけが同じ ref しか無ければ null を返す", () => {
    expect(
      remoteRefSha("aaa\trefs/heads/feature/refs/heads/production\n", "refs/heads/production"),
    ).toBeNull();
  });

  it("出力が空なら null を返す", () => {
    expect(remoteRefSha("", "refs/heads/production")).toBeNull();
  });
});
