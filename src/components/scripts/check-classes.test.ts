import { describe, expect, it } from "vitest";

import {
  classNamesIn,
  collectClassCandidates,
  findMissingClasses,
  isKnownWithoutCss,
  utilityOf,
} from "./check-classes";

describe("classNamesIn", () => {
  // ----- 正常系 -----
  it.each([
    [".flex { }", ["flex"]],
    [".focus-visible\\:outline-2:focus-visible { }", ["focus-visible:outline-2"]],
    [".size-3\\.5 { }", ["size-3.5"]],
    [".bg-destructive\\/10 { }", ["bg-destructive/10"]],
    [".w-\\[calc\\(100\\%-1rem\\)\\] { }", ["w-[calc(100%-1rem)]"]],
    [".\\32 xl\\:flex { }", ["2xl:flex"]],
    [
      ".\\[\\&_svg\\:not\\(\\[class\\*\\=\\'size-\\'\\]\\)\\]\\:size-4 svg { }",
      ["[&_svg:not([class*='size-'])]:size-4"],
    ],
  ])("%s の class を、書いたままの名前で返す", (css, names) => {
    expect([...classNamesIn(css)]).toEqual(names);
  });

  it("並び・子孫・疑似クラスの引数・@ 規則の中・入れ子の規則から集める", () => {
    const css = `
      .a, .b > .c:is(.d) { }
      @media (width >= 40rem) { .e { &:hover { .f { } } } }
    `;

    expect([...classNamesIn(css)]).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("selector の中のコメントにある綴りと引用符は、読み飛ばす", () => {
    const css = `.a/* .comment */.b { } .c/*"*/.d/*"*/.e { }`;

    expect([...classNamesIn(css)]).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("対象から外す目印の class も、:not() の中から集める", () => {
    const css = ".typeset :where(p):not(.not-typeset, .not-typeset *) { }";

    expect([...classNamesIn(css)]).toEqual(["typeset", "not-typeset"]);
  });

  it("selector の外と、引用符の中と、keyframes の割合にある綴りは集めない", () => {
    const css = `
      /* .comment { } */
      .a[data-file=".quoted"].b, .c[data-file='.single'] { background: url(image.value); }
      #id\\.escaped { }
      @keyframes move { 50.5% { opacity: 0 } }
    `;

    expect([...classNamesIn(css)]).toEqual(["a", "b", "c"]);
  });
});

describe("utilityOf", () => {
  it("修飾子が無ければそのまま返す", () => {
    expect(utilityOf("animate-in")).toBe("animate-in");
  });

  it("最後の修飾子より後ろを返す", () => {
    expect(utilityOf("data-[state=open]:animate-in")).toBe("animate-in");
  });

  it("角括弧の内側の `:` を区切りとして数えない", () => {
    expect(utilityOf("[&_svg:not([class*='size-'])]:size-4")).toBe("size-4");
  });
});

describe("isKnownWithoutCss", () => {
  it("目印としてだけ使う class を除く", () => {
    expect(isKnownWithoutCss("group")).toBe(true);
    expect(isKnownWithoutCss("group/attachment")).toBe(true);
  });

  it("修飾子が付いていても utility で判定する", () => {
    expect(isKnownWithoutCss("data-[state=closed]:animate-out")).toBe(true);
    expect(isKnownWithoutCss("data-[side=top]:slide-in-from-bottom-2")).toBe(true);
  });

  it("CSS を持つはずの class は除かない", () => {
    expect(isKnownWithoutCss("bg-muted")).toBe(false);
    expect(isKnownWithoutCss("data-[state=open]:bg-accent")).toBe(false);
  });
});

describe("collectClassCandidates", () => {
  it("className 属性の値を拾う", () => {
    expect([...collectClassCandidates('<div className="flex gap-2" />')]).toEqual([
      "flex",
      "gap-2",
    ]);
  });

  it("数字で始まる breakpoint の class も拾う", () => {
    expect([...collectClassCandidates('<div className="sm:flex 2xl:hidden" />')]).toEqual([
      "sm:flex",
      "2xl:hidden",
    ]);
  });

  it("コード中の数値リテラルは class として拾わない", () => {
    expect([...collectClassCandidates('<div className="w-4" data-count={123} />')]).toEqual([
      "w-4",
    ]);
  });

  it("cn() と cva() の引数を拾う", () => {
    const source = 'cn("flex", condition && "gap-2");\nconst v = cva("rounded-md");';

    expect([...collectClassCandidates(source)]).toEqual(["flex", "gap-2", "rounded-md"]);
  });

  it("className 属性の外にある文字列は拾わない", () => {
    const source = '<div data-slot="button-group" role="group" aria-label="操作" />';

    expect([...collectClassCandidates(source)]).toEqual([]);
  });

  it("class を出し分ける条件式の比較対象を拾わない", () => {
    const source = 'cn(orientation === "horizontal" ? "h-px w-full" : "w-px")';

    expect([...collectClassCandidates(source)]).toEqual(["h-px", "w-full", "w-px"]);
  });

  it("cva の defaultVariants が指す variant の名前を拾わない", () => {
    const source = 'cva("rounded-md", { defaultVariants: { variant: "default" } })';

    expect([...collectClassCandidates(source)]).toEqual(["rounded-md"]);
  });

  it("index の key を拾わない", () => {
    const source = 'className={ALIGNMENT_CLASS[column.align ?? "start"]}';

    expect([...collectClassCandidates(source)]).toEqual([]);
  });

  it("class の任意値に含まれる角括弧を index の key と取り違えない", () => {
    const source = "cn(\"[&_svg:not([class*='size-'])]:size-4\")";

    expect([...collectClassCandidates(source)]).toEqual(["[&_svg:not([class*='size-'])]:size-4"]);
  });

  it("入れ子の呼び出しでも引数の終わりを見失わない", () => {
    const source = 'cn("flex", cn("gap-2"), "p-4")';

    expect([...collectClassCandidates(source)]).toEqual(["flex", "gap-2", "p-4"]);
  });

  it("閉じ括弧が無い場合も残りを読み切る", () => {
    expect([...collectClassCandidates('cn("flex"')]).toEqual(["flex"]);
  });

  it("逃がした引用符を含む literal を 1 つとして読む", () => {
    const source = 'cn("before-\\") p-4", "flex")';

    expect([...collectClassCandidates(source)]).toEqual(["p-4", "flex"]);
  });

  it("class になりえない語を落とす", () => {
    expect([...collectClassCandidates('cn("Flex 2xl 日本語")')]).toEqual([]);
  });

  it("単引用符で書かれた class も拾う", () => {
    expect([...collectClassCandidates("cn('flex gap-2')")]).toEqual(["flex", "gap-2"]);
  });
});

describe("findMissingClasses", () => {
  const sources = new Map([["a.tsx", new Set(["flex", "bg-nope"])]]);

  it("生成された CSS に現れない class を、書かれている場所とともに返す", () => {
    expect(findMissingClasses(".flex { display: flex }", sources)).toEqual([
      { className: "bg-nope", files: ["a.tsx"] },
    ]);
  });

  it("同じ class が複数ファイルにあれば 1 件へまとめる", () => {
    const missing = findMissingClasses(
      "",
      new Map([
        ["a.tsx", new Set(["bg-nope"])],
        ["b.tsx", new Set(["bg-nope"])],
      ]),
    );

    expect(missing).toEqual([{ className: "bg-nope", files: ["a.tsx", "b.tsx"] }]);
  });

  it("意図して CSS を持たない class は問題にしない", () => {
    expect(findMissingClasses("", new Map([["a.tsx", new Set(["group"])]]))).toEqual([]);
  });

  it("修飾子付きの class を素の文字列で照合しない", () => {
    const css = ".focus-visible\\:outline-2:focus-visible { outline-width: 2px }";

    expect(
      findMissingClasses(css, new Map([["a.tsx", new Set(["focus-visible:outline-2"])]])),
    ).toEqual([]);
  });

  it("定義済みの class と全体が一致しない名前だけを、未定義として返す", () => {
    const css = `
      .text-sm { } .bg-background { } .rounded-md { }
      .focus-visible\\:outline-active:focus-visible { }
      .hover\\:bg-accent { &:hover { } }
      .size-3\\.5 { } .bg-destructive\\/10 { } .w-\\[2rem\\] { }
      /* .comment { } */ [data-file=".quoted"] { }
    `;
    const defined = ["bg-destructive/10", "size-3.5", "text-sm", "w-[2rem]"];
    const missing = [
      "bg-backgroun",
      "bg-destructive",
      "comment",
      "focus-visible:outline-activ",
      "hover:bg-accen",
      "quoted",
      "rounded-m",
      "size-3",
      "text",
      "text-s",
      "text-sm-extra",
    ];

    expect(
      findMissingClasses(css, new Map([["a.tsx", new Set([...defined, ...missing])]])),
    ).toEqual(missing.map((className) => ({ className, files: ["a.tsx"] })));
  });

  it("複数見つかった場合は名前順に並べる", () => {
    const missing = findMissingClasses("", new Map([["a.tsx", new Set(["z-nope", "a-nope"])]]));

    expect(missing.map((entry) => entry.className)).toEqual(["a-nope", "z-nope"]);
  });
});
