import { describe, expect, it } from "vitest";

import {
  composeIssueBody,
  drawModelProse,
  drawReferences,
  drawToolOutputInline,
} from "./issue-body";

describe("composeIssueBody", () => {
  // ----- 正常系 -----
  it("閉じたフェンスを持つ authored を通す", () => {
    const body = composeIssueBody({
      evidence: { kind: "authored", text: "### 見出し\n\n```text\n道具の出力\n```" },
      note: "n",
    });

    expect(body).toBe("### 見出し\n\n```text\n道具の出力\n```\n\nn\n");
  });

  it("見出し・証拠・実行の URL・案内をこの順に空行で区切って並べる", () => {
    expect(
      composeIssueBody({
        heading: "落ちた内容:",
        evidence: { kind: "tool-output", text: "1 failed" },
        runUrl: "https://example.test/runs/1",
        note: "trace を開いてください。",
      }),
    ).toBe(
      "落ちた内容:\n\n    1 failed\n\n実行: https://example.test/runs/1\n\ntrace を開いてください。\n",
    );
  });

  it("道具の出力は空行も含めて字下げする", () => {
    expect(
      composeIssueBody({
        heading: "違反の詳細:",
        evidence: { kind: "tool-output", text: "color-contrast\n\nregion" },
        note: "rule を切らないでください。",
      }),
    ).toContain("    color-contrast\n    \n    region");
  });

  it("このリポジトリが組んだ証拠は字下げせず、markdown として描かせる", () => {
    expect(
      composeIssueBody({
        evidence: { kind: "authored", text: "| 画面 | LCP |\n| --- | --- |" },
        note: "予算を緩めないでください。",
      }),
    ).toBe("| 画面 | LCP |\n| --- | --- |\n\n予算を緩めないでください。\n");
  });

  it("見出しを持たない面では、証拠から始める", () => {
    expect(
      composeIssueBody({
        evidence: { kind: "authored", text: "表" },
        runUrl: "https://example.test/runs/2",
        note: "案内",
      }),
    ).toBe("表\n\n実行: https://example.test/runs/2\n\n案内\n");
  });

  it("実行を指さない面では、URL の行を置かない", () => {
    expect(
      composeIssueBody({
        evidence: { kind: "authored", text: "置き場の大きさ" },
        note: "make baseline-prune を実行してください。",
      }),
    ).toBe("置き場の大きさ\n\nmake baseline-prune を実行してください。\n");
  });

  it("モデルの散文は字下げせず、取り消せない記法だけを外して描く", () => {
    expect(
      composeIssueBody({
        evidence: { kind: "model-prose", text: "## 摩擦\n\n@octocat が指摘した" },
        note: "案内",
      }),
    ).toBe("## 摩擦\n\n`@octocat` が指摘した\n\n案内\n");
  });

  // ----- 異常系 -----
  it("開いたフェンスより短いフェンスでは閉じたことにしない", () => {
    expect(() =>
      composeIssueBody({
        evidence: { kind: "authored", text: "````text\n``` 中身 ```\n" },
        note: "n",
      }),
    ).toThrow(/閉じていないコードフェンス/);
  });

  it("記号の違うフェンスでは閉じたことにしない", () => {
    expect(() =>
      composeIssueBody({ evidence: { kind: "authored", text: "```text\n中身\n~~~" }, note: "n" }),
    ).toThrow(/閉じていないコードフェンス/);
  });

  it("閉じていないフェンスを持つ authored を弾く", () => {
    expect(() =>
      composeIssueBody({
        evidence: { kind: "authored", text: "### 見出し\n\n```text\n道具の出力" },
        note: "n",
      }),
    ).toThrow(/閉じていないコードフェンス/);
  });
});

