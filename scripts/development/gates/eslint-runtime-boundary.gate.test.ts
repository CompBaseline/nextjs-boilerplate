import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 実行場所の境界を守る ESLint の規則が、実際に鳴るかのゲート。
 *
 * @remarks
 * 規則の本体は `eslint.config.ts` の `no-restricted-syntax` / `no-restricted-imports` で、独自
 * ルール（`eslint-rules/`）と違って `RuleTester` を当てられない。**守っているものの半分は
 * 設定の側にある** —— どのパスへ効かせるか（`files`）と、どこを外すか（`ignores` に展開した
 * `architecture.ts` の `NODE_RUNTIME_ACCESS`）である。セレクタだけを見ても、効く範囲が合って
 * いるかは分からない。
 *
 * だから実物の設定を通して lint する。セレクタを狭めても、除外を広げても、ここが落ちる。
 */

/** 共通の締め出しと、それを 1 つだけ含むソース。 */
const COMMON_RESTRICTIONS = [
  ["`process` の直読み", "export const a = process.cwd();\n"],
  ["組み込みモジュールの動的な読み込み", 'export const a = import("node:fs");\n'],
  ["購読の組み立て", 'export const a = new WebSocket("wss://x");\n'],
  ["手書きの金額", "export const a = `$${1}`;\n"],
] as const;

const REPOSITORY_ROOT = new URL("../../..", import.meta.url).pathname;

let eslint: ESLint;

beforeAll(() => {
  eslint = new ESLint({ cwd: REPOSITORY_ROOT });
});

/**
 * 1 ファイルぶんを設定どおりに検査し、出た message の rule 名を返す。
 *
 * @throws {Error} 構文の誤りや対象外で、規則を当てられなかったとき
 */
async function rulesFiredOn(filePath: string, source: string): Promise<string[]> {
  const [result] = await eslint.lintText(source, { filePath });

  if (result === undefined) throw new Error(`検査の結果がありません: ${filePath}`);

  return result.messages.map(({ ruleId, message }) => {
    if (ruleId === null) throw new Error(`規則を当てられません: ${filePath}: ${message}`);

    return ruleId;
  });
}

// 実物の設定を読み込むため、既定の 5 秒では足りない。
const TIMEOUT_MS = 60_000;

