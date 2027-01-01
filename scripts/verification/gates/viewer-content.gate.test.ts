import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

import { allowedRolesFor } from "../../../src/model/authz";
import { SESSION_ROLE } from "../../../src/model/session";
import {
  checkAudience,
  checkEntry,
  checkReceiver,
  type EntryAudience,
  isEntryFile,
  receivesActionResult,
  toEntryUrl,
} from "../../lib/viewer-content";
import { ALWAYS_ENCLOSED, RESULT_RECEIVERS, VIEWER_ENTRIES } from "../../lib/viewer-entries";

const REPOSITORY_ROOT = resolve(import.meta.dirname, "../../..");

const HOW_TO_FIX =
  "人の値を出す画面は `personalPage` か `personalSlot`（src/app/personal-page.tsx）で作り、" +
  "scripts/lib/viewer-entries.ts に分類を足してください。だれが見ても同じ画面なら、" +
  "`public` とその理由を足します。`public` にした画面が奥で人の値を読んでいないことは、" +
  "この検査では分かりません。";

const HOW_TO_RECHECK =
  "`useActionState` の結果を `useRefusedResultRecheck`（src/components/personal-content.tsx）へ渡してください。" +
  "応答を待たずに続けて送れる画面は、`useActionState` に渡す操作を `useRecheckOnRefusal` で包みます。" +
  "ほかの所が確かめるか、確かめなくてよいなら、scripts/lib/viewer-entries.ts の `RESULT_RECEIVERS` に足します。" +
  "Server Action を `…Action` でない名前で受け取り、直に呼ぶ所は、この検査では見つけられません。";

/** ディレクトリの下のファイルを、リポジトリの根からのパスで並べる。 */
function listFiles(...directory: readonly string[]): string[] {
  return readdirSync(join(REPOSITORY_ROOT, ...directory), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(REPOSITORY_ROOT, join(entry.parentPath, entry.name)).split(sep).join("/"),
    )
    .sort((a, b) => a.localeCompare(b));
}

function listEntries(): string[] {
  return listFiles("src", "app").filter(isEntryFile);
}

function readSource(path: string): string | null {
  const file = join(REPOSITORY_ROOT, path);

  return existsSync(file) ? readFileSync(file, "utf8") : null;
}

function audienceOf(path: string): EntryAudience {
  const roles = allowedRolesFor(toEntryUrl(path));
  if (roles === null) return "anyone";

  return roles.every((role) => role === SESSION_ROLE.admin) ? "admin" : "signed-in";
}

const declared = Object.entries(VIEWER_ENTRIES);

/** 入口がこの数以下なら、一覧を集め損ねている。 */
const MINIMUM_ENTRIES = 3;

describe("人の値を出す画面の区画", () => {
  it("src/app の入口を集められている", () => {
    expect(listEntries().length).toBeGreaterThan(MINIMUM_ENTRIES);
  });

  it("src/app の入口は、どれも分類してある", () => {
    const missing = listEntries().filter((path) => !Object.hasOwn(VIEWER_ENTRIES, path));

    expect(missing, HOW_TO_FIX).toEqual([]);
  });

  it("人の値を出す入口は、分類したとおりに区画へ入れている", () => {
    const problems = declared.flatMap(([path, rule]) =>
      checkEntry(path, rule, readSource).map((problem) => `${path}: ${problem}`),
    );

    expect(problems, HOW_TO_FIX).toEqual([]);
  });

  it("ログインした人だけが開ける入口を、だれが見ても同じ画面に分類していない", () => {
    const problems = declared.flatMap(([path, rule]) =>
      checkAudience(rule, audienceOf(path)).map((problem) => `${path}: ${problem}`),
    );

    expect(problems).toEqual([]);
  });

  it("だれでも開けるが人の値を出す入口は、区画へ入れる分類のままにしている", () => {
    expect(ALWAYS_ENCLOSED.filter((path) => VIEWER_ENTRIES[path]?.kind !== "enclosed")).toEqual([]);
  });
});

describe("送信がログインの理由で断られたときの確かめ", () => {
  const receivers = listFiles("src").filter((path) =>
    receivesActionResult(path, readSource(path) ?? ""),
  );

  it("送信の結果を受けるファイルを集められている", () => {
    expect(receivers).not.toEqual([]);
  });

  it("送信の結果を受けるファイルは、どれも、いまの人を確かめるか、確かめない理由を書いている", () => {
    const paths = new Set([...receivers, ...Object.keys(RESULT_RECEIVERS)]);
    const problems = [...paths].flatMap((path) =>
      checkReceiver(path, RESULT_RECEIVERS[path], readSource).map(
        (problem) => `${path}: ${problem}`,
      ),
    );

    expect(problems, HOW_TO_RECHECK).toEqual([]);
  });
});