describe("drawModelProse", () => {
  // ----- 正常系 -----
  it.each([
    ["見出し", "## 摩擦\n\n### - a"],
    ["箇条書き", "- a\n  - b\n* c\n+ d"],
    ["番号の付いた箇条書き", "1. a\n2) b"],
    ["チェック欄", "- [ ] a\n- [x] b"],
    ["引用", "> a\n> - b\n>> c"],
    ["強調", "**a** と *b* と __c__ と _d_"],
    ["1 行の中のコード", "`a | b` と ``c ` d``"],
    ["コードフェンス", "```ts\n@octocat | `\n```\n\n~~~\n[a](b)\n~~~"],
    ["同じリポジトリの番号", "#12 と（#34）"],
    ["強調した同じリポジトリの番号", "_#12_ と __#34__"],
    [
      "行の頭に文字として書いた記号",
      String.raw`\# a` +
        "\n" +
        String.raw`\## b` +
        "\n" +
        String.raw`> \> c` +
        "\n" +
        String.raw`\+ d` +
        "\n" +
        String.raw`1\. e` +
        "\n" +
        String.raw`2\) f` +
        "\n" +
        String.raw`\- g`,
    ],
    ["情報の文字列に縦棒のあるコードフェンス", "```a | b\n@octocat\n```"],
    ["打ち消した強調", String.raw`\*a\* と \_b\_ と \\`],
    ["文の中の記号", "a > b、100%、src/a-b.ts、a_b_c、a: b、a@example.test"],
  ])("%s は、書かれたまま残す", (_, text) => {
    expect(drawModelProse(text)).toBe(text);
  });

  it.each([
    ["https://example.test/a?b=1&c=2"],
    ["https://example.test/w/F_(b)"],
    ["https://example.test/w/F_((b))"],
    ["https://example.test/(a&b)"],
    ["https://example.test/?a[0]=1&b={x}"],
    ["https://example.test/a|b^c"],
    ["https://example.test/a//github.com/o/r/issues/1"],
    ["HTTP://example.test/"],
    ["https://github.com/o/r/commit/abc1234"],
  ])("そのまま書いた URL %s を、範囲を決めてリンクにする", (url) => {
    expect(drawModelProse(`${url}。`)).toBe(`<${url}>。`);
    expect(drawModelProse(`(${url}).`)).toBe(`(<${url}>).`);
    expect(drawModelProse(`**${url}**`)).toBe(`**<${url}>**`);
    expect(drawModelProse(`_${url}_ と __${url}__`)).toBe(`_<${url}>_ と __<${url}>__`);
    expect(drawModelProse(`<${url}>`)).toBe(`<${url}>`);
  });

  it("www. で始まる URL を、https のリンクにする", () => {
    expect(drawModelProse("WWW.example.test/a を見る")).toBe("<https://WWW.example.test/a> を見る");
    expect(drawModelProse("www.example.test")).toBe("<https://www.example.test>");
  });

  it.each([
    "https://github.com/o/r/issues/1",
    "http://github.com/o/r/pull/1",
    "https://www.github.com/o/r/pull/1",
    "www.github.com/o/r/issues/1",
    "//github.com/o/r/issues/1",
    "HTTPS://GitHub.com/o/r/discussions/1",
  ])("ほかのスレッドへのリンク %s を、redirect.github.com へ寄せる", (url) => {
    const redirected = `https://redirect.github.com/${url.slice(url.indexOf("o/r"))}`;

    expect(drawModelProse(`(${url})`)).toBe(`(<${redirected}>)`);
    expect(drawModelProse(`${url}#note を見る`)).toBe(`<${redirected}#note> を見る`);
  });

  it.each([
    "@octocat",
    "@types/node",
    "vercel/next.js#1",
    "octocat#26",
    "PR#12",
    "../o/r#1",
    "o/r-#1",
  ])("%s を、前後に何があっても読めるままコードスパンへ入れる", (reference) => {
    expect(drawModelProse(`前は${reference} と (${reference})`)).toBe(
      `前は\`${reference}\` と (\`${reference}\`)`,
    );
    expect(drawModelProse(`**${reference}**<b>${reference}`)).toBe(
      `**\`${reference}\`**\\<b>\`${reference}\``,
    );
  });

  it("記号を打ち消して書いた参照も、コードスパンへ入れる", () => {
    expect(drawModelProse(String.raw`\@octocat と o\/r\#1 と a\_b\#2`)).toBe(
      "`@octocat` と `o/r#1` と `a\\_b#2`",
    );
  });

  it("閉じていないコードフェンスを閉じる", () => {
    expect(drawModelProse("````ts\n```\n@octocat")).toBe("````ts\n```\n@octocat\n````");
  });

  it("改行の綴りによらず、行ごとに描く", () => {
    expect(drawModelProse("- a\r\n- @octocat\r## b")).toBe("- a\n- `@octocat`\n## b");
  });

  // ----- 異常系 -----
  it("表を、文字として見せる", () => {
    expect(drawModelProse("a | b\n-|-\n:-\n---\n`c | @octocat` | d")).toBe(
      "a \\| b\n\\-\\|-\n\\:-\n\\---\n`c | @octocat` \\| d",
    );
    expect(drawModelProse("https://example.test/|@octocat")).toBe(
      "`https://example.test/|@octocat`",
    );
  });

  it.each(["  ", "> ", ">> ", "- ", "1. ", "1) ", "> 10. "])(
    "行の頭の「%s」に続けても、表の区切りと下線の見出しにさせない",
    (prefix) => {
      expect(drawModelProse(`${prefix}---`)).toBe(`${prefix}\\---`);
      expect(drawModelProse(`${prefix}:-`)).toBe(`${prefix}\\:-`);
      expect(drawModelProse(`${prefix}===`)).toBe(`${prefix}\\===`);
    },
  );

  it("リンクと画像を、文字として見せる", () => {
    expect(drawModelProse("[a](https://example.test/b) と ![c](https://example.test/d.png)")).toBe(
      "\\[a\\](<https://example.test/b>) と !\\[c\\](<https://example.test/d.png>)",
    );
    expect(drawModelProse('[a](/b "`") @octocat `c`')).toBe('\\[a\\](/b "`") @octocat `c\\`');
  });

  it("HTML、文字参照、数式、取り消し線を、文字として見せる", () => {
    expect(drawModelProse("<div>&#64;octocat $a$ ~~b~~ \\<b>")).toBe(
      "\\<div>\\&#64;octocat \\$a\\$ \\~\\~b\\~\\~ \\<b>",
    );
  });

  it("文字参照の手前で URL を終える", () => {
    expect(drawModelProse("https://example.test/a&#32;@octocat")).toBe(
      "<https://example.test/a>\\&#32;`@octocat`",
    );
  });

  it("URL にならない書き出しを、リンクにさせない", () => {
    expect(drawModelProse("ftp://github.com/o/r/issues/1 ahttps://example.test")).toBe(
      "ftp\\://github.com/o/r/issues/1 ahttps\\://example.test",
    );
    expect(drawModelProse("ftp://example.test/`a` http:// www.")).toBe(
      "ftp\\://example.test/`a` http\\:// www\\.",
    );
  });

  it("行の中で閉じないバッククォートを、囲みとして数えない", () => {
    expect(drawModelProse("a ` b @octocat\n`c` @octocat")).toBe(
      "a \\` b `@octocat`\n`c` `@octocat`",
    );
    expect(drawModelProse("```a`` @octocat")).toBe("\\`\\`\\`a\\`\\` `@octocat`");
    expect(drawModelProse("`a`` @octocat ` @octocat")).toBe("`a`` @octocat ` `@octocat`");
    expect(drawModelProse("\\`a @octocat`")).toBe("\\`a `@octocat`\\`");
    expect(drawModelProse("\\\\`a @octocat`")).toBe("\\\\`a @octocat`");
  });

  it("対の無いバッククォートが続く長い行を、時間内に描く", () => {
    expect(drawModelProse("\\``".repeat(100_000))).toBe("\\`\\`".repeat(100_000));
  });

  it("文字として書いた番号で始まり、数字が続く長い行を、時間内に描く", () => {
    const digits = "9".repeat(300_000);
    expect(drawModelProse(`1\\.@a ${digits}`)).toBe(`\`1.@a\` ${digits}`);
  });

  it("行区切り文字で終わる長いコードフェンスの始まりを、時間内に描く", () => {
    const fence = "~".repeat(150_000);

    expect(drawModelProse(`${fence}\u2028`)).toBe(`${fence}\u2028\n${fence}`);
  });

  it.each(["\u2028", "\u2029"])("行区切り文字 %j を、行の終わりとして数えない", (separator) => {
    expect(drawModelProse(`\`a${separator}@octocat\` @octocat`)).toBe(
      `\`a${separator}@octocat\` \`@octocat\``,
    );
    expect(drawModelProse(`~~~ a${separator}\n@octocat\n~~~\n@octocat`)).toBe(
      `~~~ a${separator}\n@octocat\n~~~\n\`@octocat\``,
    );
    expect(drawModelProse(`a${separator}@octocat`)).toBe(`a${separator}\`@octocat\``);
  });

  it("コードフェンスと認めない行の後を、散文として描く", () => {
    expect(drawModelProse("``` `a\n@octocat")).toBe("\\`\\`\\` \\`a\n`@octocat`");
    expect(drawModelProse("- ~~~\n@octocat")).toBe("- \\~\\~\\~\n`@octocat`");
  });

  it.each(["   ```", "``` \t", "`````"])("「%s」でも、コードフェンスを終える", (closing) => {
    expect(drawModelProse(`\`\`\`\na\n${closing}\n@octocat`)).toBe(
      `\`\`\`\na\n${closing}\n\`@octocat\``,
    );
  });

  it("閉じになっていない行では、コードフェンスを終えない", () => {
    expect(drawModelProse("```\n``` a\n@octocat\n```\n@octocat")).toBe(
      "```\n``` a\n@octocat\n```\n`@octocat`",
    );
  });

  it("隣り合うコードスパンを、1 つにつなげない", () => {
    expect(drawModelProse("`a`@octocat`b`")).toBe("`a` `@octocat` `b`");
  });
});