describe("実行場所の境界の規則", () => {
  // ----- 正常系 -----
  it(
    "config カーネルは `process` と `node:` を読める",
    async () => {
      const fired = await rulesFiredOn(
        "src/config/probe.ts",
        'import { join } from "node:path";\n\nexport const a = join(process.cwd(), "x");\n',
      );

      expect(fired).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    "テストは束に載らないので対象外",
    async () => {
      const fired = await rulesFiredOn(
        "src/features/probe/probe.test.ts",
        'import { PassThrough } from "node:stream";\n\nexport const a = new PassThrough();\n',
      );

      expect(fired).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    '器でない route segment のファイルは `"use client"` を持てる',
    async () => {
      const fired = await rulesFiredOn(
        "src/app/probe/error.tsx",
        '"use client";\n\nexport default function E() {\n  return null;\n}\n',
      );

      expect(fired).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    "購読 adapter のテストは対象外",
    async () => {
      const fired = await rulesFiredOn(
        "src/adapters/client/stream/probe.test.ts",
        'export const a = [process.cwd(), new WebSocket("wss://x"), `$${1}`];\n',
      );

      expect(fired).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it.each(["./path", "@/model/url", "fs-extra", "fs/adapter", "FS", "test"])(
    "組み込みモジュールと名前が似ただけのモジュールは通す: %s",
    async (specifier) => {
      const fired = await rulesFiredOn(
        "src/features/probe/probe.ts",
        `import * as a from "${specifier}";\n\nexport const b = [a, import("${specifier}"), require("${specifier}")];\n`,
      );

      expect(fired).not.toContain("no-restricted-imports");
      expect(fired).not.toContain("no-restricted-syntax");
    },
    TIMEOUT_MS,
  );

  it(
    "式を含むテンプレートリテラルの動的な読み込みは、名前が決まらないので通す",
    async () => {
      const fired = await rulesFiredOn(
        "src/features/probe/probe.ts",
        ["export const a = (b: string) => import(`fs${", "b}`);\n"].join(""),
      );

      expect(fired).not.toContain("no-restricted-syntax");
    },
    TIMEOUT_MS,
  );

  // ----- 異常系 -----
  it(
    "config カーネルの外からの `process` の直読みを止める",
    async () => {
      const fired = await rulesFiredOn(
        "src/features/probe/probe.ts",
        "export const a = process.env.SOME_VALUE;\n",
      );

      expect(fired).toEqual(["no-restricted-syntax"]);
    },
    TIMEOUT_MS,
  );

  it(
    "`globalThis.process` という別の綴りでも止める",
    async () => {
      const fired = await rulesFiredOn(
        "src/features/probe/probe.ts",
        "export const a = globalThis.process.env.SOME_VALUE;\n",
      );

      expect(fired).toEqual(["no-restricted-syntax"]);
    },
    TIMEOUT_MS,
  );

  it(
    "config カーネルの外からの `node:` の import を止める",
    async () => {
      const fired = await rulesFiredOn(
        "src/features/probe/probe.ts",
        'import { join } from "node:path";\n\nexport const a = join("x", "y");\n',
      );

      expect(fired).toEqual(["no-restricted-imports"]);
    },
    TIMEOUT_MS,
  );

  it(
    "route segment の器を Client Component にすることを止める",
    async () => {
      const fired = await rulesFiredOn(
        "src/app/probe/page.tsx",
        '"use client";\n\nexport default function P() {\n  return null;\n}\n',
      );

      expect(fired).toEqual(["no-restricted-syntax"]);
    },
    TIMEOUT_MS,
  );

  describe.each([
    "src/features/probe/probe.ts",
    "src/app/probe/layout.tsx",
    "src/app/probe/page.tsx",
    "src/app/probe/template.tsx",
    "src/app/probe/default.tsx",
    "src/errors/probe.ts",
  ])("%s", (filePath) => {
    it.each(COMMON_RESTRICTIONS)(
      "%sを止める",
      async (_name, source) => {
        expect(await rulesFiredOn(filePath, source)).toEqual(["no-restricted-syntax"]);
      },
      TIMEOUT_MS,
    );
  });

  it.each(COMMON_RESTRICTIONS)(
    "購読 adapter では、購読の組み立てだけを通す: %s",
    async (name, source) => {
      const fired = await rulesFiredOn("src/adapters/client/stream/probe.ts", source);

      expect(fired).toEqual(name === "購読の組み立て" ? [] : ["no-restricted-syntax"]);
    },
    TIMEOUT_MS,
  );

  it(
    "errors カーネルへ transport 語彙を持ち込むことを止める",
    async () => {
      const fired = await rulesFiredOn("src/errors/probe.ts", "export const status = 1;\n");

      expect(fired).toEqual(["no-restricted-syntax"]);
    },
    TIMEOUT_MS,
  );

  it.each(["fs", "fs/promises", "path/posix", "node:path", "node:fs/promises", "node:test"])(
    "組み込みモジュールの import を、`node:` の有無によらず止める: %s",
    async (specifier) => {
      const fired = await rulesFiredOn(
        "src/features/probe/probe.ts",
        `import * as a from "${specifier}";\n\nexport const b = a;\n`,
      );

      expect(fired).toEqual(["no-restricted-imports"]);
    },
    TIMEOUT_MS,
  );

  it.each([
    'import("fs/promises")',
    'import("node:test")',
    "import(`node:fs`)",
    'require("fs")',
    'require("node:fs")',
    "require(`fs/promises`)",
  ])(
    "組み込みモジュールの動的な読み込みを止める: %s",
    async (load) => {
      const fired = await rulesFiredOn(
        "src/features/probe/probe.ts",
        `export const a = ${load};\n`,
      );

      expect(fired).toEqual(["no-restricted-syntax"]);
    },
    TIMEOUT_MS,
  );
});
