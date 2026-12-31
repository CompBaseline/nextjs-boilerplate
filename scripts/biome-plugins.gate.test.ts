import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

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

const REPOSITORY_ROOT = resolve(import.meta.dirname, "..");

// biome を別のプロセスで起動するため、既定の 5 秒では足りない。
const TIMEOUT_MS = 60_000;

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
  "break-between-kana.tsx": "<p>\n    本文の途中で\n    折れる\n  </p>",
  "break-between-brackets.tsx": "<p>\n    「かっこ」\n    （全角）\n  </p>",
  "space-after-comma.tsx": "<p>本文で、 内容そのもの</p>",
  "space-after-period.tsx": "<p>\n    前後に 3\n    行を残す。 この段落\n  </p>",
} as const;

const ACCEPTED = {
  "attribute.tsx": '<p title="本文の途中で\n    折れる">本文</p>',
  "break-beside-latin.tsx": "<p>\n    段落は 1\n    行だけ、Server Action\n    を押す\n  </p>",
  "break-beside-tag.tsx": "<p>\n    本文\n    <b>太字</b>\n    続き\n    {1}\n    後\n  </p>",
  "comment.tsx": "<p>\n    {/* 本文で、 内容\n    続き */}\n  </p>",
  "dash.tsx": "<p>\n    本文 ——\n    続き\n  </p>",
  "explicit-space.tsx": '<p>\n    本文{" "}\n    続き\n  </p>',
  "joined.tsx": "<p>本文で、内容そのもの</p>",
  "person-name.tsx": "<p>山田 太郎</p>",
  "string.tsx": '<p>{"本文で、 内容"}</p>',
} as const;

let room: string;
let reported: readonly string[];

beforeAll(() => {
  room = mkdtempSync(join(tmpdir(), "biome-plugins-"));

  const config: object = JSON.parse(readFileSync(join(REPOSITORY_ROOT, "biome.json"), "utf8"));

  // 写した場所は git の管理下に無いため、git の無視の設定だけを外す。
  writeFileSync(join(room, "biome.json"), JSON.stringify({ ...config, vcs: { enabled: false } }));
  cpSync(join(REPOSITORY_ROOT, "biome-plugins"), join(room, "biome-plugins"), { recursive: true });
  mkdirSync(join(room, "src"));

  for (const [name, element] of Object.entries({ ...REPORTED, ...ACCEPTED })) {
    writeFileSync(join(room, "src", name), `export const Probe = () => (\n  ${element}\n);\n`);
  }

  const { stdout } = spawnSync(
    join(REPOSITORY_ROOT, "node_modules/.bin/biome"),
    ["lint", "--reporter=json", "--max-diagnostics=none", "src"],
    { cwd: room, encoding: "utf8" },
  );

  reported = REPORT.parse(JSON.parse(stdout))
    .diagnostics.filter(({ category, severity }) => category === "plugin" && severity === "error")
    .map(({ location }) => location?.path ?? "");
}, TIMEOUT_MS);

afterAll(() => {
  rmSync(room, { force: true, recursive: true });
});

describe("no-space-in-japanese-text", () => {
  // ----- 異常系 -----
  it.each(Object.keys(REPORTED))("空きが出る文をエラーにする: %s", (name) => {
    expect(reported).toContain(`src/${name}`);
  });

  // ----- 正常系 -----
  it.each(Object.keys(ACCEPTED))("空きが正しい文と、JSX の文でない所は通す: %s", (name) => {
    expect(reported).not.toContain(`src/${name}`);
  });
});
