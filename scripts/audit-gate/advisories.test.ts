import { describe, expect, it } from "vitest";

import { type Advisory, isBlocking, isSuppressed, parseAudit } from "./advisories";

const NONE: ReadonlySet<string> = new Set();

function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    module_name: "postcss",
    severity: "high",
    title: "PostCSS: Path Traversal",
    url: "https://github.com/advisories/GHSA-r28c-9q8g-f849",
    patched_versions: ">=8.5.18",
    findings: [{ paths: [".>next>postcss"] }],
    ...overrides,
  };
}

function audit(advisories: Record<string, unknown>): string {
  return JSON.stringify({ advisories });
}

function advisory(overrides: Partial<Advisory> = {}): Advisory {
  return {
    id: "GHSA-r28c-9q8g-f849",
    module: "postcss",
    severity: "high",
    title: "PostCSS: Path Traversal",
    url: "https://github.com/advisories/GHSA-r28c-9q8g-f849",
    patched: ">=8.5.18",
    paths: [".>next>postcss"],
    ...overrides,
  };
}

describe("parseAudit", () => {
  // ----- 正常系 -----
  it("検出を判定に要る欄だけへ畳む", () => {
    expect(parseAudit(audit({ "1": raw() }))).toEqual([advisory()]);
  });

  it("修正版が無い検出は、修正版を持たず、マージも止めない", () => {
    const parsed = parseAudit(audit({ "1": raw({ patched_versions: null }) }));

    expect(parsed).toEqual([advisory({ patched: undefined })]);
    expect(parsed.filter((entry) => isBlocking(entry, NONE))).toEqual([]);
  });

  it("複数の finding の経路を 1 つに畳む", () => {
    const findings = [{ paths: [".>postcss"] }, { paths: [".>next>postcss"] }];

    expect(parseAudit(audit({ "1": raw({ findings }) }))[0]?.paths).toEqual([
      ".>postcss",
      ".>next>postcss",
    ]);
  });

  it("URL から GHSA の ID を読めなければ ID を持たない", () => {
    expect(
      parseAudit(audit({ "1": raw({ url: "https://www.npmjs.com/advisories/1234" }) }))[0]?.id,
    ).toBeUndefined();
  });

  it("finding を持たない検出の経路を空にする", () => {
    expect(parseAudit(audit({ "1": raw({ findings: undefined }) }))[0]?.paths).toEqual([]);
  });

  it("パッケージ名の昇順に並べる", () => {
    const parsed = parseAudit(
      audit({ "1": raw({ module_name: "sharp" }), "2": raw({ module_name: "nanoid" }) }),
    );

    expect(parsed.map((entry) => entry.module)).toEqual(["nanoid", "sharp"]);
  });

  it("advisories が空の出力を、検出なしとして読む", () => {
    expect(parseAudit(audit({}))).toEqual([]);
  });

  // ----- 異常系 -----
  it("pnpm が監査の失敗を報告したら、コードだけを挙げて落とす", () => {
    const output = JSON.stringify({ error: { code: "ECONNREFUSED", message: "接続できない" } });

    expect(() => parseAudit(output)).toThrow(
      new Error(
        "pnpm audit が失敗しました（ECONNREFUSED）。理由は pnpm audit を直に実行して確かめてください。",
      ),
    );
  });

  it("失敗のコードに文が入っていれば、その文を出さずに落とす", () => {
    const output = JSON.stringify({ error: { code: "接続できない", message: "" } });

    expect(() => parseAudit(output)).toThrow(/^(?!.*接続できない)/s);
  });

  it("advisories を欠く出力を、検出なしと読まずに落とす", () => {
    expect(() => parseAudit(JSON.stringify({ metadata: {} }))).toThrow("advisories");
  });

  it("JSON として読めない出力を落とす", () => {
    expect(() => parseAudit("not json")).toThrow();
  });

  it.each(["severity", "patched_versions"])("必須の欄 %s を欠く検出を落とす", (field) => {
    expect(() => parseAudit(audit({ "1": raw({ [field]: undefined }) }))).toThrow(field);
  });
});

describe("isBlocking", () => {
  // ----- 正常系 -----
  it("修正版のある high を止める", () => {
    expect(isBlocking(advisory(), NONE)).toBe(true);
  });

  it("修正版のある critical を止める", () => {
    expect(isBlocking(advisory({ severity: "critical" }), NONE)).toBe(true);
  });

  it("修正版の無い high を止めない", () => {
    expect(isBlocking(advisory({ patched: undefined }), NONE)).toBe(false);
  });

  it("修正版があっても moderate を止めない", () => {
    expect(isBlocking(advisory({ severity: "moderate" }), NONE)).toBe(false);
  });

  it("抑止した ID の high を止めない", () => {
    expect(isBlocking(advisory(), new Set(["GHSA-r28c-9q8g-f849"]))).toBe(false);
  });

  it("別の ID を抑止していても、修正版のある high を止める", () => {
    expect(isBlocking(advisory(), new Set(["GHSA-0000-0000-0000"]))).toBe(true);
  });
});

describe("isSuppressed", () => {
  // ----- 正常系 -----
  it("抑止した ID と一致すれば抑止している", () => {
    expect(isSuppressed(advisory(), new Set(["GHSA-r28c-9q8g-f849"]))).toBe(true);
  });

  it("抑止した ID と一致しなければ抑止していない", () => {
    expect(isSuppressed(advisory(), NONE)).toBe(false);
  });

  it("ID を持たない検出は抑止していない", () => {
    expect(isSuppressed(advisory({ id: undefined }), new Set(["GHSA-r28c-9q8g-f849"]))).toBe(false);
  });
});