describe("drawReferences", () => {
  it("参照を含む語だけを囲み、残りを渡された描き方で描く", () => {
    expect(
      drawReferences("a @octocat b https://github.com/o/r/issues/1", (part) => part.toUpperCase()),
    ).toBe("A `@octocat` B HTTPS://REDIRECT.GITHUB.COM/O/R/ISSUES/1");
  });
});

describe("drawToolOutputInline", () => {
  // ----- 正常系 -----
  it("1 行のコードスパンにする", () => {
    expect(drawToolOutputInline("a > b")).toBe("`a > b`");
  });

  it("改行を潰して行から溢れさせない", () => {
    expect(drawToolOutputInline("先頭\n\n## 偽の見出し")).toBe("`先頭 ## 偽の見出し`");
  });

  it("中身より長いバッククォートで囲む", () => {
    expect(drawToolOutputInline("``` 閉じる ```")).toBe("```` ``` 閉じる ``` ````");
  });

  it("mention と偽のリンクをコードスパンの中へ閉じる", () => {
    expect(drawToolOutputInline("@someone [偽](https://github.com/o/r/issues/1)")).toBe(
      "`@someone [偽](https://github.com/o/r/issues/1)`",
    );
  });

  // ----- 異常系 -----
  it("空の値でも空のスパンにしない", () => {
    expect(drawToolOutputInline("   ")).toBe("`(空)`");
  });
});
