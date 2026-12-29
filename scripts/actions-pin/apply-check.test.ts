import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ContainedPath } from "../lib/contained-path";
import { applyPins, rewritePins } from "./apply-check";

const SHA = "9c091bb21b7c1c1d1991bb908d89e4e9dddfe3e0";

let root: string;

/** `<root>/<relativePath>` へ親ディレクトリごとファイルを置き、確かめたパスを返す。 */
function place(relativePath: string, content: string): ContainedPath {
  const target = join(root, relativePath);
  mkdirSync(join(target, ".."), { recursive: true });
  writeFileSync(target, content);

  return ContainedPath.follow(root, target);
}

/** step の断片を、composite action の定義の中へ置く。前に 2 行が付く。 */
const inSteps = (steps: string): string => `runs:\n  steps:\n${steps.replace(/^(?=.)/gm, "    ")}`;

const lockOf = (...entries: [string, string][]): Map<string, string> => new Map(entries);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "actions-pin-apply-"));
});

afterEach(() => {
  rmSync(root, { force: true, recursive: true });
});

describe("rewritePins", () => {
  // ----- 正常系 -----
  it("uses を SHA へ固定し、版を末尾コメントへ残す", () => {
    const result = rewritePins(
      inSteps("      - uses: actions/checkout@v7\n"),
      lockOf(["actions/checkout@v7", SHA]),
    );

    expect(result.out).toBe(inSteps(`      - uses: actions/checkout@${SHA} # v7\n`));
    expect(result.referenced).toEqual(["actions/checkout@v7"]);
    expect(result.missing).toEqual([]);
  });

  it("サブパスを持つ参照を owner/repo/sub の形へ戻して固定する", () => {
    const result = rewritePins(
      inSteps("      - uses: github/codeql-action/init@v4\n"),
      lockOf(["github/codeql-action@v4", SHA]),
    );

    expect(result.out).toBe(inSteps(`      - uses: github/codeql-action/init@${SHA} # v4\n`));
  });

  it("固定済みの行を版そのままで書き直す", () => {
    const line = inSteps(`      - uses: actions/checkout@${SHA} # v7.0.0\n`);

    expect(rewritePins(line, lockOf(["actions/checkout@v7.0.0", SHA])).out).toBe(line);
  });

  // ----- 異常系 -----
  it("run の本文の uses は、ロックファイルに在る名前でも書き換えない", () => {
    const script = "- run: |\n    uses: actions/checkout@v7\n";

    const result = rewritePins(
      inSteps(`${script}- uses: actions/checkout@v7\n`),
      lockOf(["actions/checkout@v7", SHA]),
    );

    expect(result.out).toBe(inSteps(`${script}- uses: actions/checkout@${SHA} # v7\n`));
    expect(result.referenced).toEqual(["actions/checkout@v7"]);
  });

  it("CRLF の改行を保ち、alias と << で使い回した定義を 1 度だけ固定する", () => {
    const source = (uses: string) =>
      ["x: 1", "jobs:", "  a: &a", `    uses: ${uses}`, "  b: *a", "  c:", "    <<: *a", ""].join(
        "\r\n",
      );
    const result = rewritePins(source("o/r/w.yaml@v1"), lockOf(["o/r@v1", SHA]));

    expect(result.out).toBe(source(`o/r/w.yaml@${SHA} # v1`));
    expect(result.referenced).toEqual(["o/r@v1"]);
  });

  it("run の本文の uses を、未登録に数えない", () => {
    expect(rewritePins(inSteps("- run: |\n    uses: a/b@v1\n"), lockOf()).missing).toEqual([]);
  });

  it("ロックファイルに無い参照は書き換えず missing へ挙げる", () => {
    const line = inSteps("      - uses: actions/checkout@v7\n");
    const result = rewritePins(line, lockOf());

    expect(result.out).toBe(line);
    expect(result.missing).toEqual(["actions/checkout@v7"]);
  });

  it("固定対象外のローカル参照は書き換えず参照にも数えない", () => {
    const line = inSteps("      - uses: ./.github/actions/setup@v1\n");
    const result = rewritePins(line, lockOf());

    expect(result.out).toBe(line);
    expect(result.referenced).toEqual([]);
  });
});

