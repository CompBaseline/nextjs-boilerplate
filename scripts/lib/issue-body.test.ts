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
  it("散文と markdown の記法はそのまま残す", () => {
    expect(
      drawModelProse("## 摩擦\n\n- ゲートを 2 回回した（#12）\n\n`code` も **強調** も残る"),
    ).toBe("## 摩擦\n\n- ゲートを 2 回回した（#12）\n\n`code` も **強調** も残る");
  });

  it("mention をコードスパンへ入れて、名前は読めるまま通知だけ殺す", () => {
    expect(drawModelProse("@octocat と @some-user へ")).toBe("`@octocat` と `@some-user` へ");
  });

  it("PR への生のリンクも redirect.github.com へ寄せる", () => {
    expect(drawModelProse("https://github.com/vercel/next.js/pull/1 を見る")).toBe(
      "https://redirect.github.com/vercel/next.js/pull/1 を見る",
    );
  });

  it("他スレッドへの生のリンクを redirect.github.com へ寄せる", () => {
    expect(drawModelProse("https://github.com/vercel/next.js/issues/1 を見る")).toBe(
      "https://redirect.github.com/vercel/next.js/issues/1 を見る",
    );
  });

  it.each([
    "http://github.com/o/r/issues/1",
    "https://www.github.com/o/r/pull/1",
    "www.github.com/o/r/issues/1",
    "HTTPS://GitHub.com/o/r/discussions/1",
  ])("書き方の違うリンク %s も、redirect.github.com へ寄せる", (url) => {
    const thread = url.slice(url.indexOf("o/r"));

    expect(drawModelProse(`${url}#note を見る`)).toBe(
      `https://redirect.github.com/${thread}#note を見る`,
    );
  });

  it.each(["@octocat", "@types/node", "vercel/next.js#1", "octocat#26", "PR#12", "../o/r#1"])(
    "%s を、前後に何があっても読めるままコードスパンへ入れる",
    (reference) => {
      expect(drawModelProse(`前は${reference} と (${reference})`)).toBe(
        `前は\`${reference}\` と (\`${reference}\`)`,
      );
      expect(drawModelProse(`**${reference}**<b>${reference}`)).toBe(
        `**\`${reference}\`**\\<b>\`${reference}\``,
      );
    },
  );

  it("閉じたコードスパンとコードフェンスの中は、書かれたまま残す", () => {
    const text = "`a @octocat` と ``b ` o/r#1``\n\n```ts\n@octocat `\n```\n\n~~~\no/r#1\n~~~";

    expect(drawModelProse(text)).toBe(text);
  });

  it("閉じていないコードフェンスを閉じる", () => {
    expect(drawModelProse("````ts\n```\n@octocat")).toBe("````ts\n```\n@octocat\n````");
  });

  // ----- 異常系 -----
  it("参照でないものを囲まない", () => {
    const text = "a@example.test / #12 / o/r / @ / https://example.test/a?b=1&c=2";

    expect(drawModelProse(text)).toBe(text);
  });

  it("行の中で閉じないバッククォートを、囲みとして数えない", () => {
    expect(drawModelProse("a ` b @octocat\n`c` @octocat")).toBe(
      "a \\` b `@octocat`\n`c` `@octocat`",
    );
    expect(drawModelProse("- ~~~\n  ``` x")).toBe("- \\~\\~\\~\n  \\`\\`\\` x");
  });

  it("隣り合う囲みと URL を、1 つにつなげない", () => {
    expect(drawModelProse("`a`@octocat`b`")).toBe("`a` `@octocat` `b`");
    expect(drawModelProse("https://example.test/`a @octocat`")).toBe(
      "https://example.test/ `a @octocat`",
    );
  });

  it("HTML と文字参照を、文字として描かせる", () => {
    expect(drawModelProse("<div>&#64;octocat \\<b>")).toBe("\\<div>\\&#64;octocat \\<b>");
  });

  it("スレッドを指さない GitHub の URL は寄せない", () => {
    expect(drawModelProse("https://github.com/o/r/commit/abc1234")).toBe(
      "https://github.com/o/r/commit/abc1234",
    );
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
