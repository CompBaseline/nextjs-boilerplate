import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

/**
 * biome の plugin（`biome-plugins/`）が、実物の設定を通して鳴るかのゲート。
 *
 * @remarks
 * plugin は、設定から外れても、biome の版が上がって節の名前が変わっても、指摘が 0 件になるだけで
 * 緑のまま残る。だから `biome.json` と plugin を写した場所で biome を動かし、出た指摘を見る。
 *
 * 標準入力から渡さないのは、その経路では plugin の指摘が出ないため。
 */

const REPOSITORY_ROOT = resolve(import.meta.dirname, "../../..");

// biome を別のプロセスで起動するため、既定の 5 秒では足りない。biome が返らないときは、
// vitest の時間切れより先に失敗させる。
const TIMEOUT_MS = 60_000;
const BIOME_TIMEOUT_MS = 45_000;

const REPORT = z.object({
  diagnostics: z.array(
    z.object({
      category: z.string().nullish(),
      location: z.object({ path: z.string() }).nullish(),
      severity: z.string(),
    }),
  ),
});

const REPORTED = {
  "root.tsx": "<p>本文で、 内容そのもの</p>",
  ".storybook/outside-src.tsx": "<p>本文で、 内容そのもの</p>",
  "src/a/b/c/nested.tsx": "<p>本文で、 内容そのもの</p>",
  "src/break-after-wide-space.tsx": "<p>\n    本文\u3000\n    続き\n  </p>",
  "src/break-between-kana.tsx": "<p>\n    かな\n    だけ\n  </p>",
  "src/break-between-brackets.tsx": "<p>\n    「かっこ」\n    （全角）\n  </p>",
  "src/break-between-rare-characters.tsx": "<p>\n    𠮷\n    ㇰ\n  </p>",
  "src/break-after-variation-selector.tsx": "<p>\n    葛\u{e0100}\n    飾\n  </p>",
  "src/break-with-carriage-return-only.tsx": "<p>本文\r続き</p>",
  "src/break-with-carriage-return.tsx": "<p>\r\n    本文\r\n    続き\r\n  </p>",
  "src/space-after-comma.tsx": "<p>本文で、 内容そのもの</p>",
  "src/space-after-period.tsx": "<p>\n    前後に 3\n    行を残す。 この段落\n  </p>",
} as const;

const ACCEPTED = {
  "src/attribute.tsx": '<p title="本文の途中で\n    折れる">本文</p>',
  "src/break-before-half-width-kana.tsx": "<p>\n    本文\n    ｶﾅ\n  </p>",
  "src/break-after-half-width-kana.tsx": "<p>\n    ｶﾅ\n    本文\n  </p>",
  "src/break-beside-latin.tsx": "<p>\n    段落は 1\n    行だけ、Server Action\n    を押す\n  </p>",
  "src/break-beside-tag.tsx": "<p>\n    本文\n    <b>太字</b>\n    続き\n    {1}\n    後\n  </p>",
  "src/comment.tsx": "<p>\n    {/* 本文で、 内容\n    続き */}\n  </p>",
  "src/dash.tsx": "<p>\n    本文 ——\n    続き\n  </p>",
  "src/explicit-space.tsx": '<p>\n    本文{" "}\n    続き\n  </p>',
  "src/joined.tsx": "<p>本文で、内容そのもの</p>",
  "src/person-name.tsx": "<p>山田 太郎</p>",
  "src/string.tsx": '<p>{"本文で、 内容"}</p>',
} as const;

let room: string | undefined;
let reported: readonly string[];
let otherErrors: readonly unknown[];

beforeAll(() => {
  const directory = mkdtempSync(join(tmpdir(), "biome-plugins-"));
  room = directory;

  const config: object = JSON.parse(readFileSync(join(REPOSITORY_ROOT, "biome.json"), "utf8"));

  // 写した場所は git の管理下に無いため、git の無視の設定だけを外す。
  writeFileSync(
    join(directory, "biome.json"),
    JSON.stringify({ ...config, vcs: { enabled: false } }),
  );
  cpSync(join(REPOSITORY_ROOT, "biome-plugins"), join(directory, "biome-plugins"), {
    recursive: true,
  });

  for (const [name, element] of Object.entries({ ...REPORTED, ...ACCEPTED })) {
    mkdirSync(dirname(join(directory, name)), { recursive: true });
    writeFileSync(join(directory, name), `export const Probe = () => (\n  ${element}\n);\n`);
  }

  const { error, stdout } = spawnSync(
    join(REPOSITORY_ROOT, "node_modules/.bin/biome"),
    ["lint", "--reporter=json", "--max-diagnostics=none", "."],
    { cwd: directory, encoding: "utf8", timeout: BIOME_TIMEOUT_MS },
  );

  if (error !== undefined) throw error;

  const errors = REPORT.parse(JSON.parse(stdout)).diagnostics.filter(
    ({ severity }) => severity === "error" || severity === "fatal",
  );
  reported = errors
    .filter(({ category }) => category === "plugin")
    .map(({ location }) => location?.path ?? "");
  otherErrors = errors.filter(({ category }) => category !== "plugin");
}, TIMEOUT_MS);

afterAll(() => {
  if (room !== undefined) rmSync(room, { force: true, recursive: true });
});

describe("no-space-in-japanese-text", () => {
  // ----- 異常系 -----
  it.each(Object.keys(REPORTED))("空きが出る文をエラーにする: %s", (name) => {
    expect(reported).toContain(name);
  });

  // ----- 正常系 -----
  it("どのファイルも、読めない所や別の誤りが無いまま検査する", () => {
    expect(otherErrors).toEqual([]);
  });

  it.each(Object.keys(ACCEPTED))("空きが正しい文と、JSX の文でない所は通す: %s", (name) => {
    expect(reported).not.toContain(name);
  });
});
