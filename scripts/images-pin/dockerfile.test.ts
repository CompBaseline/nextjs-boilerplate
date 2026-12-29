import { describe, expect, it } from "vitest";

import {
  dockerfileFromPattern,
  dockerfileProblems,
  dockerfileSyntaxPattern,
  type LineProblem,
} from "./dockerfile";

/** 波括弧で囲んだ変数の展開を組む。 */
const expand = (name: string): string => `\${${name}}`;

/** 段を 2 つ宣言し、2 つ目を作っている所に命令を置く。命令は 3 行目から始まる。 */
const inStage = (instruction: string): string =>
  `FROM alpine:3.24 AS base\nFROM node:24 AS last\n${instruction}\n`;

describe("dockerfileFromPattern", () => {
  // ----- 正常系 -----
  it("FROM 行を接頭辞・参照・接尾辞へ割る", () => {
    const matches = [..."FROM alpine:3.24 AS base\n".matchAll(dockerfileFromPattern())];

    expect(matches[0]?.slice(1, 4)).toEqual(["FROM ", "alpine:3.24", " AS base"]);
  });

  it("platform 指定を接頭辞に含めて参照だけを取り出す", () => {
    const matches = [
      ..."FROM --platform=linux/amd64 alpine:3.24\n".matchAll(dockerfileFromPattern()),
    ];

    expect(matches[0]?.slice(1, 3)).toEqual(["FROM --platform=linux/amd64 ", "alpine:3.24"]);
  });

  it.each([
    ["タブの区切り", "FROM\t", "alpine:3.24", "\tAS\tbase"],
    ["行末の空白", "FROM ", "alpine:3.24", " \t"],
    ["変数の platform", `FROM --platform=${expand("A_1")}\t `, "alpine:3.24", ""],
    ["小文字の命令と 2 つの空白", "from  ", "alpine:3.24", ""],
    ["ポートと記号を含む参照", "FROM ", "localhost:5000/a_b/c-d:1.0", ""],
    ["記号を含む段の名前", "FROM ", "alpine:3.24", " AS a.b_c-1"],
  ])("%sも、書かれたとおりに割る", (_, prefix, reference, suffix) => {
    const matches = [...`${prefix}${reference}${suffix}`.matchAll(dockerfileFromPattern())];

    expect(matches.map((match) => match.slice(1))).toEqual([[prefix, reference, suffix]]);
  });

  it("CRLF の行末を参照に含めず、後ろの行も読む", () => {
    const matches = [..."FROM alpine:3.24\r\nFROM node:24\r\n".matchAll(dockerfileFromPattern())];

    expect(matches.map((match) => match[2])).toEqual(["alpine:3.24", "node:24"]);
  });

  it("進めた lastIndex を次の呼び出しへ持ち越さない", () => {
    const source = "FROM alpine:3.24 AS base\nFROM node:24-alpine\n";
    dockerfileFromPattern().exec(source);

    expect([...source.matchAll(dockerfileFromPattern())]).toHaveLength(2);
  });

  // ----- 異常系 -----
  it.each([
    "xFROM alpine:3.24",
    "FROM ",
    "FROM --platform= alpine:3.24",
    "FROM --platform=linux/amd64",
    "FROM --other=a alpine:3.24",
    "FROM alpine:3.24 AS",
    "FROM alpine:3.24 AS 0",
    "FROM alpine:3.24 b",
  ])("決めた形でない %j を読まない", (line) => {
    expect([...line.matchAll(dockerfileFromPattern())]).toEqual([]);
  });

  it.each(["\u2028", "\u2029", "\r"])("改行でない %j を、行の境に数えない", (separator) => {
    const source = `# a${separator}FROM alpine:3.24\nFROM node:24${separator}b\n`;

    expect([...source.matchAll(dockerfileFromPattern())]).toEqual([]);
  });
});

describe("dockerfileSyntaxPattern", () => {
  // ----- 正常系 -----
  it.each(["\n", "\r\n", ""])("行末が %j の 1 行目を、接頭辞・参照・空の接尾辞へ割る", (end) => {
    const matches = [
      ..."# syntax=docker/dockerfile:1".concat(end).matchAll(dockerfileSyntaxPattern()),
    ];

    expect(matches.map((match) => match.slice(1))).toEqual([
      ["# syntax=", "docker/dockerfile:1", ""],
    ]);
  });

  // ----- 異常系 -----
  it.each(["\n# syntax=a:1", "#syntax=a:1", "# syntax=a:1 ", "# syntax= a:1", "# Syntax=a:1"])(
    "決めた形でない %j を読まない",
    (source) => {
      expect([...source.matchAll(dockerfileSyntaxPattern())]).toEqual([]);
    },
  );
});

