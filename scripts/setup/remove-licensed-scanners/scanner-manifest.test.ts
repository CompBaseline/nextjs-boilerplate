import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import commitlint from "../../../commitlint.config";
import { parseDeclaration } from "../../egress/declaration";
import { stripMarkers } from "../lib/markers";
import { ROOT_DIR } from "../lib/runtime";
import { SCANNER_DOMAINS } from "./scanner-manifest";
import { applyDeclarations, isPresent } from "./scanner-removal";

type Workflow = { jobs: Record<string, { needs?: string[]; steps?: { name: string }[] }> };

const CI = ".github/workflows/ci.yaml";

/** boilerplate 限定の記述を消した後の本文。 */
const strip = (content: string): string => stripMarkers(content, "boilerplate-only").content;

/** ci.yaml の、ほかの job を待つ job と、その待つ相手。 */
const needsOf = (content: string): Record<string, string[] | undefined> =>
  Object.fromEntries(
    Object.entries((parse(content) as Workflow).jobs)
      .filter(([, { needs }]) => Array.isArray(needs))
      .map(([id, { needs }]) => [id, needs]),
  );

const exists = (relativePath: string): boolean => fs.existsSync(path.join(ROOT_DIR, relativePath));

const read = (relativePath: string): string =>
  fs.readFileSync(path.join(ROOT_DIR, relativePath), "utf8");

/** 撤去していない製品。撤去した後のリポジトリでは、宣言が現物に無いことが正しい。 */
const remaining = SCANNER_DOMAINS.filter((domain) =>
  isPresent(domain, exists(domain.presenceMarker) ? read(domain.presenceMarker) : null),
);

