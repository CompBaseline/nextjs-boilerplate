import { resolve } from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

/**
 * `src/` の外に居る区画の依存の宣言が、実際に効いていることを見るゲート。
 *
 * @remarks
 * **宣言が `boundaries/include` に載っていることと、規則が当たることは別である。** ルールブロックの
 * `files` から外れた場所では、依存の宣言は一度も評価されないまま緑になる。その状態は「検査して
 * 違反が無い」と見分けが付かないので、宣言を読むのではなく **ESLint に実際に掛けて落ちることを
 * 確かめる**（`app-elements.gate.test.ts` と同じ形）。
 */

const REPOSITORY_ROOT = resolve(import.meta.dirname, "../../..");

// ESLint の設定一式を読み込むため、既定の 5 秒では足りない。
const TIMEOUT_MS = 120_000;

// ESLint の重大度。警告は終了コードを変えないので、違反に数えない。
const ERROR = 2;

/**
 * 仮のソースを ESLint に掛け、指定した境界の規則が出した文面を返す。
 *
 * @param filePath - 仮のソースを置いたことにするパス。どの区画の規則が当たるかを決める。
 * @param source - 検査する中身。
 * @param ruleId - 数える規則。
 * @defaultValue ruleId は `boundaries/dependencies`
 * @returns 当たった違反の文面。無ければ空。
 */
async function boundaryErrorsOf(
  filePath: string,
  source: string,
  ruleId = "boundaries/dependencies",
): Promise<string[]> {
  const eslint = new ESLint({ cwd: REPOSITORY_ROOT });
  const [result] = await eslint.lintText(source, { filePath });

  return (result?.messages ?? [])
    .filter((message) => message.ruleId === ruleId && message.severity === ERROR)
    .map((message) => message.message);
}

describe("mocks の依存の宣言", () => {
  // ----- 異常系 -----
  it(
    "feature を引くと落ちる",
    async () => {
      const errors = await boundaryErrorsOf(
        "mocks/probe.ts",
        'import { loginPath } from "@/features/auth/facade/paths";\n\nexport const probe = loginPath;\n',
      );

      expect(errors).toHaveLength(1);
      // 件数だけでは、別の policy が偶然 1 件当たった場合と区別できない。落ちた向きまで見る。
      expect(errors[0]).toContain("mocks");
      expect(errors[0]).toContain("features");
    },
    TIMEOUT_MS,
  );

  it(
    "境界アダプタを引くと落ちる",
    async () => {
      const errors = await boundaryErrorsOf(
        "mocks/probe.ts",
        'import { toErrorResponse } from "@/adapters/server/http/error-response";\n\nexport const probe = toErrorResponse;\n',
      );

      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("mocks");
      expect(errors[0]).toContain("adapters");
    },
    TIMEOUT_MS,
  );

  // ----- 正常系 -----
  it(
    "model の型を型専用 import で参照できる",
    async () => {
      const errors = await boundaryErrorsOf(
        "mocks/probe.ts",
        'import type { SafeReturnUrl } from "@/model/return-url";\n\nexport type Probe = SafeReturnUrl;\n',
      );

      expect(errors).toEqual([]);
    },
    TIMEOUT_MS,
  );
});

describe("道具の置き場への依存", () => {
  // ----- 異常系 -----
  it.each([
    ["baseline", "../../baseline/lib/orphans"],
    ["baseline/viewer", "../../baseline/viewer/src/paging/paging"],
    ["docs-viewer", "../../docs-viewer/src/hash-route/hash-route"],
    ["scripts", "../../scripts/lib/cli-options"],
    ["scripts/verification/vrt-compare", "../../scripts/verification/vrt-compare/session"],
  ])(
    "src から %s を相対パスで引くと落ちる",
    async (_area, specifier) => {
      const errors = await boundaryErrorsOf(
        "src/model/probe.ts",
        `import * as tool from "${specifier}";\n\nexport const probe = tool;\n`,
        "boundaries/no-unknown-dependencies",
      );

      expect(errors).toHaveLength(1);
    },
    TIMEOUT_MS,
  );

  // ----- 正常系 -----
  it(
    "src の中を相対パスで引いても落ちない",
    async () => {
      const errors = await boundaryErrorsOf(
        "src/model/probe.ts",
        'import * as url from "./return-url";\n\nexport const probe = url;\n',
        "boundaries/no-unknown-dependencies",
      );

      expect(errors).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it.each(["docs-viewer/src/probe.ts", "baseline/viewer/src/probe.ts"])(
    "%s から src の部品を引ける",
    async (filePath) => {
      const eslint = new ESLint({ cwd: REPOSITORY_ROOT });
      const [result] = await eslint.lintText(
        'import { cn } from "@/components/cn";\n\nexport const probe = cn;\n',
        { filePath },
      );

      expect(result?.messages).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
