import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ContainedPath } from "../lib/contained-path";
import {
  type ActionRef,
  collectRefs,
  isSupportedTag,
  parseUses,
  refKey,
  refPath,
  targetFiles,
  unparsedUses,
  unsupportedTagLines,
  usesMatches,
  usesPattern,
} from "./uses-reference";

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

const ref = (repo: string, sub: string, tag: string): ActionRef => ({ repo, sub, tag });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "uses-reference-"));
});

afterEach(() => {
  rmSync(root, { force: true, recursive: true });
});

describe("refKey", () => {
  // ----- 正常系 -----
  it("repo と版でキーを作り、サブパスを含めない", () => {
    expect(refKey(ref("github/codeql-action", "init", "v4"))).toBe("github/codeql-action@v4");
  });
});

describe("refPath", () => {
  // ----- 正常系 -----
  it("サブパスを持つ参照を owner/repo/sub へ復元する", () => {
    expect(refPath(ref("github/codeql-action", "init", "v4"))).toBe("github/codeql-action/init");
  });

  it("サブパスを持たない参照は repo をそのまま返す", () => {
    expect(refPath(ref("actions/checkout", "", "v7"))).toBe("actions/checkout");
  });
});

describe("parseUses", () => {
  // ----- 正常系 -----
  it("owner/repo と版から参照を組み立てる", () => {
    expect(parseUses("actions/checkout", "v7", undefined)).toEqual(
      ref("actions/checkout", "", "v7"),
    );
  });

  it("サブパスを sub へ分ける", () => {
    expect(parseUses("github/codeql-action/init", "v4", undefined)).toEqual(
      ref("github/codeql-action", "init", "v4"),
    );
  });

  it("多段のサブパスを区切りごと sub へ残す", () => {
    expect(parseUses("owner/repo/first/second", "v1", undefined)).toEqual(
      ref("owner/repo", "first/second", "v1"),
    );
  });

  it("固定済みの行では末尾コメントの版を採る", () => {
    expect(parseUses("actions/checkout", "9c091bb", "v7.0.0")).toEqual(
      ref("actions/checkout", "", "v7.0.0"),
    );
  });

  it("空のコメントは版として採らず ref 側を使う", () => {
    expect(parseUses("actions/checkout", "v7", "")).toEqual(ref("actions/checkout", "", "v7"));
  });

  // ----- 異常系 -----
  it("ローカル参照を固定対象外にする", () => {
    expect(parseUses("./.github/actions/setup", "", undefined)).toBeNull();
  });

  it("owner/repo の形を成さない参照を固定対象外にする", () => {
    expect(parseUses("checkout", "v7", undefined)).toBeNull();
  });

  it("container image 参照を固定対象外にする", () => {
    expect(parseUses("docker://alpine", "3.24", undefined)).toBeNull();
  });

  it("registry を持つ container image 参照も固定対象外にする", () => {
    expect(parseUses("docker://ghcr.io/owner/app", "1.0.0", undefined)).toBeNull();
  });
});

describe("usesPattern", () => {
  // ----- 正常系 -----
  it("ブロック記法の uses 行から path・ref・コメントを取り出す", () => {
    const matches = [
      ..."      - uses: actions/checkout@9c091bb # v7.0.0\n".matchAll(usesPattern()),
    ];

    expect(matches).toHaveLength(1);
    expect(matches[0]?.slice(2, 5)).toEqual(["actions/checkout", "9c091bb", "v7.0.0"]);
  });

  it("タブでインデントされた uses 行も解釈する", () => {
    const matches = [..."\t\t- uses: actions/checkout@9c091bb # v7.0.0\n".matchAll(usesPattern())];

    expect(matches[0]?.slice(2, 5)).toEqual(["actions/checkout", "9c091bb", "v7.0.0"]);
  });

  // ----- 異常系 -----
  it("複数行を 1 つのマッチへ結合しない", () => {
    const source = "      - uses: actions/checkout@v7\n      - uses: actions/cache@v6\n";

    const matches = [...source.matchAll(usesPattern())];

    expect(matches.map((match) => match.slice(2, 5))).toEqual([
      ["actions/checkout", "v7", undefined],
      ["actions/cache", "v6", undefined],
    ]);
  });

  it("進めた lastIndex を次の呼び出しへ持ち越さない", () => {
    const source = "      - uses: actions/checkout@v7\n      - uses: actions/cache@v6\n";
    const used = usesPattern();
    used.exec(source);

    expect([...source.matchAll(usesPattern())]).toHaveLength(2);
  });
});

