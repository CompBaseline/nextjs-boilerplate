import { describe, expect, it } from "vitest";

import {
  type Area,
  checkAudience,
  checkEntry,
  checkReceiver,
  type Enclosure,
  type EntryRule,
  isEntryFile,
  type ReceiverRule,
  receivesActionResult,
  toEntryUrl,
} from "./viewer-content";

const PAGE = "src/app/member/page.tsx";
const LAYOUT = "src/app/member/layout.tsx";
const PERSONAL: EntryRule = { kind: "personal", viewedAs: "person" };
const AREA: Area = {
  module: "src/app/personal-area",
  name: "PersonalArea",
  viewedAs: "person",
};
const IMPORT_AREA = 'import { PersonalArea } from "@/app/personal-area";\n';
const IMPORT_PAGE = 'import { personalPage } from "@/app/personal-page";\n';

/** 埋め込みを使わずに、断片をつないで 1 つのファイルにする。 */
const joined = (...parts: readonly string[]) => parts.join("");

const SLOT_IN_AREA = joined(
  IMPORT_AREA,
  'export const Slot = () => <PersonalArea viewedAs="person"><A /></PersonalArea>;',
);

const from = (files: Readonly<Record<string, string>>) => (path: string) => files[path] ?? null;
const checkPage = (content: string, rule: EntryRule = PERSONAL) =>
  checkEntry(PAGE, rule, from({ [PAGE]: content }));

const pageWith = (heading: string, imports = "") =>
  `${IMPORT_PAGE}${imports}export default personalPage({ viewedAs: "person", heading: ${heading}, fallback: null, content: Content });`;

const SLOT = "src/app/member/slot.tsx";
const SLOT_ENCLOSURE: Enclosure = { file: SLOT, name: "Slot", areas: [AREA], uses: 1 };
const LAYOUT_WITH_SLOT =
  'import { Frame } from "@/components/frame";\nimport { Slot } from "./slot";\nexport default function Layout() { return <Frame side={<Slot />} />; }';

const checkSlot = (slot: string, { layout = LAYOUT_WITH_SLOT, enclosure = SLOT_ENCLOSURE } = {}) =>
  checkEntry(
    LAYOUT,
    { kind: "enclosed", enclosures: [enclosure] },
    from({ [LAYOUT]: layout, [SLOT]: slot }),
  );

const NOT_WRAPPED = [expect.stringContaining("`export default` が、")];
const NOT_ENCLOSED = [expect.stringContaining("区画に入れずに出す物")];

describe("isEntryFile", () => {
  it.each([
    PAGE,
    LAYOUT,
    "src/app/dev/page.dev.tsx",
    "src/app/admin/@trail/default.tsx",
    "src/app/template.tsx",
    "src/app/member/page.ts",
    "src/app/dev/layout.dev.ts",
  ])("画面の入口の %s を拾う", (path) => {
    expect(isEntryFile(path)).toBe(true);
  });

  it.each(["src/app/personal-page.tsx", "src/app/member/page.test.tsx", "src/features/page.tsx"])(
    "入口でない %s は拾わない",
    (path) => {
      expect(isEntryFile(path)).toBe(false);
    },
  );
});

describe("toEntryUrl", () => {
  it.each([
    ["src/app/layout.tsx", "/"],
    ["src/app/(group)/page.tsx", "/"],
    ["src/app/admin/@trail/items/[id]/page.tsx", "/admin/items/[id]"],
  ])("%s を、まとまりと並列の区画の名前を除いた %s にする", (path, url) => {
    expect(toEntryUrl(path)).toBe(url);
  });
});

