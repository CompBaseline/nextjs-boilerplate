import { describe, expect, it } from "vitest";

import type { ScannerDomain } from "./scanner-manifest";
import {
  applyDeclarations,
  blockers,
  declaredFiles,
  findMentions,
  hiddenChanges,
  isPinReferenced,
  isPresent,
  leftoverDeclarations,
  MalformedHeadingError,
  MissingDeclarationError,
  partitionDomains,
  removeSection,
  replaceExact,
  repoOf,
  rewritablePaths,
  touchedPaths,
} from "./scanner-removal";

const domain: ScannerDomain = {
  key: "x",
  label: "X",
  commitSubject: "CI: X を撤去する",
  presenceMarker: "a.yaml",
  presenceText: "uses: x",
  paths: [],
  egressWorkflows: [],
  pinActions: [],
  docBlocks: [
    { file: "a.yaml", block: "- uses: x\n" },
    { file: "a.yaml", block: "- env: x\n" },
  ],
  docFragments: [{ file: "a.yaml", fragment: "x / y", replacement: "y" }],
  docSections: [{ file: "b.md", heading: "## X" }],
  docMentions: [],
  mentionPatterns: [],
};

describe("MissingDeclarationError", () => {
  // ----- 正常系 -----
  it("どのファイルの何が見つからなかったかを文面に持つ", () => {
    const error = new MissingDeclarationError("SECURITY.md", "語句", "SonarQube Cloud");

    expect(error.name).toBe("MissingDeclarationError");
    expect(error.message).toContain("SECURITY.md");
    expect(error.message).toContain("語句");
    expect(error.message).toContain("SonarQube Cloud");
  });
});

describe("MalformedHeadingError", () => {
  // ----- 正常系 -----
  it("どのファイルのどの宣言が見出しでなかったかを文面に持つ", () => {
    const error = new MalformedHeadingError("SECURITY.md", "SonarQube Cloud のライセンス");

    expect(error.name).toBe("MalformedHeadingError");
    expect(error.message).toContain("SECURITY.md");
    expect(error.message).toContain("SonarQube Cloud のライセンス");
  });
});

describe("replaceExact", () => {
  // ----- 正常系 -----
  it("完全一致した箇所を置換後の語句へ差し替える", () => {
    expect(
      replaceExact("codeql / sonarcloud", "codeql / sonarcloud", "sonarcloud", "f.md", "語句"),
    ).toBe("sonarcloud");
  });

  it("置換後が空なら取り除く", () => {
    expect(replaceExact("a + b + c", " + b", "", "f.md", "語句")).toBe("a + c");
  });

  it("同じ語句が複数あっても最初の 1 箇所だけを差し替える", () => {
    expect(replaceExact("x,x,", "x,", "", "f.md", "語句")).toBe("x,");
  });

  // ----- 異常系 -----
  it("一致が無ければ投げる（動いた行を黙って素通りさせない）", () => {
    expect(() => replaceExact("abc", "zzz", "", "f.md", "語句")).toThrow(MissingDeclarationError);
  });
});