describe("targetFiles", () => {
  // ----- 正常系 -----
  it("workflow 定義と composite action 定義を名前順で集める", () => {
    place(".github/workflows/test.yaml", "");
    place(".github/workflows/lint.yml", "");
    place(".github/actions/setup/action.yml", "");

    expect(targetFiles(root).map((file) => file.place)).toEqual(
      [
        join(root, ".github", "actions", "setup", "action.yml"),
        join(root, ".github", "workflows", "lint.yml"),
        join(root, ".github", "workflows", "test.yaml"),
      ].sort(),
    );
  });

  // ----- 異常系 -----
  it("workflow ディレクトリの YAML 以外を集めない", () => {
    place(".github/workflows/README.md", "");

    expect(targetFiles(root)).toEqual([]);
  });

  it("workflow ディレクトリ直下のディレクトリを集めない", () => {
    mkdirSync(join(root, ".github", "workflows", "nested.yaml"), { recursive: true });

    expect(targetFiles(root)).toEqual([]);
  });

  it("対象ディレクトリが無くても空を返す", () => {
    expect(targetFiles(root)).toEqual([]);
  });
});

describe("collectRefs", () => {
  // ----- 正常系 -----
  it("複数ファイルの参照をキー単位で集める", () => {
    const a = place("a.yaml", inSteps("      - uses: actions/checkout@v7\n"));
    const b = place("b.yaml", inSteps("      - uses: actions/cache@v6\n"));

    expect([...collectRefs([a, b]).keys()].sort()).toEqual([
      "actions/cache@v6",
      "actions/checkout@v7",
    ]);
  });

  it("同一キーが複数箇所に現れても 1 件に畳む", () => {
    const file = place(
      "a.yaml",
      inSteps("      - uses: actions/checkout@v7\n      - uses: actions/checkout@v7\n"),
    );

    expect([...collectRefs([file]).values()]).toEqual([ref("actions/checkout", "", "v7")]);
  });

  // ----- 異常系 -----
  it("run の本文の uses を集めない", () => {
    const file = place("a.yaml", inSteps("- run: |\n    uses: a/b@v1\n"));

    expect(collectRefs([file]).size).toBe(0);
  });

  it("固定対象外の参照を集めない", () => {
    const file = place("a.yaml", inSteps("      - uses: ./.github/actions/setup@v1\n"));

    expect(collectRefs([file]).size).toBe(0);
  });
});

describe("usesMatches", () => {
  // ----- 正常系 -----
  it("参照として書かれた uses の行を、書かれた順に返す", () => {
    const source = inSteps("- uses: a/b@v1\n- name: c\n  uses: c/d@v2 # v2\n");

    expect(usesMatches(source).map((match) => match.slice(2, 5))).toEqual([
      ["a/b", "v1", undefined],
      ["c/d", "v2", "v2"],
    ]);
  });

  // ----- 異常系 -----
  it.each([
    ["run の本文", inSteps("- run: |\n    uses: a/b@v1\n")],
    ["with の値", "runs:\n  steps:\n    - with:\n        uses: a/b@v1\n"],
    ["YAML として読めない定義", inSteps("- uses: a/b@v1\n- [\n")],
  ])("%sからは返さない", (_, source) => {
    expect(usesMatches(source)).toEqual([]);
  });
});