describe("dockerfileProblems", () => {
  // ----- 正常系 -----
  it.each([
    ["tag のある参照", "FROM alpine:3.24"],
    ["registry とポートのある参照", "FROM localhost:5000/team/app:1.0"],
    ["digest の付いた参照", `FROM alpine:3.24@sha256:${"0".repeat(64)}`],
    ["platform の指定", "FROM --platform=$BUILDPLATFORM alpine:3.24 AS base"],
    ["scratch", "FROM scratch"],
    ["前に宣言した段", "FROM alpine:3.24 AS base\nFROM base AS final"],
    ["大文字小文字の違う段", "FROM alpine:3.24 AS Base\nFROM BASE"],
    ["小文字の命令", "from alpine:3.24 as base"],
    ["CRLF の改行", "FROM alpine:3.24\r\nRUN a \\\r\n  b\r"],
  ])("FROM の%sを通す", (_, source) => {
    expect(dockerfileProblems(`${source}\n`)).toEqual([]);
  });

  it.each([
    "COPY /a /b",
    "copy --link --chown=1000:1000 a b",
    'COPY ["a b", "c"]',
    "COPY --from=base /a /b",
    "COPY --from=BASE /a /b",
    "ADD --checksum=sha256:0 https://example.com/a /a",
    "RUN --mount=type=bind,from=base,target=/a ls",
    "RUN --mount=from=base,from=base,target=/a ls",
    "RUN --mount=type=cache,target=/root/.cache --network=none ls --from=x",
    "RUN a && \\\n  # 説明\n\n  b \\\n  --from=x",
    `RUN echo ${expand("A:-b")} $C`,
    `RUN sort < /a > ${expand("OUT")}`,
    "RUN sort < $A",
    'RUN test -n "$A"',
    "COPY run.sh /run.sh",
    "RUN <<EOF\nset -e\nadduser a\nEOF",
    "RUN cat <<-EOF > /a\n\tb\n\tEOF",
    "RUN <<END\nEOF\nEND",
    "RUN <<EOF\ncopy-helper\nrun_helper\na <$A\nEOF",
    "RUN a < b \\\n  # <$A\n  copy-helper",
    "COPY <<'EOF' /a\n$A `b` \"c\"\nEOF",
    "ENV \\\n  A=1 \\\n  B=2",
    'LABEL a="b c"',
    'CMD ["node", "a.js"]',
    "HEALTHCHECK --interval=5s CMD true",
    "\tWORKDIR /a",
    "# 日本語の説明",
    "# FROM alpine",
    "",
  ])("%j を通す", (instruction) => {
    expect(dockerfileProblems(inStage(instruction))).toEqual([]);
  });

  it("名前の無い段も、いま作っている段として数える", () => {
    expect(
      dockerfileProblems("FROM alpine:3.24 AS base\nFROM scratch\nCOPY --from=base a b\n"),
    ).toEqual([]);
  });

  // ----- 異常系 -----
  it.each([
    ["tag の無い参照", "FROM alpine"],
    ["引用符", 'FROM "alpine:3.24"'],
    ["変数", `FROM alpine:${expand("TAG")}`],
    ["digest だけの参照", `FROM alpine@sha256:${"0".repeat(64)}`],
    ["余分な語", "FROM alpine:3.24 AS base extra"],
    ["空白を含む platform", 'FROM --platform="a b" alpine:3.24'],
    ["字下げ", "  FROM alpine:3.24"],
    ["次の行へ続く形", "FROM alpine:3.24 \\"],
    ["数字で始まる段の名前", "FROM alpine:3.24 AS 0"],
    ["自分自身の名前", "FROM alpine AS alpine"],
    ["大文字の scratch", "FROM SCRATCH"],
    ["参照の無い形", "FROM"],
  ])("FROM の%sを落とす", (_, source) => {
    expect(dockerfileProblems(source)).toEqual([{ line: 1, problem: "from" }]);
  });

  it("通さない FROM の名前を、段に数えない", () => {
    expect(dockerfileProblems("FROM alpine AS base\nFROM base\n")).toEqual([
      { line: 1, problem: "from" },
      { line: 2, problem: "from" },
    ]);
  });

  it("通さない FROM の後でも、その前に宣言した段を指せる", () => {
    expect(dockerfileProblems("FROM alpine:3.24 AS base\nFROM\nCOPY --from=base a b\n")).toEqual([
      { line: 2, problem: "from" },
    ]);
  });

  it("行末に余分な CR のある FROM の名前を、段に数えない", () => {
    expect(dockerfileProblems("FROM alpine:3.24 AS base\r\r\nFROM base\n")).toEqual([
      { line: 1, problem: "text" },
      { line: 2, problem: "from" },
    ]);
  });

  it("heredoc の本文と続きの行にある FROM の名前を、段に数えない", () => {
    expect(dockerfileProblems(inStage("RUN <<EOF\nFROM scratch AS body\nEOF\nFROM body"))).toEqual([
      { line: 4, problem: "nested" },
      { line: 6, problem: "from" },
    ]);
    expect(dockerfileProblems(inStage("RUN a \\\n  FROM scratch AS body\nFROM body"))).toEqual([
      { line: 4, problem: "nested" },
      { line: 5, problem: "from" },
    ]);
  });

  it("違う種類の問題も、行の順に返す", () => {
    expect(dockerfileProblems(inStage("RUN 説明\nCOPPY a b"))).toEqual([
      { line: 3, problem: "text" },
      { line: 4, problem: "name" },
    ]);
  });

  it("heredoc の後ろの命令を読む", () => {
    expect(dockerfileProblems(inStage("RUN <<EOF\na\nEOF\nCOPY --from=x /a /b"))).toEqual([
      { line: 6, problem: "source" },
    ]);
  });

  it("続きの行の後ろの命令を読む", () => {
    expect(dockerfileProblems(inStage("RUN a \\\n  b\nCOPY --from=x /a /b"))).toEqual([
      { line: 5, problem: "source" },
    ]);
  });

  it("後の行で宣言した段を指す FROM を落とす", () => {
    expect(dockerfileProblems("FROM base\nFROM alpine:3.24 AS base\n")).toEqual([
      { line: 1, problem: "from" },
    ]);
  });

  it("前の段と、大文字小文字だけが違う名前を落とす", () => {
    expect(dockerfileProblems("FROM alpine:3.24 AS base\nFROM scratch AS BASE\n")).toEqual([
      { line: 2, problem: "stage" },
    ]);
  });

  it("段の名前に scratch を使えない", () => {
    expect(dockerfileProblems("FROM alpine:3.24 AS scratch\n")).toEqual([
      { line: 1, problem: "stage" },
    ]);
  });

  it.each([
    "COPY --from=nginx:1.29 /a /b",
    "COPY --from=nginx /a /b",
    "COPY --from=last /a /b",
    "COPY --from=scratch /a /b",
    "COPY --from=0 /a /b",
    "COPY --from=$A /a /b",
    "COPY --link --from=nginx /a /b",
    "RUN --mount=type=bind,from=nginx:1.29,target=/a ls",
    "RUN --mount=type=bind,FROM=nginx,target=/a ls",
    "RUN --mount=from=0,target=/a ls",
    "RUN --mount=from=base,target=/a --mount=from=nginx,target=/b ls",
    "RUN --mount=from=nginx,target=/a --mount=from=base,target=/b ls",
    "RUN --mount=from=base,from=nginx,target=/a ls",
    "RUN --mount=from=nginx,from=base,target=/a ls",
    "COPY --from=nginx <<EOF /a\na\nEOF",
  ])("前に宣言した段を指さない %j を落とす", (instruction) => {
    expect(dockerfileProblems(inStage(instruction))).toEqual([{ line: 3, problem: "source" }]);
  });

  it.each([
    ['COPY --chown="a b" --from=x /a /b', "flag"],
    ["COPY --chown=a\\ b --from=x /a /b", "flag"],
    ["COPY --fro\\m=x /a /b", "flag"],
    ['RUN --mo"un"t=type=bind,from=x ls', "flag"],
    ["COPY --from= /a /b", "flag"],
    ["ADD --checksum= /a /b", "flag"],
    ["RUN -- ls", "flag"],
    ["COPY --link \\\n  /a /b", "argument"],
    ["RUN \\\n  ls", "argument"],
    ['RUN "$A"', "argument"],
    ["RUN 'a'", "argument"],
    ["RUN -a", "argument"],
    ["COPY ", "argument"],
    ["ONBUILD COPY --from=base /a /b", "name"],
    ["ONBUILD RUN ls", "name"],
    ["MAINTAINER a", "name"],
    ["COPPY /a /b", "name"],
    ["COPY", "name"],
    ["// a", "name"],
    ["RUN sort <$A", "expansion"],
    [`RUN sort < ${expand("A:-b")}`, "expansion"],
    [`RUN sort < a \\\n  ${expand("A:-b")}`, "expansion"],
    ["RUN <<EOF <$A\na\nEOF", "expansion"],
    [`ENV A=< B=${expand("A:-b")}`, "expansion"],
  ])("%j を、行の形が違うものとして落とす", (instruction, problem) => {
    expect(dockerfileProblems(inStage(instruction))).toEqual([{ line: 3, problem }]);
  });

  it.each([
    'RUN <<"EOF"',
    "RUN <<-'EOF'",
    "RUN <<'A\"B'",
    'RUN <<"END MARK"',
    "RUN <<END-1",
    "RUN cat<<EOF",
    "RUN 3<<EOF",
    "RUN <<A <<B",
    "RUN cat <<<a",
    "RUN echo $((1 << 2))",
    "RUN echo ' <<EOF '",
    'RUN echo "a" <<EOF',
    "RUN echo a\\ b <<EOF",
    "RUN echo $A <<EOF",
    "RUN cat <<EOF \\",
    "ENV A= <<EOF",
  ])("読める形でない << のある %j を落とし、後ろの行を読み飛ばさない", (instruction) => {
    expect(dockerfileProblems(inStage(`${instruction}\nCOPY --from=x /a /b`))).toEqual([
      { line: 3, problem: "heredoc" },
      { line: 4, problem: "source" },
    ]);
  });

  it.each([
    ["字下げに空白を使った", "RUN <<EOF\n EOF"],
    ["`-` が無いのにタブで字下げした", "RUN <<EOF\na\n\tEOF"],
    ["`-` があっても空白で字下げした", "RUN <<-EOF\na\n  EOF"],
    ["名前の違う", "RUN <<END\na\nEOF"],
  ])("%s行を、heredoc の終わりと読まない", (_, instruction) => {
    expect(dockerfileProblems(inStage(instruction))).toEqual([
      { line: 3, problem: "unterminated" },
    ]);
  });

  it.each(["FROM", "copy", "ADD", "run", "ONBUILD"])(
    "heredoc の本文と続きの行にある、%s で始まる行を落とす",
    (name) => {
      const heredoc = ["RUN <<EOF", `\t${name} x`, "EOF"].join("\n");

      expect(dockerfileProblems(inStage(heredoc))).toEqual([{ line: 4, problem: "nested" }]);
      expect(dockerfileProblems(inStage(`RUN a \\\n  ${name} x`))).toEqual([
        { line: 4, problem: "nested" },
      ]);
      expect(dockerfileProblems(inStage(`ENV a=b \\\n  ${name} x`))).toEqual([
        { line: 4, problem: "nested" },
      ]);
    },
  );

  it("続きの行にある << を落とす", () => {
    expect(dockerfileProblems(inStage("RUN a \\\n  <<EOF"))).toEqual([
      { line: 4, problem: "heredoc" },
    ]);
  });

  it.each([
    ["前に空白が無い", "RUN a;\\\n  b"],
    ["前が続きの文字", "RUN a \\\\\n  b"],
    ["後ろに空白がある", "RUN a \\ \n  b"],
    ["ファイルの終わりまで続く", "RUN a \\\n# 説明"],
  ])("行の続きのうち、%sものを落とす", (_, instruction) => {
    expect(dockerfileProblems(inStage(instruction))).toEqual([
      { line: 3, problem: "continuation" },
    ]);
  });

  it.each([
    ["日本語", 'LABEL a="説明"'],
    ["全角の空白", "RUN\u3000ls"],
    ["改ページ", "COPY \f--from=x /a /b"],
    ["行の途中の CR", "COPY --a=b\r--from=x /a /b"],
    ["空白と読まれうるバイトを含む文字", "COPY --exclude=\u00e0--from=x /a /b"],
    ["BOM", "\ufeffRUN ls"],
    ["読めないバイト", "RUN \ufffd"],
  ])("コメントのほかにある%sを落とす", (_, instruction) => {
    expect(dockerfileProblems(inStage(instruction))).toEqual([{ line: 3, problem: "text" }]);
  });

  it("heredoc の本文にある日本語を落とす", () => {
    expect(dockerfileProblems(inStage("RUN <<EOF\necho 説明\nEOF"))).toEqual([
      { line: 4, problem: "text" },
    ]);
  });

  it.each([
    "# syntax=docker/dockerfile:1",
    `# syntax=docker/dockerfile:1@sha256:${"0".repeat(64)}`,
    "# syntax=docker/dockerfile:1\r",
    "# 説明",
    "# !説明",
    "# syntax の説明",
    "# a syntax=b",
  ])("1 行目の固定できる宣言と、宣言でないコメントの %j を通す", (line) => {
    expect(dockerfileProblems(`${line}\nFROM alpine:3.24\n`)).toEqual([]);
  });

  it.each([
    "# syntax=docker/dockerfile",
    "# syntax=scratch",
    "# syntax=localhost:5000/a",
    "# syntax=$A:1",
    "# syntax=",
    '# syntax="a:1"',
    "#syntax=a:1",
    "# SYNTAX = a:1",
    " # syntax=a:1",
    "# syntax=a:1 b",
    "# syntax=a:1\r\r",
  ])("1 行目の、固定できる形でない宣言 %j を落とす", (line) => {
    expect(dockerfileProblems(`${line}\nFROM alpine:3.24\n`)).toEqual([
      { line: 1, problem: "syntax" },
    ]);
  });

  it.each([
    ["空行の後", "\n# syntax=a:1\nFROM alpine:3.24\n", 2],
    ["ほかのコメントの後", "# a\n# syntax=a:1\nFROM alpine:3.24\n", 2],
    ["命令の後", "FROM alpine:3.24\n# syntax=a:1\n", 2],
    ["heredoc の本文", "FROM alpine:3.24\nRUN <<EOF\n# syntax=a:1\nEOF\n", 3],
  ])("%sに書かれた宣言は、固定できる形でも落とす", (_, source, line) => {
    expect(dockerfileProblems(source)).toEqual([{ line, problem: "syntax" }]);
  });

  it.each(["// a", " // a", '{"a":"b"}', " {", "\uFEFF# a", "\uFEFFFROM alpine:3.24", "#!/a"])(
    "1 行目が、宣言のほかの書き方に使える形の %j なら、syntax として落とす",
    (line) => {
      expect(dockerfileProblems(`${line}\nFROM alpine:3.24\n`)[0]).toEqual({
        line: 1,
        problem: "syntax",
      });
    },
  );

  it("1 行目でない #! は、ふつうのコメントとして通す", () => {
    expect(dockerfileProblems("# a\n#!/a\nFROM alpine:3.24\n")).toEqual([]);
  });

  it.each(["# escape=`", "#ESCAPE = \\", "  # escape=`\r"])(
    "escape の宣言に見える %j を、場所を問わず落とす",
    (comment) => {
      expect(dockerfileProblems(`${comment}\nFROM scratch\n${comment}\n`)).toEqual([
        { line: 1, problem: "escape" },
        { line: 3, problem: "escape" },
      ]);
    },
  );

  it.each<[string, string, LineProblem[]]>([
    [
      "名前",
      "CO\\\nPY --from=x /a /b",
      [
        { line: 3, problem: "continuation" },
        { line: 4, problem: "name" },
      ],
    ],
    [
      "名前の後",
      "COPY\\\n --from=x /a /b",
      [
        { line: 3, problem: "continuation" },
        { line: 4, problem: "name" },
      ],
    ],
    ["フラグ", "COPY --fr\\\nom=x /a /b", [{ line: 3, problem: "continuation" }]],
    ["フラグの間", "COPY --link \\\n  --from=x /a /b", [{ line: 3, problem: "argument" }]],
    [
      "heredoc の開始",
      "COPY <\\\n<EOF /a\nFROM scratch AS x\nEOF\nFROM x",
      [
        { line: 3, problem: "continuation" },
        { line: 6, problem: "name" },
      ],
    ],
    [
      "後ろに空白のある heredoc の開始",
      "COPY <\\ \n<EOF /a\nFROM scratch AS x\nEOF\nFROM x",
      [
        { line: 3, problem: "continuation" },
        { line: 6, problem: "name" },
      ],
    ],
  ])("%sを行の続きで分けた命令を落とす", (_, instruction, problems) => {
    expect(dockerfileProblems(inStage(instruction))).toEqual(problems);
  });
});