describe("removeSection", () => {
  const doc = [
    "## 見出し A",
    "",
    "本文 A",
    "",
    "### 対象",
    "",
    "消える本文",
    "",
    "### 次",
    "",
    "残る本文",
    "",
  ].join("\n");

  // ----- 正常系 -----
  it("見出しと本文を、次の同レベルの見出しの手前まで落とす", () => {
    const result = removeSection(doc, "### 対象", "f.md");

    expect(result).not.toContain("消える本文");
    expect(result).toContain("### 次");
    expect(result).toContain("残る本文");
  });

  it("上位レベルの見出しでも境界として止まる", () => {
    const nested = ["### 対象", "", "消える", "", "## 上位", "", "残る", ""].join("\n");

    expect(removeSection(nested, "### 対象", "f.md")).toContain("## 上位");
  });

  it("最後の節なら本文の終端までを落とす", () => {
    const tail = ["## A", "", "本文", "", "### 対象", "", "消える", ""].join("\n");
    const result = removeSection(tail, "### 対象", "f.md");

    expect(result).not.toContain("消える");
    expect(result).toContain("本文");
  });

  it("見出しの手前の空行を残し、隣り合う 2 節を続けて消しても区切りが尽きない", () => {
    const adjacent = ["本文", "", "### A", "", "a", "", "### B", "", "b", "", "### C", ""].join(
      "\n",
    );
    const result = removeSection(removeSection(adjacent, "### A", "f.md"), "### B", "f.md");

    expect(result).toBe(["本文", "", "### C", ""].join("\n"));
  });

  // ----- 異常系 -----
  it("見出しが無ければ投げる", () => {
    expect(() => removeSection(doc, "### 無い", "f.md")).toThrow(MissingDeclarationError);
  });

  it("見出しの形をしていない宣言は、同じ行が本文にあっても投げる", () => {
    expect(() => removeSection(doc, "本文 A", "f.md")).toThrow(MalformedHeadingError);
  });

  it("# の後ろに空白が無い宣言も投げる", () => {
    expect(() => removeSection("###対象\n\n消える\n", "###対象", "f.md")).toThrow(
      MalformedHeadingError,
    );
  });
});

describe("repoOf", () => {
  // ----- 正常系 -----
  it("版を外して owner/repo を返す", () => {
    expect(repoOf("github/codeql-action@v4.37.6")).toBe("github/codeql-action");
  });

  it("版を持たないキーはそのまま返す", () => {
    expect(repoOf("github/codeql-action")).toBe("github/codeql-action");
  });
});

describe("isPinReferenced", () => {
  // ----- 正常系 -----
  it("残る workflow がサブパス付きで使っていれば参照とみなす", () => {
    const surviving = ["    - uses: github/codeql-action/upload-sarif@v4.37.6"];

    expect(isPinReferenced("github/codeql-action@v4.37.6", surviving)).toBe(true);
  });

  // ----- 異常系 -----
  it("どの workflow も使っていなければ孤児とみなす", () => {
    const surviving = ["    - uses: actions/checkout@v7.0.0"];

    expect(isPinReferenced("SonarSource/sonarqube-scan-action@v8.2.1", surviving)).toBe(false);
  });

  it("名前が前方一致するだけの action を参照とみなさない", () => {
    expect(isPinReferenced("actions/cache", ["    - uses: actions/checkout@v7.0.0"])).toBe(false);
  });
});

describe("findMentions", () => {
  // ----- 正常系 -----
  it("綴りを含む行を、行番号つきで挙げる", () => {
    const content = ["# 見出し", "CodeQL の層", "無関係な行"].join("\n");

    expect(findMentions("docs/x.md", content, ["CodeQL"])).toEqual([
      { file: "docs/x.md", line: 2, text: "CodeQL の層" },
    ]);
  });

  it("同じ行が複数の綴りに当たっても 1 件で返す", () => {
    const found = findMentions("docs/x.md", "CodeQL と codeql", ["CodeQL", "codeql"]);

    expect(found).toHaveLength(1);
  });

  // ----- 異常系 -----
  it("綴りが無ければ 0 件を返す", () => {
    expect(findMentions("docs/x.md", "何も無い", ["CodeQL"])).toEqual([]);
  });
});

describe("isPresent", () => {
  // ----- 正常系 -----
  it("目印のファイルが自分の本文を持てば、残っているとみなす", () => {
    expect(isPresent(domain, "- uses: x\n- uses: y\n")).toBe(true);
  });

  it("本文を宣言しない製品は、ファイルが在るだけで残っているとみなす", () => {
    expect(isPresent({ ...domain, presenceText: undefined }, "")).toBe(true);
  });

  // ----- 異常系 -----
  it("ファイルは在っても自分の本文が無ければ、撤去済みとみなす", () => {
    expect(isPresent(domain, "- uses: y\n")).toBe(false);
  });

  it("ファイルが無ければ、撤去済みとみなす", () => {
    expect(isPresent(domain, null)).toBe(false);
  });
});

