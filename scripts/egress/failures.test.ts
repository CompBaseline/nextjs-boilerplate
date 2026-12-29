import { describe, expect, it } from "vitest";

import { type Declaration, parseDeclaration } from "./declaration";
import { failures, stopReasons } from "./failures";

const CLEAN = { malformed: [], missing: [], exposed: [] };

describe("failures", () => {
  // ----- 正常系 -----
  it("止める理由が無ければ空を返す", () => {
    expect(failures(CLEAN, [], [])).toEqual([]);
  });

  // ----- 異常系 -----
  it("想定の外にある形を位置ごとに挙げる", () => {
    expect(failures({ ...CLEAN, malformed: [".github/workflows/odd.yaml:3"] }, [], [])).toEqual([
      "❌ .github/workflows/odd.yaml:3: bullfrog か job の形が想定と違うため書き換えられません。",
    ]);
  });

  it("形の外にある位置が複数あれば、受け取った順に挙げる", () => {
    const malformed = [".github/workflows/b.yaml:9", ".github/workflows/a.yaml:2"];

    expect(failures({ ...CLEAN, malformed }, [], [])).toEqual([
      "❌ .github/workflows/b.yaml:9: bullfrog か job の形が想定と違うため書き換えられません。",
      "❌ .github/workflows/a.yaml:2: bullfrog か job の形が想定と違うため書き換えられません。",
    ]);
  });

  it("bullfrog の無い job を workflow/job で挙げる", () => {
    expect(failures({ ...CLEAN, missing: ["lint/lint"] }, [], [])).toEqual([
      "❌ lint/lint: bullfrog の step を持たない job です。",
    ]);
  });

  it("bullfrog が効かないまま進みうる job を workflow/job で挙げる", () => {
    expect(failures({ ...CLEAN, exposed: ["lint/lint"] }, [], [])).toEqual([
      "❌ lint/lint: bullfrog の step を最初に置き、if と continue-on-error を付けないでください。",
    ]);
  });

  it("対応する workflow の無い宣言を挙げる", () => {
    expect(failures(CLEAN, ["vrt"], [])).toEqual([
      "❌ .github/egress.yaml: vrt に対応する workflow がありません。",
    ]);
  });

  it("対応する job の無い宣言を、節の名前と一緒に挙げる", () => {
    expect(failures(CLEAN, [], ["sudo の vrt/capture"])).toEqual([
      "❌ .github/egress.yaml: sudo の vrt/capture に合う job がありません。",
    ]);
  });

  it("理由が重なれば、形・bullfrog の無い job・bullfrog が効かずに進みうる job・workflow の宣言・job の宣言の順にすべて挙げる", () => {
    const messages = failures(
      { malformed: ["a.yaml:1"], missing: ["a/b"], exposed: ["a/e"] },
      ["c"],
      ["jobs の d/e"],
    );

    expect(messages).toHaveLength(5);
    expect(messages[0]).toContain("a.yaml:1");
    expect(messages[1]).toContain("a/b");
    expect(messages[2]).toContain("a/e");
    expect(messages[3]).toContain(": c に対応する workflow");
    expect(messages[4]).toContain("d/e");
  });
});

describe("stopReasons", () => {
  const DECLARATION: Declaration = parseDeclaration(
    [
      "baseline:",
      "  - github.com",
      "ips:",
      "  '127.0.0.100': ローカルの DNS 転送役",
      "workflows:",
      "  vrt:",
      "    - mcr.microsoft.com",
      "sudo:",
      "  vrt:",
      "    capture: ホストのパスをマウントする",
    ].join("\n"),
  );

  // ----- 正常系 -----
  it("宣言の相手がそろい、走査の結果にも問題が無ければ空を返す", () => {
    expect(stopReasons(DECLARATION, ["vrt"], { ...CLEAN, jobs: ["vrt/capture"] })).toEqual([]);
  });

  // ----- 異常系 -----
  it("走査の結果に問題が無くても、相手の無い宣言を挙げる", () => {
    expect(stopReasons(DECLARATION, ["lint"], { ...CLEAN, jobs: ["lint/lint"] })).toEqual([
      "❌ .github/egress.yaml: vrt に対応する workflow がありません。",
      "❌ .github/egress.yaml: sudo の vrt/capture に合う job がありません。",
    ]);
  });
});