describe("applyPins", () => {
  // ----- 正常系 -----
  it("dryRun では書き換えず、ずれたファイルを drifted へ挙げる", () => {
    const file = place("w.yaml", inSteps("      - uses: actions/checkout@v7\n"));
    const report = applyPins(root, [file], lockOf(["actions/checkout@v7", SHA]), true);

    expect(report.drifted).toEqual(["w.yaml"]);
    expect(report.updated).toEqual([]);
    expect(file.read()).toBe(inSteps("      - uses: actions/checkout@v7\n"));
  });

  it("dryRun でなければ書き換え、updated へ挙げる", () => {
    const file = place("w.yaml", inSteps("      - uses: actions/checkout@v7\n"));
    const report = applyPins(root, [file], lockOf(["actions/checkout@v7", SHA]), false);

    expect(report.updated).toEqual(["w.yaml"]);
    expect(report.drifted).toEqual([]);
    expect(file.read()).toBe(inSteps(`      - uses: actions/checkout@${SHA} # v7\n`));
  });

  it("既に固定済みなら drifted にも updated にも挙げない", () => {
    const file = place("w.yaml", inSteps(`      - uses: actions/checkout@${SHA} # v7\n`));
    const lock = lockOf(["actions/checkout@v7", SHA]);
    const report = applyPins(root, [file], lock, true);

    expect(report.drifted).toEqual([]);
    expect(report.missing).toEqual([]);
    expect(applyPins(root, [file], lock, false).updated).toEqual([]);
  });

  it("同じファイルを指すパスが 2 つあれば、どちらも挙げ、同じ内容に固定する", () => {
    const file = place("w.yaml", inSteps("- uses: actions/checkout@v7\n"));
    symlinkSync("w.yaml", join(root, "link.yaml"));
    const link = ContainedPath.follow(root, join(root, "link.yaml"));

    const report = applyPins(root, [file, link], lockOf(["actions/checkout@v7", SHA]), false);

    expect(report.updated).toEqual(["link.yaml", "w.yaml"]);
    expect(file.read()).toBe(inSteps(`- uses: actions/checkout@${SHA} # v7\n`));
  });

  // ----- 異常系 -----
  it("未登録の参照があれば書き込まずに missing を返す", () => {
    const file = place("w.yaml", inSteps("      - uses: actions/checkout@v7\n"));
    const report = applyPins(root, [file], lockOf(), false);

    expect(report.missing).toEqual(["actions/checkout@v7"]);
    expect(report.updated).toEqual([]);
    expect(file.read()).toBe(inSteps("      - uses: actions/checkout@v7\n"));
  });

  it("どの uses からも参照されないキーを orphans へ挙げる", () => {
    const file = place("w.yaml", inSteps("      - uses: actions/checkout@v7\n"));
    const report = applyPins(
      root,
      [file],
      lockOf(["actions/checkout@v7", SHA], ["actions/cache@v6", SHA]),
      true,
    );

    expect(report.orphans).toEqual(["actions/cache@v6"]);
  });

  it("参照されないキーだけを理由に、書き込まずに止める", () => {
    const file = place("w.yaml", inSteps("- uses: actions/checkout@v7\n"));
    const lock = lockOf(["actions/checkout@v7", SHA], ["actions/cache@v6", SHA]);
    const report = applyPins(root, [file], lock, false);

    expect(report.orphans).toEqual(["actions/cache@v6"]);
    expect(report).toMatchObject({ missing: [], unparsed: [], unsupportedTags: [], updated: [] });
    expect(file.read()).toBe(inSteps("- uses: actions/checkout@v7\n"));
  });

  it("対応記法の外の uses を位置付きで unparsed へ挙げる", () => {
    const file = place("w.yaml", inSteps("# 1 行目\n  - {uses: actions/checkout@v7}\n"));
    const report = applyPins(root, [file], lockOf(["actions/checkout@v7", SHA]), true);

    expect(report.unparsed).toEqual(["w.yaml:4"]);
  });

  it("版に使えない文字を含む uses を位置付きで unsupportedTags へ挙げる", () => {
    const file = place("w.yaml", inSteps("# 1 行目\n      - uses: actions/checkout@v7 # v7;id\n"));
    const report = applyPins(root, [file], lockOf(), true);

    expect(report.unsupportedTags).toEqual(["w.yaml:4"]);
  });

  it("版に使えない文字だけを理由に、書き込まずに止める", () => {
    const file = place("w.yaml", inSteps("      - uses: actions/checkout@v7 # v7;id\n"));
    const report = applyPins(root, [file], lockOf(["actions/checkout@v7;id", SHA]), false);

    expect(report.updated).toEqual([]);
    expect(file.read()).toBe(inSteps("      - uses: actions/checkout@v7 # v7;id\n"));
    expect(report.missing).toEqual([]);
    expect(report.orphans).toEqual([]);
    expect(report.unparsed).toEqual([]);
  });

  it("対応記法の外の uses だけを理由に、書き込まずに止める", () => {
    const source = inSteps("- uses: actions/checkout@v7\n- {uses: actions/checkout@v7}\n");
    const file = place("w.yaml", source);
    const report = applyPins(root, [file], lockOf(["actions/checkout@v7", SHA]), false);

    expect(report.updated).toEqual([]);
    expect(file.read()).toBe(source);
    expect(report.unparsed).toEqual(["w.yaml:4"]);
    expect(report).toMatchObject({ missing: [], orphans: [], unsupportedTags: [] });
  });

  it("1 ファイルでも中断条件に当たれば、他のファイルも書き換えない", () => {
    const ok = place("a.yaml", inSteps("      - uses: actions/checkout@v7\n"));
    const ng = place("b.yaml", inSteps("      - uses: actions/cache@v6\n"));
    const report = applyPins(root, [ok, ng], lockOf(["actions/checkout@v7", SHA]), false);

    expect(report.missing).toEqual(["actions/cache@v6"]);
    expect(report.updated).toEqual([]);
    expect(ok.read()).toBe(inSteps("      - uses: actions/checkout@v7\n"));
  });
});