describe("checkEntry", () => {
  // ----- 人の値を出す画面 -----
  it.each([
    ["そのままの名前", IMPORT_PAGE, "personalPage"],
    [
      "別の名前",
      'import { personalSlot as slot } from "../personal-page";\nimport "./side";\nimport main from "main";\nimport * as all from "all";\n',
      "slot",
    ],
  ])("正規の包みを%sで読み込んで呼んでいれば、通す", (_, imports, name) => {
    expect(
      checkPage(
        `${imports}export default (${name}({ viewedAs: "person", heading: null, fallback: null, content: Content }));`,
      ),
    ).toEqual([]);
  });

  it.each([
    [
      "包みを作って、別の関数を出している",
      joined(
        IMPORT_PAGE,
        'const Page = personalPage({ viewedAs: "person" });\nexport default function Bare() { return <Content />; }',
      ),
    ],
    [
      "後から替えられる変数を出している",
      `${IMPORT_PAGE}let Page = personalPage({ viewedAs: "person" });\nexport default Page;`,
    ],
    ["無い名前を出している", `${IMPORT_PAGE}const Other = 1, Later = 2;\nexport default Page;`],
    [
      "別の module の同じ名前を呼んでいる",
      'import { personalPage } from "@/features/other";\nexport default personalPage({ viewedAs: "person" });',
    ],
    [
      "同じ module の別の物を呼んでいる",
      'import { helper } from "@/app/personal-page";\nexport default helper({ viewedAs: "person" });',
    ],
    ["渡す物をその場に書いていない", `${IMPORT_PAGE}export default personalPage(parts);`],
    ["何も渡していない", `${IMPORT_PAGE}export default personalPage();`],
    [
      "既定の export が無い",
      `${IMPORT_PAGE}export const Page = personalPage({ viewedAs: "person" });`,
    ],
  ])("%sなら、落とす", (_, content) => {
    expect(checkPage(content)).toEqual(NOT_WRAPPED);
  });

  it("包みを const に入れて、その名前を出していても、通す", () => {
    expect(
      checkPage(
        `${IMPORT_PAGE}const Page = personalPage({ viewedAs: "person", heading: null, fallback: null, content: Content });\nexport default Page;`,
      ),
    ).toEqual([]);
  });

  it.each(["...parts", "[key]: value", '["heading"]: null'])(
    "渡す物の名前と値をその場に書いていなければ（%s）、落とす",
    (property) => {
      expect(
        checkPage(
          `${IMPORT_PAGE}export default personalPage({ viewedAs: "person", ${property} });`,
        ),
      ).toEqual([expect.stringContaining("名前と値をその場に")]);
    },
  );

  it("名前を引用符で囲んでも、同じように調べる", () => {
    expect(
      checkPage(
        `${IMPORT_PAGE}export default personalPage({ "viewedAs": "person", "heading": person.name, "fallback": null });`,
      ),
    ).toEqual([expect.stringContaining("見出しが")]);
  });

  it("見出しか、待つ間の姿を書いていなければ、落とす", () => {
    expect(checkPage(`${IMPORT_PAGE}export default personalPage({ viewedAs: "person" });`)).toEqual(
      [
        expect.stringContaining("`heading` がありません"),
        expect.stringContaining("`fallback` がありません"),
      ],
    );
  });

  it.each(['viewedAs: "admin"', "viewedAs: role", 'other: "person"'])(
    "比べる相手が分類と違えば（%s）、落とす",
    (property) => {
      expect(
        checkPage(
          `${IMPORT_PAGE}export default personalPage({ heading: null, fallback: null, ${property} });`,
        ),
      ).toEqual(['`viewedAs` が "person" ではありません']);
    },
  );

  // ----- 区画の外に残す見出し -----
  it.each([
    ["無し", "null", ""],
    [
      "共通の部品と固定の文",
      '(<Title level="1" note={"固定"} mark={<b />}>{/* 注 */}<div><></>題</div></Title>)',
      'import { Title } from "@/components/title";\n',
    ],
    ["後から出る物の枠", "<Suspense fallback={null} />", 'import { Suspense } from "react";\n'],
  ])("見出しが%sなら、通す", (_, heading, imports) => {
    expect(checkPage(pageWith(heading, imports))).toEqual([]);
  });

  it.each([
    ["feature の部品", "<Name />", 'import { Name } from "@/features/name";\n'],
    ["読み込んでいない部品", "<Name />", ""],
    [
      "小文字の名前空間から取った部品",
      "<parts.Name />",
      'import * as parts from "@/features/name";\n',
    ],
    ["react の別の物", "<Activity />", 'import { Activity } from "react";\n'],
    ["読んだ値", "<h1>{person.name}</h1>", ""],
    ["まとめて渡す値", "<h1 {...props} />", ""],
    ["その場に書いていない物", "heading", ""],
  ])("見出しに%sがあれば、落とす", (_, heading, imports) => {
    expect(checkPage(pageWith(heading, imports))).toEqual([expect.stringContaining("見出し")]);
  });

  const TARGET = "src/features/member/focus-target.ts";
  const IMPORT_TARGET = 'import { HEADING_ID } from "@/features/member/focus-target";\n';
  const checkTarget = (heading: string, target: string | null) =>
    checkEntry(
      PAGE,
      PERSONAL,
      from({
        [PAGE]: pageWith(heading, IMPORT_TARGET),
        ...(target === null ? {} : { [TARGET]: target }),
      }),
    );
  const FIXED_TARGET = 'export const HEADING_ID = "member-heading";';

  it("見出しの属性に、数と、固定の文を入れた定数を渡していれば、通す", () => {
    expect(checkTarget("<h1 id={HEADING_ID} tabIndex={-1}>題</h1>", FIXED_TARGET)).toEqual([]);
  });

  it.each([
    ["計算した値を入れた名前", "<h1 id={HEADING_ID} />", "export const HEADING_ID = readId();"],
    ["読み込み元に無い名前", "<h1 id={HEADING_ID} />", 'export const OTHER = "member-heading";'],
    ["読み込み元を読めない名前", "<h1 id={HEADING_ID} />", null],
    ["読み込んでいない名前", "<h1 id={headingId} />", FIXED_TARGET],
    ["計算した値", "<h1 id={HEADING_ID + name} />", FIXED_TARGET],
  ])("見出しの属性に%sを渡していれば、落とす", (_, heading, target) => {
    expect(checkTarget(heading, target)).toEqual([expect.stringContaining("見出し")]);
  });

  it("定数でも、見出しの子に置いていれば、落とす", () => {
    expect(checkTarget("<h1>{HEADING_ID}</h1>", FIXED_TARGET)).toEqual([
      expect.stringContaining("見出し"),
    ]);
  });

  it("見出しに置いてよいと決めた部品は通し、区画に入れると決めた部品は中まで見る", () => {
    const rule: EntryRule = {
      kind: "personal",
      viewedAs: "person",
      bareParts: [{ module: "src/features/header", name: "Header", reason: "固定の文" }],
      headingEnclosures: [SLOT_ENCLOSURE],
    };
    const page = pageWith(
      "<Header><Slot /></Header>",
      'import { Header } from "@/features/header";\nimport { Slot } from "./slot";\n',
    );
    const check = (slot: string) => checkEntry(PAGE, rule, from({ [PAGE]: page, [SLOT]: slot }));

    expect(
      check(
        joined(
          IMPORT_AREA,
          'export function Slot() { return <PersonalArea viewedAs="person"><A /></PersonalArea>; }',
        ),
      ),
    ).toEqual([]);
    expect(check("export function Slot() { return <A />; }")).toEqual(NOT_ENCLOSED);
  });

  it.each([
    ["別の名前の部品", "{ Other as Header }"],
    ["既定の export", "Header"],
  ])(
    "見出しに置いてよいと決めた名前で、同じ module の%sを読み込んでいれば、落とす",
    (_, imported) => {
      const rule: EntryRule = {
        kind: "personal",
        viewedAs: "person",
        bareParts: [{ module: "src/features/header", name: "Header", reason: "固定の文" }],
      };
      const page = pageWith("<Header />", `import ${imported} from "@/features/header";\n`);

      expect(checkPage(page, rule)).toEqual([expect.stringContaining("見出し")]);
    },
  );

  // ----- 区画の外に出す、待つ間の姿 -----
  const waitingWith = (fallback: string, imports = "") =>
    `${IMPORT_PAGE}${imports}export default personalPage({ viewedAs: "person", heading: null, fallback: ${fallback}, content: Content });`;

  it("待つ間の姿には、feature の部品も置ける", () => {
    expect(
      checkPage(waitingWith("<Skeleton />", 'import { Skeleton } from "@/features/skeleton";\n')),
    ).toEqual([]);
  });

  it.each([
    ["入口の近くの部品", "<Name />", 'import { Name } from "./name";\n'],
    ["読み込んでいない部品", "<Name />", ""],
    ["読んだ値", "<p>{person.name}</p>", ""],
    ["その場に書いていない物", "waiting", ""],
  ])("待つ間の姿に%sがあれば、落とす", (_, fallback, imports) => {
    expect(checkPage(waitingWith(fallback, imports))).toEqual([
      expect.stringContaining("待つ間の姿"),
    ]);
  });

  // ----- 何も出さない入口 -----
  it("null を返すだけなら、通す", () => {
    expect(
      checkPage("export default function Page() { return (null); }", { kind: "nothing" }),
    ).toEqual([]);
  });

  it.each([
    "export default function Page() { read(); return null; }",
    "export default function Page() { return <A />; }",
    "export default function Page() { return; }",
    "export default function Page() { read(); }",
    "export default function Page();",
    "export default () => null;",
    "export const Page = null;",
  ])("ほかの形（%s）なら、落とす", (content) => {
    expect(checkPage(content, { kind: "nothing" })).toEqual([
      expect.stringContaining("return null"),
    ]);
  });

  // ----- 一部だけを区画に入れる外枠 -----
  it.each([
    ["そのまま返す", 'return <PersonalArea viewedAs="person"><A /></PersonalArea>;'],
    [
      "有るときだけ返す",
      'if (gone) return null; const read = () => { return <A />; }; return shown ? (<PersonalArea viewedAs="person">{read()}</PersonalArea>) : null;',
    ],
  ])("区画に入れて%sなら、通す", (_, body) => {
    expect(checkSlot(`${IMPORT_AREA}export async function Slot() { ${body} }`)).toEqual([]);
  });

  it.each([
    ["区画の外に中身を出す", '<><A /><PersonalArea viewedAs="person"><B /></PersonalArea></>'],
    [
      "ときどき区画に入れない",
      'shown ? <PersonalArea viewedAs="person"><A /></PersonalArea> : <A />',
    ],
    ["中身の無い区画を返す", '<PersonalArea viewedAs="person"> {/* 注 */} </PersonalArea>'],
    [
      "空白だけの文字列を入れた区画を返す",
      '<PersonalArea viewedAs="person">{""}{" "}{` `}</PersonalArea>',
    ],
    ["閉じた区画を返す", '<PersonalArea viewedAs="person" />'],
    ["比べる相手の違う区画を返す", '<PersonalArea viewedAs="admin"><A /></PersonalArea>'],
    ["何も返さない", "null"],
  ])("%sなら、落とす", (_, shown) => {
    expect(checkSlot(`${IMPORT_AREA}export const Slot = () => ${shown};`)).toEqual(NOT_ENCLOSED);
  });

  it("同じ名前の別の部品で包んでいれば、落とす", () => {
    expect(
      checkSlot(
        'import { PersonalArea } from "@/components/other";\nexport const Slot = () => <PersonalArea viewedAs="person"><A /></PersonalArea>;',
      ),
    ).toEqual(NOT_ENCLOSED);
  });

  it.each(["", " Slot"])("関数式（名前は「%s」）で書いた、区画に入れる部品も調べる", (own) => {
    const slotOf = (shown: string) =>
      `${IMPORT_AREA}export const Slot = function${own}() { return ${shown}; };`;

    expect(checkSlot(slotOf('<PersonalArea viewedAs="person"><A /></PersonalArea>'))).toEqual([]);
    expect(checkSlot(slotOf("<A />"))).toEqual(NOT_ENCLOSED);
  });

  it("区画と同じ名前を引数に付けていれば、落とす", () => {
    expect(
      checkSlot(
        joined(
          IMPORT_AREA,
          'export const Slot = ({ PersonalArea }) => <PersonalArea viewedAs="person"><A /></PersonalArea>;',
        ),
      ),
    ).toEqual([expect.stringContaining("読み込んだ PersonalArea と同じ名前")]);
  });

  it("区画に入れる部品と同じ名前を、同じファイルでもう 1 つ宣言していれば、落とす", () => {
    expect(checkSlot(joined(SLOT_IN_AREA, "\nconst other = (Slot) => Slot;"))).toEqual([
      expect.stringContaining("Slot と同じ名前を 2 つ以上"),
    ]);
  });

  it("名指しの関数が無ければ、落とす", () => {
    expect(checkSlot("export const Other = () => null;\nconst Slot = 1;\nlet later;")).toEqual([
      `${SLOT} に Slot がありません`,
    ]);
    expect(checkSlot("declare function Slot(): void;")).toEqual([`${SLOT} に Slot がありません`]);
    expect(
      checkEntry(
        LAYOUT,
        { kind: "enclosed", enclosures: [SLOT_ENCLOSURE] },
        from({ [LAYOUT]: LAYOUT_WITH_SLOT }),
      ),
    ).toEqual([`${SLOT} に Slot がありません`]);
  });

  it.each([
    [
      "置いていない",
      'import { Frame } from "@/components/frame";\nexport default () => <Frame />;',
    ],
    [
      "決めた数より多く置いている",
      'import { Slot } from "./slot";\nexport default () => <><Slot /><Slot /></>;',
    ],
  ])("区画に入れた部品を%sなら、落とす", (_, layout) => {
    expect(checkSlot(SLOT_IN_AREA, { layout })).toEqual([
      `${SLOT} の Slot を、1 か所に置いていません`,
    ]);
  });

  it("別の module の同じ名前を置いていれば、落とす", () => {
    expect(
      checkSlot(SLOT_IN_AREA, {
        layout: 'import { Slot } from "./other";\nexport default () => <Slot />;',
      }),
    ).toEqual([
      expect.stringContaining("決めていない Slot"),
      `${SLOT} の Slot を、1 か所に置いていません`,
    ]);
  });

  it.each([
    ["別の名前の部品", "{ Other as Slot }"],
    ["既定の export", "Slot"],
  ])("同じ module の%sを、区画に入れた部品の名前で置いていれば、落とす", (_, imported) => {
    expect(
      checkSlot(SLOT_IN_AREA, {
        layout: joined(`import ${imported} from "./slot";\n`, "export default () => <Slot />;"),
      }),
    ).toEqual([
      expect.stringContaining("決めていない Slot"),
      `${SLOT} の Slot を、1 か所に置いていません`,
    ]);
  });

  it("区画に入れた部品を別の名前で読み込んで置いていても、通す", () => {
    expect(
      checkSlot(SLOT_IN_AREA, {
        layout: 'import { Slot as Side } from "./slot";\nexport default () => <Side />;',
      }),
    ).toEqual([]);
  });

  it.each([
    ["分岐で先に返す", "if (known) return label; return <Slot />;"],
    ["条件の枝で返す", "return known ? label : <Slot />;"],
  ])("外枠が、読んだ値を区画の外へ%sなら、落とす", (_, body) => {
    expect(
      checkSlot(SLOT_IN_AREA, {
        layout: `import { Slot } from "./slot";\nexport default function Layout() { ${body} }`,
      }),
    ).toEqual([expect.stringContaining("label を返しています")]);
  });

  it("置く数を決めていない部品は、包み方だけを見る", () => {
    expect(
      checkSlot(
        joined(IMPORT_AREA, "export const Slot = () => <PersonalArea><A /></PersonalArea>;"),
        {
          layout: 'import { Frame } from "@/components/frame";\nexport default () => <Frame />;',
          enclosure: {
            file: SLOT,
            name: "Slot",
            areas: [{ module: AREA.module, name: AREA.name }],
          },
        },
      ),
    ).toEqual([]);
  });

  it("入口の中で包む関数は、包まずに返してよいと決めた値だけを通す", () => {
    const rule = (name: string, when = "nobody"): EntryRule => ({
      kind: "enclosed",
      enclosures: [
        {
          file: PAGE,
          name: "wrap",
          areas: [AREA],
          uses: 1,
          bare: { name, when, reason: "人がいない" },
        },
      ],
      bareParts: [{ module: "view", name: "default", reason: "渡した関数で囲む" }],
    });
    const content = joined(
      'import View from "view";\n',
      IMPORT_AREA,
      "export default function Page() {\n",
      'const wrap = (shown) => { if (nobody) return shown; return <PersonalArea viewedAs="person">{shown}</PersonalArea>; };\n',
      "return <View wrap={wrap} />;\n}",
    );

    expect(checkPage(content, rule("shown"))).toEqual([]);
    expect(checkPage(content, rule("other"))).toEqual(NOT_ENCLOSED);
    expect(checkPage(content, rule("shown", "somebody"))).toEqual(NOT_ENCLOSED);
  });

  it.each([
    ["波括弧の中で返す", "if (nobody) { return (shown); }", []],
    ["条件の外で返す", "if (nobody) read(); return shown;", NOT_ENCLOSED],
    ["条件に合わないときに返す", "if (nobody) return null; else return shown;", NOT_ENCLOSED],
  ])("包まずに返してよい値を、決めた条件で%sかを見分ける", (_, statement, problems) => {
    const wrap = joined(
      IMPORT_AREA,
      'const wrap = (shown) => { if (kept) return <PersonalArea viewedAs="person">{shown}</PersonalArea>; ',
      statement,
      " };",
    );
    const rule: EntryRule = {
      kind: "enclosed",
      enclosures: [
        {
          file: PAGE,
          name: "wrap",
          areas: [AREA],
          bare: { name: "shown", when: "nobody", reason: "人がいない" },
        },
      ],
    };

    expect(checkPage(`${wrap}\nexport default function Page() { return null; }`, rule)).toEqual(
      problems,
    );
  });

  it.each([
    ["決めていない部品", "<><Slot /><Name /></>", "決めていない Name"],
    ["点の付いた名前の部品", "<><Slot /><parts.Name /></>", "決めていない parts.Name"],
    ["読んだ値", "<p><Slot />{person.name}</p>", "固定の文ではない値 person.name"],
    [
      "読んだ値を渡す要素",
      "<><Slot /><input value={person.name} /></>",
      "input に、固定ではない値",
    ],
    ["値をまとめて渡す要素", "<><Slot /><input {...person} /></>", "input に、固定ではない値"],
  ])("区画に入れた部品の隣に%sがあれば、落とす", (_, shown, problem) => {
    expect(
      checkSlot(SLOT_IN_AREA, {
        layout: joined(
          'import { Slot } from "./slot";\nexport default ({ children }) => <main hidden title="枠" lang={"ja"}>',
          shown,
          "{children}</main>;",
        ),
      }),
    ).toEqual([expect.stringContaining(problem)]);
  });

  it.each([
    ["変数", "const Slot = () => null;"],
    ["関数", "function Slot() { return null; }"],
    ["class", "class Slot {}"],
    ["分けて受けた値", "const { Slot } = parts;"],
  ])("読み込んだ部品と同じ名前を、中の%sに付けていれば、落とす", (_, statement) => {
    expect(
      checkSlot(SLOT_IN_AREA, {
        layout: joined(
          'import { Slot } from "./slot";\nexport default function Layout() { ',
          statement,
          " return <Slot />; }",
        ),
      }),
    ).toEqual([expect.stringContaining("読み込んだ Slot と同じ名前")]);
  });

  it("読み込んだ部品と同じ名前を、外枠の引数に付けていれば、落とす", () => {
    expect(
      checkSlot(SLOT_IN_AREA, {
        layout: `import { Slot } from "./slot";\nexport default ({ Slot }) => <Slot />;`,
      }),
    ).toEqual([expect.stringContaining("読み込んだ Slot と同じ名前")]);
  });

  it("HTML の要素へ、その場に書いた真偽と数を渡していても通す", () => {
    expect(
      checkSlot(SLOT_IN_AREA, {
        layout:
          'import { Slot } from "./slot";\nexport default () => <div hidden={false} inert={true} tabIndex={-1} aria-level={2}><Slot /></div>;',
      }),
    ).toEqual([]);
  });

  it("外枠を関数式で書いて置いても通す", () => {
    expect(
      checkSlot(SLOT_IN_AREA, {
        layout: `import { Slot } from "./slot";\nconst Layout = function () { return <Slot />; };\nexport default Layout;`,
      }),
    ).toEqual([]);
  });

  it("区画に入れる物を 1 つも決めていなければ、落とす", () => {
    expect(checkPage("export default () => null;", { kind: "enclosed", enclosures: [] })).toEqual([
      expect.stringContaining("1 つも決めていません"),
    ]);
  });

  it.each([
    "export const Layout = 1;",
    "export default wrap(Layout);",
    "export default function Layout();",
  ])("外枠の既定の export を関数として読めなければ（%s）、落とす", (layout) => {
    expect(
      checkSlot(SLOT_IN_AREA, { layout, enclosure: { ...SLOT_ENCLOSURE, uses: undefined } }),
    ).toEqual([expect.stringContaining("関数を読めません")]);
  });

  // ----- だれが見ても同じ画面 -----
  it("だれが見ても同じ画面は、中を見ずに通す", () => {
    expect(
      checkPage("export default () => <A />;", { kind: "public", reason: "固定の文" }),
    ).toEqual([]);
  });

  it("一覧にあるファイルが無ければ、落とす", () => {
    expect(checkEntry(PAGE, PERSONAL, from({}))).toEqual(["一覧にあるのに、ファイルがありません"]);
  });
});