describe("applyDeclarations", () => {
  // ----- 正常系 -----
  it("そのファイルに向けた塊と語句だけを、すべて当てる", () => {
    expect(applyDeclarations(domain, "a.yaml", "# x / y\n- uses: x\n- env: x\n- uses: y\n")).toBe(
      "# y\n- uses: y\n",
    );
  });

  it("節を落とす", () => {
    expect(applyDeclarations(domain, "b.md", "## X\n\n消える\n\n## Y\n")).toBe("## Y\n");
  });

  it("宣言の無いファイルは変えない", () => {
    expect(applyDeclarations(domain, "c.yaml", "- uses: x\n")).toBe("- uses: x\n");
  });

  // ----- 異常系 -----
  it("宣言が 1 つでも現物に無ければ投げる", () => {
    expect(() => applyDeclarations(domain, "a.yaml", "# x / y\n- uses: x\n")).toThrow(
      MissingDeclarationError,
    );
  });
});

describe("declaredFiles", () => {
  // ----- 正常系 -----
  it("塊・語句・節のファイルを、重複なく並べる", () => {
    expect(declaredFiles(domain)).toEqual(["a.yaml", "b.md"]);
  });

  // ----- 異常系 -----
  it("宣言が無ければ空を返す", () => {
    expect(declaredFiles({ ...domain, docBlocks: [], docFragments: [], docSections: [] })).toEqual(
      [],
    );
  });
});

describe("touchedPaths", () => {
  // ----- 正常系 -----
  it("消すもの、宣言した文書、共有のファイルを、重複なく並べる", () => {
    expect(
      touchedPaths(
        { ...domain, paths: ["x.yaml", "a.yaml"] },
        { pinLock: "pin.toml", egress: "egress.yaml", workflows: "workflows" },
      ),
    ).toEqual(["x.yaml", "a.yaml", "b.md", "pin.toml", "egress.yaml", "workflows"]);
  });
});

describe("rewritablePaths", () => {
  // ----- 正常系 -----
  it("共有のファイルを含め、workflow はディレクトリの代わりに定義だけを並べる", () => {
    const shared = { pinLock: "pin.toml", egress: "egress.yaml", workflows: "workflows" };

    expect(
      rewritablePaths([domain, { ...domain, paths: ["x.yaml"] }], shared, [
        "workflows/ci.yaml",
        "a.yaml",
      ]),
    ).toEqual(["a.yaml", "b.md", "pin.toml", "egress.yaml", "x.yaml", "workflows/ci.yaml"]);
  });
});

describe("leftoverDeclarations", () => {
  const removed: ScannerDomain = { ...domain, paths: ["x.yaml", "x"], egressWorkflows: ["x"] };

  /** 渡した本文だけが在るリポジトリの読み取り。 */
  const reading =
    (files: Record<string, string>) =>
    (file: string): string | null =>
      files[file] ?? null;

  // ----- 正常系 -----
  it("何も残っていなければ、文書が在っても無くても空を返す", () => {
    expect(leftoverDeclarations(removed, reading({}), ["y"])).toEqual([]);
    expect(
      leftoverDeclarations(
        removed,
        reading({ "a.yaml": "- uses: y\n", "b.md": "## X extra\n\n本文の ## X\n" }),
        ["y"],
      ),
    ).toEqual([]);
  });

  it.each([
    ["消すファイル", { "x.yaml": "" }, [], ["x.yaml"]],
    ["消すディレクトリ", { x: "" }, [], ["x"]],
    ["宛先の宣言", {}, ["x"], ["宛先の宣言 x"]],
    ["塊", { "a.yaml": "- env: x\n" }, [], ["a.yaml"]],
    ["語句", { "a.yaml": "x / y" }, [], ["a.yaml"]],
    ["節", { "b.md": "## X\n" }, [], ["b.md"]],
  ])("%s だけが残っていても拾う", (_, files, egressKeys, expected) => {
    expect(leftoverDeclarations(removed, reading(files), egressKeys)).toEqual(expected);
  });

  it("1 つの文書に幾つ残っていても、名前は 1 度だけ出す", () => {
    const files = { "a.yaml": "# x / y\n- uses: x\n- env: x\n" };

    expect(leftoverDeclarations(removed, reading(files), [])).toEqual(["a.yaml"]);
  });
});

