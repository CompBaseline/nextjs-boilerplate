import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/**
 * 被せる面の下地が、どの部品からも同じ版で使われているかを見るゲート。
 *
 * @remarks
 * drawer と dialog は別の package から同じ下地を引く。版が分かれても型も画面も壊れず、重ねて開いたときの
 * 焦点と閉じ方だけが崩れる。同じ版でも、peer の組が違えば別の実体になる。
 */

const LOCKFILE_PATH = resolve(import.meta.dirname, "../../..", "pnpm-lock.yaml");

const GUIDE =
  "pnpm-workspace.yaml の overrides にある @radix-ui/react-dialog の版を、radix-ui が使う版に合わせてください";

/**
 * lockfile に載っている、package の実体を集める。
 *
 * @param name - package の名前
 * @returns 載っている実体。版と peer の組
 */
function instancesOf(name: string): string[] {
  const { snapshots }: { snapshots: Record<string, unknown> } = parse(
    readFileSync(LOCKFILE_PATH, "utf8"),
  );

  return Object.keys(snapshots)
    .filter((key) => key.startsWith(`${name}@`))
    .map((key) => key.slice(name.length + 1));
}

describe("被せる面の下地の版", () => {
  // ----- 正常系 -----
  it.each([
    "@radix-ui/react-dialog",
    "@radix-ui/react-dismissable-layer",
    "@radix-ui/react-focus-scope",
  ])("%s の実体が 1 つだけである", (name) => {
    expect(instancesOf(name), GUIDE).toEqual([expect.any(String)]);
  });
});