describe("unparsedUses", () => {
  /** 解釈できるブロック記法の 1 行。報告された行番号が対象の行を指すことを確かめるために前置する。 */
  const pinned = "  - uses: actions/checkout@9c091bb # v7.0.0\n";

  /** 報告された行番号だけを取り出す。 */
  const unparsedUsesLines = (data: string): number[] =>
    unparsedUses("w.yaml", data).map((report) => Number(/^w\.yaml:(\d+)/.exec(report)?.[1]));

  /** step の断片の中で、報告された行番号を返す。 */
  const linesInSteps = (steps: string): number[] =>
    unparsedUsesLines(inSteps(steps)).map((line) => line - 2);

  // ----- 正常系 -----
  it("解釈できたブロック記法の行を取りこぼしとして数えない", () => {
    expect(linesInSteps(pinned)).toEqual([]);
  });

  it("uses を持たない行を取りこぼしとして数えない", () => {
    expect(linesInSteps("  - name: checkout\n")).toEqual([]);
  });

  it("行全体がコメントなら取りこぼしとして扱わない", () => {
    expect(linesInSteps("  # uses: actions/checkout@v7\n")).toEqual([]);
  });

  it("ローカル参照を取りこぼしとして扱わない", () => {
    expect(linesInSteps("  - {uses: ./.github/actions/setup}\n")).toEqual([]);
  });

  it("版を持たない参照を取りこぼしとして扱わない", () => {
    expect(linesInSteps("  - {uses: actions/checkout}\n")).toEqual([]);
  });

  it("run スクリプトが出力する uses を取りこぼしとして扱わない", () => {
    const source = [
      "# 1 行目",
      "  - run: |",
      '      echo "  - uses: actions/checkout@v7"',
      "",
    ].join("\n");

    expect(linesInSteps(source)).toEqual([]);
  });

  it("ブロックが終わった後の uses は取りこぼしとして扱う", () => {
    const source = [
      "# 1 行目",
      "  - run: |",
      '      echo "  - uses: actions/checkout@v7"',
      '  - uses: "actions/cache@v6"',
      "",
    ].join("\n");

    expect(linesInSteps(source)).toEqual([4]);
  });

  it("container image 参照を取りこぼしとして扱わない", () => {
    expect(linesInSteps("      - uses: docker://alpine:3.24\n")).toEqual([]);
  });

  it("対応記法の外にある container image 参照も取りこぼしとして扱わない", () => {
    expect(linesInSteps('      - uses: "docker://alpine:3.24"\n')).toEqual([]);
  });

  // ----- 異常系 -----
  it("flow mapping で書かれた uses を取りこぼしとして返す", () => {
    expect(linesInSteps(`${pinned}  - {name: X, uses: actions/checkout@v7}\n`)).toEqual([2]);
  });

  it("引用符付きで書かれた uses を取りこぼしとして返す", () => {
    expect(linesInSteps(`${pinned}  - uses: "actions/checkout@v7"\n`)).toEqual([2]);
  });

  it("引用符付きのキーで書かれた uses を取りこぼしとして返す", () => {
    expect(linesInSteps(`${pinned}  - "uses": actions/checkout@v7\n`)).toEqual([2]);
  });

  it("行の続きを次の行に持つ uses を取りこぼしとして返す", () => {
    expect(linesInSteps("  - uses: actions/checkout@v7\n      -beta\n")).toEqual([1]);
  });

  it("owner/repo の形を成さない値を取りこぼしとして返す", () => {
    expect(linesInSteps(`${pinned}  - uses: checkout\n`)).toEqual([2]);
  });

  it("YAML として読めない定義を、参照が無いと読まずに返す", () => {
    expect(unparsedUsesLines("steps: [\n")).toEqual([2]);
  });

  it.each(["env", "outputs", "secrets", "services", "with"])(
    "job の %s の下の uses を参照として数えない",
    (key) => {
      expect(unparsedUsesLines(`jobs:\n  a:\n    ${key}:\n      uses: "a/b@v1"\n`)).toEqual([]);
    },
  );

  it.each([
    ["step の with", "jobs:\n  a:\n    steps:\n      - with: { uses: a/b@v1 }\n"],
    ["step の env", "runs:\n  steps:\n    - env: { uses: a/b@v1 }\n"],
    ["matrix", "jobs:\n  a:\n    strategy: { matrix: { uses: a/b@v1 } }\n"],
    ["container の env", "jobs:\n  a:\n    container: { env: { uses: a/b@v1 } }\n"],
    ["workflow の env", "env: { uses: a/b@v1 }\n"],
    ["workflow_dispatch の inputs", "on: { workflow_dispatch: { inputs: { uses: {} } } }\n"],
    ["workflow_call の inputs", "on: { workflow_call: { inputs: { uses: {} } } }\n"],
    ["workflow_call の outputs", "on: { workflow_call: { outputs: { uses: {} } } }\n"],
    ["workflow_call の secrets", "on: { workflow_call: { secrets: { uses: {} } } }\n"],
    ["composite action の inputs", "inputs: { uses: {} }\n"],
    ["composite action の outputs", "outputs: { uses: {} }\n"],
    ["composite action の env", "runs: { env: { uses: a/b@v1 } }\n"],
  ])("%s の下の uses を参照として数えない", (_, source) => {
    expect(unparsedUsesLines(source)).toEqual([]);
  });

  it.each(["jobs", "inputs", "outputs", "env", "with", "services", "secrets", "uses"])(
    "job の名前が %s でも、env は数えず、uses だけを読む",
    (name) => {
      const job = (uses: string) =>
        `jobs:\n  ${name}:\n    env: { uses: a/b@v1 }\n    steps:\n      - uses: ${uses}\n`;

      expect(usesMatches(job("c/d@v1"))).toHaveLength(1);
      expect(unparsedUsesLines(job("c/d@v1"))).toEqual([]);
      expect(unparsedUsesLines(job("[c/d@v1]"))).toEqual([5]);
    },
  );

  it("除くキーと同じ名前の job の uses は、参照として数える", () => {
    expect(unparsedUsesLines('jobs:\n  env:\n    uses: "a/b/w.yaml@v1"\n')).toEqual([3]);
  });

  it("対応記法の外の uses は、位置だけを返す", () => {
    expect(unparsedUses("w.yaml", inSteps('- uses: "a/b@v1"\n'))).toEqual(["w.yaml:3"]);
  });

  it.each([
    ["根に置いた step", "- uses: ./a\n"],
    ["job の知らない項目の中", "jobs: { a: { b: { uses: ./a } } }\n"],
    ["job の名前に付けた値", "jobs: { uses: ./a }\n"],
  ])("%sの uses は、値によらず、直し方を添えて返す", (_, source) => {
    expect(unparsedUses("w.yaml", source)).toEqual([
      expect.stringMatching(/^w\.yaml:1（この場所の uses は.*uses-places\.ts/),
    ]);
    expect(usesMatches(source.replace("./a", "a/b@v1"))).toEqual([]);
  });

  it("タグの付いた << を、直し方を添えて返す", () => {
    expect(unparsedUses("w.yaml", "jobs: { a: { ! <<: { uses: a/b@v1 } } }\n")).toEqual([
      expect.stringMatching(/^w\.yaml:1（<< にタグを付けず/),
    ]);
  });

  it("YAML 1.1 の workflow でも、入力に付けた uses という名前を数えない", () => {
    const source = "%YAML 1.1\n---\non:\n  workflow_dispatch:\n    inputs:\n      uses: {}\n";

    expect(unparsedUsesLines(source)).toEqual([]);
  });

  it("値が並びの uses を取りこぼしとして返す", () => {
    expect(linesInSteps(`${pinned}  - uses: [actions/checkout@v7]\n`)).toEqual([2]);
  });

  it("anchor を付けて書かれた uses を取りこぼしとして返す", () => {
    expect(linesInSteps(`${pinned}  - uses: &co actions/checkout@v7\n`)).toEqual([2]);
  });

  it("alias で書かれた uses を取りこぼしとして返す", () => {
    expect(linesInSteps("- name: &co a/b@v1\n- uses: *co\n")).toEqual([2]);
  });

  it("指す先の無い alias で書かれた uses を取りこぼしとして返す", () => {
    expect(linesInSteps(`${pinned}  - uses: *co\n`)).toEqual([2]);
  });

  it("タグを付けて書かれた uses を取りこぼしとして返す", () => {
    expect(linesInSteps(`${pinned}  - uses: !!str actions/checkout@v7\n`)).toEqual([2]);
  });

  it("値を次の行に置いた uses を取りこぼしとして返す", () => {
    expect(linesInSteps(`${pinned}  - uses:\n      actions/checkout@v7\n`)).toEqual([2]);
  });

  it("折りたたみスカラーで書かれた uses を取りこぼしとして返す", () => {
    expect(linesInSteps(`${pinned}  - uses: >-\n      actions/checkout@v7\n`)).toEqual([2]);
  });
});