describe("partitionDomains", () => {
  const other: ScannerDomain = {
    ...domain,
    key: "y",
    label: "Y",
    presenceMarker: "y.yaml",
    presenceText: undefined,
    egressWorkflows: ["y"],
    docBlocks: [],
    docFragments: [],
    docSections: [],
  };
  const read = (file: string): string | null => (file === "a.yaml" ? "- uses: x\n" : null);

  // ----- 正常系 -----
  it("目印が在る製品と、何も残っていない製品に分ける", () => {
    expect(partitionDomains([domain, other], read, ["x"])).toEqual({
      remaining: [domain],
      removed: [other],
    });
  });

  it("ほかの検査と分け合うファイルが在っても、自分の本文が無ければ撤去済みに入れる", () => {
    expect(partitionDomains([domain], () => "- uses: y\n", [])).toEqual({
      remaining: [],
      removed: [domain],
    });
  });

  // ----- 異常系 -----
  it("目印が無いのに宣言が残る製品があれば、製品と残りの名前を添えて止める", () => {
    expect(() => partitionDomains([domain, other], read, ["y"])).toThrow(
      "Y: 目印（y.yaml）はありませんが、次が残っています。撤去の途中の状態です: 宛先の宣言 y",
    );
  });
});

describe("hiddenChanges", () => {
  // ----- 正常系 -----
  it("assume-unchanged と skip-worktree の印が付いたファイルだけを選ぶ", () => {
    expect(hiddenChanges("H a.ts\0h b c.ts\0S d.ts\0s e.ts\0")).toEqual(["b c.ts", "d.ts", "e.ts"]);
  });

  it("印が無ければ空を返す", () => {
    expect(hiddenChanges("H a.ts\0H dir/S note.ts\0")).toEqual([]);
    expect(hiddenChanges("")).toEqual([]);
  });
});

describe("blockers", () => {
  const clean = { changes: "", ignored: [], hidden: [], unreadable: [] };

  // ----- 正常系 -----
  it("止める理由が無ければ空を返す", () => {
    expect(blockers(clean)).toEqual([]);
  });

  // ----- 異常系 -----
  it("未コミットの変更を、名前を添えて挙げる", () => {
    const reasons = blockers({ ...clean, changes: " M README.md\n?? new.txt\n" });

    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain(" M README.md\n?? new.txt");
  });

  it("git が無視しているファイルを、名前を添えて挙げる", () => {
    const reasons = blockers({ ...clean, ignored: ["x/.env", "x/log"] });

    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain("x/.env / x/log");
  });

  it("変更を git に見せない設定のファイルを、名前を添えて挙げる", () => {
    const reasons = blockers({ ...clean, hidden: ["x.properties"] });

    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain("x.properties");
  });

  it("読めない文書を、名前を添えて挙げる", () => {
    const reasons = blockers({ ...clean, unreadable: ["SECURITY.md"] });

    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain("SECURITY.md");
  });

  it("理由が重なれば、すべて挙げる", () => {
    const reasons = blockers({
      changes: "?? a.txt",
      ignored: ["b.txt"],
      hidden: ["c.txt"],
      unreadable: ["d.txt"],
    });

    expect(reasons).toHaveLength(4);
    for (const [index, name] of ["a.txt", "b.txt", "c.txt", "d.txt"].entries()) {
      expect(reasons[index]).toContain(name);
    }
  });
});
