import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { z } from "zod";

const { version } = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync("package.json", "utf8")));

function check(env: Readonly<Record<string, string>>, ...args: string[]) {
  const outside = ["PACKAGE_VERSION_REF", "REF", "MAKEFLAGS", "MFLAGS", "MAKELEVEL"];
  const inherited = Object.fromEntries(outside.map((name) => [name, undefined]));
  const { status, stdout, stderr } = spawnSync("make", ["version-stamp-check", ...args], {
    encoding: "utf8",
    env: { ...process.env, ...inherited, GITHUB_REF_NAME: "1/merge", ...env },
  });
  return { status, output: `${stdout}${stderr}` };
}

const MATCHING = `release/v${version}`;
const DIFFERENT = "release/v999.0.0";

describe("make version-stamp-check", () => {
  // --- 正常系 -------------------------------------------------------

  it("環境変数で渡した release branch の版と同じなら通す", () => {
    expect(check({ PACKAGE_VERSION_REF: MATCHING })).toEqual({
      status: 0,
      output: expect.stringContaining(`ブランチ名どおり ${version}`),
    });
  });

  it("branch の名前を make の式として展開しない", () => {
    const name = "feature/$(info expanded)$x";

    expect(check({ PACKAGE_VERSION_REF: name })).toEqual({
      status: 0,
      output: expect.stringContaining(name),
    });
  });

  it("引数の REF が一致すれば、環境変数が食い違っていても通す", () => {
    expect(check({ PACKAGE_VERSION_REF: DIFFERENT }, `REF=${MATCHING}`).status).toBe(0);
  });

  // --- 異常系 -------------------------------------------------------

  it.each([
    ["環境変数で渡した", { PACKAGE_VERSION_REF: DIFFERENT }, []],
    ["環境変数より先に見る引数の", { PACKAGE_VERSION_REF: MATCHING }, [`REF=${DIFFERENT}`]],
  ])("%s release branch の版と違えば落とす", (_name, env, args) => {
    expect(check(env, ...args)).toEqual({
      status: 2,
      output: expect.stringContaining("version がブランチ名と食い違っています"),
    });
  });
});