describe("checkAudience", () => {
  const PUBLIC: EntryRule = { kind: "public", reason: "固定の文" };
  const NOTHING: EntryRule = { kind: "nothing" };
  const ADMIN: EntryRule = { kind: "personal", viewedAs: "admin" };
  const enclosed = (...viewedAs: readonly (Area["viewedAs"] | undefined)[]): EntryRule => ({
    kind: "enclosed",
    enclosures: [
      {
        file: PAGE,
        name: "Slot",
        areas: viewedAs.map((as) => ({
          module: AREA.module,
          name: AREA.name,
          ...(as && { viewedAs: as }),
        })),
      },
    ],
  });

  it("だれでも開ける経路は、どの分類でもよい", () => {
    expect(checkAudience(PUBLIC, "anyone")).toEqual([]);
  });

  it("ログインした人だけの経路は、だれが見ても同じ画面に分類させない", () => {
    expect(checkAudience(PUBLIC, "signed-in")).toHaveLength(1);
    expect(checkAudience(PUBLIC, "admin")).toHaveLength(1);
    expect(checkAudience(PERSONAL, "signed-in")).toEqual([]);
  });

  it.each([
    ["管理者を比べる画面", ADMIN, 0],
    ["何も出さない入口", NOTHING, 0],
    ["管理者を比べる外枠", enclosed("admin"), 0],
    ["人だけを比べる画面", PERSONAL, 1],
    ["人だけを比べる区画の混じる外枠", enclosed("admin", "person"), 1],
    ["比べる相手を決めていない外枠", enclosed(undefined), 1],
  ])("管理者だけの経路で、%sを分ける", (_, rule, problems) => {
    expect(checkAudience(rule, "admin")).toHaveLength(problems);
  });
});

