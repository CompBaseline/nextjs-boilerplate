import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { ROOT_DIR } from "../lib/runtime";
import { applySonarIdentifiers, SONAR_PROPERTIES_FILE } from "./sonar";

const ORIGINAL = [
  "# app の解析設定",
  "sonar.projectKey=Old-Org_app",
  "sonar.organization=old-org",
  "sonar.projectName=app",
  "",
  "sonar.sources=.",
  "sonar.issue.ignore.multicriteria.e1.resourceKey=src/app/**/*.ts",
  "",
].join("\n");

describe("applySonarIdentifiers", () => {
  // ----- 正常系 -----
  it("3 つの識別子だけを替え、同じ語を含むパスと散文は残す", () => {
    expect(applySonarIdentifiers(ORIGINAL, "Example-Org/Shop")).toEqual({
      content: [
        "# app の解析設定",
        "sonar.projectKey=Example-Org_Shop",
        "sonar.organization=example-org",
        "sonar.projectName=Shop",
        "",
        "sonar.sources=.",
        "sonar.issue.ignore.multicriteria.e1.resourceKey=src/app/**/*.ts",
        "",
      ].join("\n"),
      occurrences: 3,
    });
  });

  it("リポジトリの解析設定が、3 つの識別子を 1 行ずつ持つ", ({ skip }) => {
    const target = join(ROOT_DIR, SONAR_PROPERTIES_FILE);
    skip(!existsSync(target));

    const keys = readFileSync(target, "utf8")
      .split("\n")
      .map((line) => line.slice(0, line.indexOf("=")))
      .filter((key) => /^sonar\.(projectKey|organization|projectName)$/.test(key));

    expect(keys.sort()).toEqual(["sonar.organization", "sonar.projectKey", "sonar.projectName"]);
  });

  it("値が既に同じ行は、変わった数に入れない", () => {
    expect(applySonarIdentifiers(ORIGINAL, "Old-Org/shop")).toMatchObject({ occurrences: 2 });
    expect(applySonarIdentifiers(ORIGINAL, "Old-Org/app")).toEqual({
      content: ORIGINAL,
      occurrences: 0,
    });
  });

  // ----- 異常系 -----
  it('"/" を含まない参照は、空の答えを返さずに落ちる', () => {
    expect(() => applySonarIdentifiers(ORIGINAL, "owner-only")).toThrow(
      '所有者とリポジトリ名を "/" で繋いだ形ではありません',
    );
  });
});