describe("isSupportedTag", () => {
  // ----- 正常系 -----
  it("英数と . _ - + / だけで書かれた版を通す", () => {
    expect(isSupportedTag("v7.1.0")).toBe(true);
    expect(isSupportedTag("release/v1_0+build-2")).toBe(true);
  });

  // ----- 異常系 -----
  it("コマンドの区切りに使われる文字を落とす", () => {
    expect(isSupportedTag("v7;id")).toBe(false);
    expect(isSupportedTag("v7&&id")).toBe(false);
    expect(isSupportedTag("v7|id")).toBe(false);
  });

  it("語を分ける空白を落とす", () => {
    expect(isSupportedTag("v7 v8")).toBe(false);
  });

  it("置換や引用に使われる文字を落とす", () => {
    expect(isSupportedTag("v7$(id)")).toBe(false);
    expect(isSupportedTag('v7"')).toBe(false);
    expect(isSupportedTag("v7`id`")).toBe(false);
  });

  it("空の版を落とす", () => {
    expect(isSupportedTag("")).toBe(false);
  });
});

describe("unsupportedTagLines", () => {
  /** step の断片の中で、報告された行番号を返す。 */
  const linesInSteps = (steps: string): number[] =>
    unsupportedTagLines(inSteps(steps)).map((line) => line - 2);

  // ----- 正常系 -----
  it("受け付ける文字だけの版を挙げない", () => {
    expect(linesInSteps("      - uses: actions/checkout@abc # v7.1.0\n")).toEqual([]);
  });

  it("固定対象外の参照は版を見ない", () => {
    expect(linesInSteps("      - uses: ./.github/actions/setup@v7;id\n")).toEqual([]);
  });

  it("run の本文の uses は版を見ない", () => {
    expect(linesInSteps("- run: |\n    uses: a/b@v7;id\n")).toEqual([]);
  });

  // ----- 異常系 -----
  it("末尾コメントの版に使えない文字があれば行番号を挙げる", () => {
    const data = "# 1 行目\n      - uses: actions/checkout@abc # v7;id\n";

    expect(linesInSteps(data)).toEqual([2]);
  });

  it("コメントを持たない行では @ 側の版を見る", () => {
    const data = "# 1 行目\n\n      - uses: actions/checkout@v7;id\n";

    expect(linesInSteps(data)).toEqual([3]);
  });

  it("同じファイルに複数あれば、それぞれの行番号を挙げる", () => {
    const data = [
      "# 1 行目",
      "      - uses: actions/checkout@abc # v7;id",
      "      - uses: actions/cache@abc # v6.1.0",
      "      - uses: actions/setup-node@abc # v5|id",
      "",
    ].join("\n");

    expect(linesInSteps(data)).toEqual([2, 4]);
  });
});