const FORM = "src/features/member/form.tsx";
const CHECKER = "src/features/member/use-form.ts";
const IMPORT_STATE = 'import { useActionState } from "react";\n';
const IMPORT_RECHECK =
  'import { useRecheckOnRefusal, useRefusedResultRecheck, useViewerRecheck } from "@/components/personal-content";\n';
const RECEIVE = "const [state] = useActionState(save, idle);\n";
const RECEIVE_WRAPPED = "const [wrapped] = useActionState(useRecheckOnRefusal(save), idle);\n";
const RECEIVE_OTHER = "const [other] = useActionState(remove, idle);\n";
const RECHECK = "useRefusedResultRecheck(state);\n";

describe("receivesActionResult", () => {
  it.each([
    ["useActionState を呼ぶ", joined(IMPORT_STATE, RECEIVE)],
    [
      "別名を付けた useActionState を呼ぶ",
      'import { useActionState as useResult } from "react";\nuseResult(save, idle);',
    ],
    ["名前空間から useActionState を呼ぶ", "React.useActionState(save, idle);"],
    ["Server Action を直に呼ぶ", "const result = await saveAction(previous, formData);"],
    ["props の Server Action を直に呼ぶ", "await props.saveAction(formData);"],
    ["括弧に入れた Server Action を直に呼ぶ", "await (saveAction)(formData);"],
  ])("%sファイルを拾う", (_, content) => {
    expect(receivesActionResult(FORM, content)).toBe(true);
  });

  it.each([
    ["コメントの中だけに書いた", FORM, "/** useActionState(save, idle) と saveAction(x) */"],
    ["送る口を呼ぶだけの", FORM, "formAction(formData);"],
    ["コンポーネントを呼ぶだけの", FORM, "CardAction({});"],
    ["送信に触れない", FORM, "save();"],
    ["サーバーの", FORM, '"use server";\nawait saveAction(formData);'],
    ["試験の", "src/features/member/form.test.tsx", "saveAction(x);"],
    ["story の", "src/features/member/form.stories.tsx", "saveAction(x);"],
    ["見本の", "src/features/member/form.fixture.ts", "saveAction(x);"],
    ["差し替えの", "src/features/member/__mocks__/save.ts", "saveAction(x);"],
    ["src の外の", "scripts/form.ts", "saveAction(x);"],
  ])("%sファイルは拾わない", (_, path, content) => {
    expect(receivesActionResult(path, content)).toBe(false);
  });
});

