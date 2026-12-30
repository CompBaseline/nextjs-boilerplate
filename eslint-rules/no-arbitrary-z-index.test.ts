import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import noArbitraryZIndex from "./no-arbitrary-z-index";

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

describe("noArbitraryZIndex", () => {
  // ----- 正常系 -----
  it("段階値と、段を表さない class を通す", () => {
    ruleTester.run("no-arbitrary-z-index", noArbitraryZIndex, {
      valid: [
        "const a = <div className='z-10'>上</div>;",
        "const a = <div className='z-50 fixed'>上</div>;",
        "const a = <div className='-z-10'>下</div>;",
        "const a = <div className='z-0 md:z-20 hover:z-30 z-40! z-auto'>上</div>;",
        // 段を表さない、任意値を持つ別の utility を巻き込まない。
        "const a = <div className='w-[320px]'>幅</div>;",
        // 段の名前を含むだけの、より長い class 名を巻き込まない（語境界）。
        "const a = <div className='size-[2px]'>点</div>;",
        "const a = '[a-z-0-9]';",
        "const a = 'z-15px';",
        "const a = <div className='bg-[url(/z-15.svg)] data-[layer=z-15]:block'>上</div>;",
        "const a = <div className='group-[z-15]:z-10'>上</div>;",
        `const a = <div className="before:content-['tag:z-[15]']">上</div>;`,
        "const a = <div style={{ zIndex: 15 }}>上</div>;",
      ],
      invalid: [],
    });
  });

  it("変種と任意値の、引用符と `\\` の中は読まない", () => {
    ruleTester.run("no-arbitrary-z-index", noArbitraryZIndex, {
      valid: ["before:content-['it\\'s_]:z-[15']", 'before:content-["a\\"_]:z-[15"]'].map(
        (name) => ({
          name,
          code: `const a = ${JSON.stringify(name)};`,
        }),
      ),
      invalid: [
        "data-[label=')']:z-15",
        'data-[label=")"]:z-15',
        "data-[label=\\)]:z-15",
        "data-[label='it\\'s_(']:z-15",
        'data-[label="a\\"_("]:z-15',
      ].map((name) => ({
        name,
        code: `const a = ${JSON.stringify(name)};`,
        errors: [{ messageId: "noArbitraryZIndex", data: { utility: "z-15" } }],
      })),
    });
  });

  it("閉じない括弧や引用符が長く続く文字列を、最後まで読んで通す", () => {
    ruleTester.run("no-arbitrary-z-index", noArbitraryZIndex, {
      valid: [":z-[", ":z-(", ":[z-index:", "'a\"b"].map((part) => ({
        name: part,
        code: `const a = ${JSON.stringify(part.repeat(50_000))};`,
      })),
      invalid: [],
    });
  });

  // ----- 異常系 -----
  it("任意値で書いた段を挙げる", () => {
    ruleTester.run("no-arbitrary-z-index", noArbitraryZIndex, {
      valid: [],
      invalid: [
        {
          code: "const a = <div className='z-[60]'>上</div>;",
          errors: [{ messageId: "noArbitraryZIndex" }],
        },
        {
          code: "const a = <div className='fixed z-[999] inset-0'>覆い</div>;",
          errors: [{ messageId: "noArbitraryZIndex" }],
        },
        {
          code: "const a = <div className='-z-[1]'>下</div>;",
          errors: [{ messageId: "noArbitraryZIndex" }],
        },
      ],
    });
  });

  it("括弧を付けずに書いた、段階値の外の整数を挙げる", () => {
    ruleTester.run("no-arbitrary-z-index", noArbitraryZIndex, {
      valid: [],
      invalid: [
        {
          code: "const a = <div className='z-15'>上</div>;",
          errors: [{ messageId: "noArbitraryZIndex", data: { utility: "z-15" } }],
        },
        {
          code: "const a = <div className='z-100'>上</div>;",
          errors: [{ messageId: "noArbitraryZIndex", data: { utility: "z-100" } }],
        },
        {
          code: "const a = <div className='md:-z-15'>上</div>;",
          errors: [{ messageId: "noArbitraryZIndex", data: { utility: "-z-15" } }],
        },
        {
          code: "const a = <div className='z-15! p-2'>上</div>;",
          errors: [{ messageId: "noArbitraryZIndex", data: { utility: "z-15" } }],
        },
        {
          code: "const a = <div className=\"data-[label=')']:z-15\">上</div>;",
          errors: [{ messageId: "noArbitraryZIndex", data: { utility: "z-15" } }],
        },
        {
          code: "const a = <div className='data-[a:b]:!z-15'>上</div>;",
          errors: [{ messageId: "noArbitraryZIndex", data: { utility: "z-15" } }],
        },
        {
          code: "const a = <div className='z-15 z-100'>上</div>;",
          errors: [{ messageId: "noArbitraryZIndex", data: { utility: "z-15" } }],
        },
        {
          code: "const a = <div className='z-10 hover:z-11'>上</div>;",
          errors: [{ messageId: "noArbitraryZIndex", data: { utility: "z-11" } }],
        },
      ],
    });
  });

  it("カスタムプロパティと任意プロパティで書いた段を、値によらず挙げる", () => {
    ruleTester.run("no-arbitrary-z-index", noArbitraryZIndex, {
      valid: [],
      invalid: [
        {
          code: "const a = <div className='z-(--layer)'>上</div>;",
          errors: [{ messageId: "noArbitraryZIndex", data: { utility: "z-(--layer)" } }],
        },
        {
          code: "const a = <div className='-z-(--layer)'>上</div>;",
          errors: [{ messageId: "noArbitraryZIndex", data: { utility: "-z-(--layer)" } }],
        },
        {
          code: "const a = <div className='[z-index:10]'>上</div>;",
          errors: [{ messageId: "noArbitraryZIndex", data: { utility: "[z-index:10]" } }],
        },
      ],
    });
  });

  it("文字列でない literal は見ない", () => {
    // 数値・真偽値・null も Literal ノードとして訪れる。class になり得ないので判定に掛けない。
    ruleTester.run("no-arbitrary-z-index", noArbitraryZIndex, {
      valid: ["const a = 1;", "const b = true;", "const c = null;"],
      invalid: [],
    });
  });

  it("テンプレート literal の中でも挙げる", () => {
    ruleTester.run("no-arbitrary-z-index", noArbitraryZIndex, {
      valid: [],
      invalid: [
        {
          code: ["const a = <div className={`${", "base} z-[70]`}>上</div>;"].join(""),
          errors: [{ messageId: "noArbitraryZIndex" }],
        },
      ],
    });
  });
});