describe("SCANNER_DOMAINS", () => {
  // ----- 正常系 -----
  it("資格情報を要する 3 つの製品を並べる", () => {
    expect(SCANNER_DOMAINS.map((domain) => domain.key)).toEqual([
      "sonarcloud",
      "dependency-review",
      "codeql",
    ]);
  });

  it("宣言したパスがすべて実在する", () => {
    const missing = remaining.flatMap((domain) => domain.paths).filter((target) => !exists(target));

    expect(missing).toEqual([]);
  });

  it("在否の目印を、自分の削除対象の中から採る", () => {
    for (const domain of SCANNER_DOMAINS) {
      const removed = domain.docBlocks
        .filter(({ file }) => file === domain.presenceMarker)
        .map(({ block }) => block);

      if (domain.presenceText === undefined) {
        expect(domain.paths).toContain(domain.presenceMarker);
      } else {
        expect(removed.join("\n")).toContain(domain.presenceText);
      }
    }
  });

  it("ファイルを分け合う製品は、撤去した後に目印が残らない", () => {
    for (const domain of remaining.filter((each) => each.presenceText !== undefined)) {
      const content = read(domain.presenceMarker);

      expect(isPresent(domain, content)).toBe(true);
      expect(isPresent(domain, applyDeclarations(domain, domain.presenceMarker, content))).toBe(
        false,
      );
    }
  });

  it("SonarQube Cloud を外しても、CI の残りの job は 1 つも欠けず、待つ相手も残る", ({ skip }) => {
    const domain = SCANNER_DOMAINS.find((each) => each.key === "sonarcloud");
    const file = ".github/workflows/ci.yaml";

    if (domain === undefined) throw new Error("SonarQube Cloud の宣言がありません");
    skip(!remaining.includes(domain));

    const before = parse(read(file)) as { jobs: Record<string, { needs?: string[] }> };
    const removed = applyDeclarations(domain, file, read(file));
    const after = parse(removed) as typeof before;

    expect(removed.toLowerCase()).not.toContain("sonar");
    expect(Object.keys(after.jobs)).toEqual(
      Object.keys(before.jobs).filter((id) => id !== "sonarcloud"),
    );
    expect(after.jobs["heavy-report"]?.needs).toEqual(
      before.jobs["heavy-report"]?.needs?.filter((id) => id !== "sonarcloud"),
    );
  });

  it("SonarQube Cloud を外すと、boilerplate 限定の記述を消す前でも後でも、待つ相手から sonarcloud だけが消える", ({
    skip,
  }) => {
    const domain = SCANNER_DOMAINS.find((each) => each.key === "sonarcloud");

    if (domain === undefined) throw new Error("SonarQube Cloud の宣言がありません");
    skip(!remaining.includes(domain));

    const manifest = read("scripts/setup/remove-licensed-scanners/scanner-manifest.ts");
    const declared = [
      ...strip(manifest).matchAll(
        /file: "\.github\/workflows\/ci\.yaml",\s+fragment: (".*"),\s+replacement: (".*"),/g,
      ),
    ].map(([, fragment, replacement]) => ({
      file: CI,
      fragment: String(JSON.parse(String(fragment))),
      replacement: String(JSON.parse(String(replacement))),
    }));
    const before = needsOf(strip(read(CI)));
    const expected = Object.fromEntries(
      Object.entries(before)
        .filter(([id]) => id !== "sonarcloud")
        .map(([id, needs]) => [id, needs?.filter((need) => need !== "sonarcloud")]),
    );
    const removedFirst = strip(applyDeclarations(domain, CI, read(CI)));
    const strippedFirst = applyDeclarations(
      { ...domain, docFragments: declared },
      CI,
      strip(read(CI)),
    );

    expect(before["ci-gate"]).toContain("sonarcloud");
    expect(needsOf(removedFirst)).toEqual(expected);
    expect(needsOf(strippedFirst)).toEqual(expected);
  });

  it("Dependency Review を外しても、同居するほかの検査は手順も投稿も 1 つも欠けない", ({
    skip,
  }) => {
    const domain = SCANNER_DOMAINS.find((each) => each.key === "dependency-review");
    const file = ".github/workflows/dependency-and-secrets.yaml";

    if (domain === undefined) throw new Error("Dependency Review の宣言がありません");
    skip(!remaining.includes(domain));

    const before = parse(read(file));
    const removed = applyDeclarations(domain, file, read(file));
    const after = parse(removed);
    const names = (workflow: Workflow) =>
      Object.values(workflow.jobs).flatMap((job) => (job.steps ?? []).map(({ name }) => name));

    expect(removed.toLowerCase()).not.toMatch(/dependency[-_ ]review/);
    expect(names(before).filter((name) => !names(after).includes(name))).toEqual([
      "dependency-review",
      "Write the dependency review log",
      "Comment dependency-review",
    ]);
  });

  it("コミット件名の prefix が、commitlint の enum に在る", () => {
    const rule = commitlint.rules?.["type-enum"] as [unknown, unknown, string[]] | undefined;
    const allowed = rule?.[2] ?? [];

    expect(allowed.length).toBeGreaterThan(0);

    for (const domain of SCANNER_DOMAINS) {
      expect(allowed).toContain(domain.commitSubject.split(":")[0]);
    }
  });

  it("コミット件名が句点で終わらない", () => {
    for (const domain of SCANNER_DOMAINS) {
      expect(domain.commitSubject.endsWith("。")).toBe(false);
    }
  });

  it("宛先の宣言が workflows か audit のキーを指す", () => {
    const declaration = parseDeclaration(read(".github/egress.yaml"));
    const keys = [...Object.keys(declaration.workflows), ...Object.keys(declaration.audit)];

    for (const domain of remaining) {
      for (const name of domain.egressWorkflows) {
        expect(keys, name).toContain(name);
      }
    }
  });

  it("宣言した塊が、現物に完全一致で在る", () => {
    for (const domain of remaining) {
      for (const { file, block } of domain.docBlocks) {
        expect(read(file), `${file}: ${block.trim().slice(0, 50)}`).toContain(block);
      }
    }
  });

  it("宣言した語句が、現物に完全一致で在る", () => {
    for (const domain of remaining) {
      for (const { file, fragment } of domain.docFragments) {
        expect(read(file), `${file}: ${fragment.slice(0, 50)}`).toContain(fragment);
      }
    }
  });

  it("宣言した見出しが、現物に在る", () => {
    for (const domain of remaining) {
      for (const { file, heading } of domain.docSections) {
        expect(read(file).split("\n"), `${file}: ${heading}`).toContain(heading);
      }
    }
  });

  it("名前を探す文書がすべて実在する", () => {
    const missing = [...new Set(SCANNER_DOMAINS.flatMap((domain) => domain.docMentions))].filter(
      (target) => !exists(target),
    );

    expect(missing).toEqual([]);
  });

  it("塊か節を落とす文書に日本語訳があれば、訳の側にも落とすものを宣言する", () => {
    const unpaired = SCANNER_DOMAINS.flatMap((domain) => {
      const declared = new Set(
        [...domain.docBlocks, ...domain.docSections].map(({ file }) => file),
      );

      return [...declared]
        .filter((file) => file.endsWith(".md") && !file.endsWith(".ja.md"))
        .map((file) => file.replace(/\.md$/, ".ja.md"))
        .filter((mirror) => exists(mirror) && !declared.has(mirror))
        .map((mirror) => `${domain.key}: ${mirror}`);
    });

    expect(unpaired).toEqual([]);
  });

  it("共有の散文を畳む CodeQL を最後に置く", () => {
    expect(SCANNER_DOMAINS.at(-1)?.key).toBe("codeql");
  });

  // ----- 異常系 -----
  it("目印が無い製品は、宣言したものが 1 つも残っていない（目印だけのずれを、撤去済みと読まない）", () => {
    const { workflows, audit } = parseDeclaration(read(".github/egress.yaml"));

    for (const domain of SCANNER_DOMAINS.filter((each) => !remaining.includes(each))) {
      expect(domain.paths.filter(exists)).toEqual([]);
      expect(domain.egressWorkflows.filter((name) => name in workflows || name in audit)).toEqual(
        [],
      );
      expect(
        domain.docFragments.filter(
          ({ file, fragment }) => exists(file) && read(file).includes(fragment),
        ),
      ).toEqual([]);
      expect(
        domain.docSections.filter(
          ({ file, heading }) => exists(file) && read(file).split("\n").includes(heading),
        ),
      ).toEqual([]);
      expect(
        domain.docBlocks.filter(({ file, block }) => exists(file) && read(file).includes(block)),
      ).toEqual([]);
    }
  });

  it("名前を探す文書が空でない", () => {
    for (const domain of SCANNER_DOMAINS) {
      expect(domain.docMentions.length).toBeGreaterThan(0);
      expect(domain.mentionPatterns.length).toBeGreaterThan(0);
    }
  });
});