describe("checkReceiver", () => {
  const DELEGATED: ReceiverRule = { kind: "delegated", receipts: 1, to: CHECKER };
  const CHECKED: ReceiverRule = { kind: "checked", receipts: 0, reason: "受けた所で確かめる" };
  const EXEMPT: ReceiverRule = { kind: "exempt", receipts: 1, reason: "隠す中身が無い" };
  const IMPORT_CHECKER = 'import { useForm } from "./use-form";\n';
  const READ_RECHECK = "const recheck = useViewerRecheck();\n";
  const DELEGATING = joined(IMPORT_STATE, IMPORT_CHECKER, RECEIVE, "useForm(state);");
  const check = (content: string, rule?: ReceiverRule, checker?: string) =>
    checkReceiver(
      FORM,
      rule,
      from({ [FORM]: content, ...(checker !== undefined && { [CHECKER]: checker }) }),
    );

  it.each([
    ["受けた結果を hook に渡す", joined(RECEIVE, RECHECK, RECEIVE_WRAPPED)],
    ["送る操作を hook で包む", RECEIVE_WRAPPED],
    [
      "包んだ操作を変数に置いてから使う",
      "const send = useRecheckOnRefusal(save);\nuseActionState(async (state, data) => send(state, data), idle);",
    ],
  ])("%sファイルは、一覧に無くてもよい", (_, content) => {
    expect(check(joined(IMPORT_STATE, IMPORT_RECHECK, content))).toEqual([]);
  });

  it.each([
    ["hook に渡していない", joined(IMPORT_STATE, RECEIVE)],
    [
      "2 つのうち 1 つしか渡していない",
      joined(IMPORT_STATE, IMPORT_RECHECK, RECEIVE, RECEIVE_OTHER, RECHECK),
    ],
    ["同じ名前の別の関数に渡した", joined(IMPORT_STATE, RECEIVE, RECHECK)],
    [
      "同じ名前の、物から引いた関数に渡した",
      joined(IMPORT_STATE, IMPORT_RECHECK, RECEIVE, "other.useRefusedResultRecheck(state);"),
    ],
    [
      "包んだ操作を捨てた",
      joined(IMPORT_STATE, IMPORT_RECHECK, RECEIVE, "useRecheckOnRefusal(save);"),
    ],
    [
      "包んだ操作を変数に置いただけの",
      joined(IMPORT_STATE, IMPORT_RECHECK, RECEIVE, "const send = useRecheckOnRefusal(save);"),
    ],
    [
      "Server Action を直に呼ぶ",
      joined(IMPORT_STATE, IMPORT_RECHECK, RECEIVE, RECHECK, "await saveAction(formData);"),
    ],
  ])("%sファイルが一覧に無ければ落とす", (_, content) => {
    expect(check(content)).toEqual([expect.stringContaining("に渡すのは")]);
  });

  it.each([
    ["受けた結果を hook に渡して", RECHECK],
    ["送る操作を hook で包んで", RECEIVE_WRAPPED],
    ["読んだ関数を呼んで", joined(READ_RECHECK, "recheck();")],
  ])("ほかのファイルが確かめる分類は、そのファイルが%sいればよい", (_, checker) => {
    expect(check(DELEGATING, DELEGATED, joined(IMPORT_RECHECK, checker))).toEqual([]);
  });

  it("ほかのファイルの部品を描いていれば、そのファイルに渡したとみなす", () => {
    const drawing = joined(
      IMPORT_STATE,
      'import { Card } from "./use-form";\n',
      RECEIVE,
      "const drawn = <Card state={state} />;",
    );

    expect(check(drawing, DELEGATED, joined(IMPORT_RECHECK, RECHECK))).toEqual([]);
  });

  it.each([
    ["確かめる側のファイルが無い", DELEGATING, undefined, "がありません"],
    [
      "確かめる側を import していない",
      joined(IMPORT_STATE, RECEIVE),
      joined(IMPORT_RECHECK, RECHECK),
      "を使っていません",
    ],
    [
      "確かめる側を import しただけ",
      joined(IMPORT_STATE, IMPORT_CHECKER, RECEIVE),
      joined(IMPORT_RECHECK, RECHECK),
      "を使っていません",
    ],
    [
      "確かめる側と同じ名前の、物から引いた関数を呼ぶだけ",
      joined(IMPORT_STATE, IMPORT_CHECKER, RECEIVE, "other.useForm(state);"),
      joined(IMPORT_RECHECK, RECHECK),
      "を使っていません",
    ],
    ["確かめる側が確かめていない", DELEGATING, IMPORT_RECHECK, "確かめていません"],
  ])("ほかのファイルが確かめる分類で、%sなら落とす", (_, content, checker, problem) => {
    expect(check(content, DELEGATED, checker)).toEqual([expect.stringContaining(problem)]);
  });

  it.each([
    ["呼んで", "if (refused) recheck();"],
    ["オブジェクトに入れて渡して", "open({ recheck });"],
    ["名前を替えて渡して", "open({ onRefused: recheck });"],
    ["部品へ渡して", "const drawn = <Card onRefused={recheck} />;"],
  ])("自分で確かめる分類は、読んだ関数を%sいればよい", (_, use) => {
    expect(check(joined(IMPORT_RECHECK, READ_RECHECK, use), CHECKED)).toEqual([]);
  });

  it.each([
    ["関数を読んでいない", ""],
    ["読んだ関数を捨てている", "useViewerRecheck();"],
    ["読んだだけの", READ_RECHECK],
    ["同じ名前の鍵があるだけの", joined(READ_RECHECK, "open({ recheck: null });")],
    ["読んだ関数を名指しして捨てている", joined(READ_RECHECK, "void recheck;")],
    ["読んだ関数を hook の依存に並べただけの", joined(READ_RECHECK, "useEffect(run, [recheck]);")],
  ])("自分で確かめる分類で、%sファイルは落とす", (_, content) => {
    expect(check(joined(IMPORT_RECHECK, content), CHECKED)).toEqual([
      expect.stringContaining("使っていません"),
    ]);
  });

  it.each([
    ["増えた", joined(IMPORT_STATE, RECEIVE, RECEIVE_OTHER)],
    ["無くなった", "save();"],
  ])("受ける所が、一覧に書いた数から%sら落とす", (_, content) => {
    expect(check(content, EXEMPT)).toEqual([expect.stringContaining("一覧では 1 か所")]);
  });

  it("確かめない分類は、受ける所の数が合えばよい", () => {
    expect(check(joined(IMPORT_STATE, RECEIVE), EXEMPT)).toEqual([]);
  });

  it("一覧にあるファイルが無ければ落とす", () => {
    expect(checkReceiver(FORM, EXEMPT, from({}))).toEqual([
      expect.stringContaining("ファイルがありません"),
    ]);
  });
});
