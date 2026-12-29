import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { actionDefinitions } from "./action-definitions";

let base: string;
let root: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "action-definitions-"));
  root = join(base, "repo");
  mkdirSync(root);
});

afterEach(() => {
  rmSync(base, { force: true, recursive: true });
});

/** リポジトリ相対のパスへ空のファイルを置く。 */
function place(path: string): void {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), "");
}

/** リポジトリ相対のパスへリンクを置く。 */
function link(path: string, target: string): void {
  mkdirSync(join(root, path, ".."), { recursive: true });
  symlinkSync(target, join(root, path));
}

const found = (): string[] =>
  actionDefinitions(root)
    .map((file) => file.place.slice(root.length + 1))
    .sort();

describe("actionDefinitions", () => {
  // ----- 正常系 -----
  it("workflow と、入れ子を含む composite action の定義を集める", () => {
    place(".github/workflows/a.yaml");
    place(".github/workflows/b.yml");
    place(".github/workflows/.yml");
    place(".github/workflows/.yaml");
    place(".github/actions/setup/action.yml");
    place(".github/actions/group/notify/action.yaml");

    expect(found()).toEqual([
      ".github/actions/group/notify/action.yaml",
      ".github/actions/setup/action.yml",
      ".github/workflows/.yaml",
      ".github/workflows/.yml",
      ".github/workflows/a.yaml",
      ".github/workflows/b.yml",
    ]);
  });

  it("定義の名前が付いていても、ファイルでなければ集めない", () => {
    place(".github/workflows/a.yaml");
    execFileSync("mkfifo", [join(root, ".github/workflows/b.yaml")]);

    expect(found()).toEqual([".github/workflows/a.yaml"]);
  });

  it("定義でない名前と、定義の名前が付いたディレクトリを集めない", () => {
    place(".github/workflows/README.md");
    place(".github/workflows/nested.yaml/a.yaml");
    place(".github/actions/setup/config.yml");

    expect(found()).toEqual([]);
  });

  it("ディレクトリが無ければ空を返す", () => {
    expect(found()).toEqual([]);
  });

  it.each([
    [".github", [".github/actions/setup/action.yml", ".github/workflows/a.yaml"]],
    [".github/workflows", [".github/workflows/a.yaml"]],
    [".github/actions", [".github/actions/setup/action.yml"]],
  ])("%s がリポジトリの中を指すリンクなら、たどって集める", (path, expected) => {
    place("real/workflows/a.yaml");
    place("real/actions/setup/action.yml");
    link(path, join(root, path.replace(".github", "real")));

    expect(found()).toEqual(expected);
  });

  // ----- 異常系 -----
  it.each([".github", ".github/workflows", ".github/actions"])(
    "%s がリポジトリの外を指すリンクなら落とす",
    (path) => {
      mkdirSync(join(base, "outside/workflows"), { recursive: true });
      link(path, join(base, "outside"));

      expect(() => found()).toThrow("リポジトリの外を指しています");
    },
  );

  it.each([
    [".github/workflows/a.yaml", "real/action.yml"],
    [".github/workflows/README.md", "real/action.yml"],
    [".github/workflows/nested", "real"],
    [".github/workflows/nested/a.yaml", "real/action.yml"],
    [".github/actions/setup", "real"],
    [".github/actions/setup/action.yml", "real/action.yml"],
    [".github/actions/setup/config.yml", "real/action.yml"],
  ])("リンクで置かれた %s を、場所を添えて落とす", (path, target) => {
    place("real/action.yml");
    link(path, join(root, target));

    expect(() => found()).toThrow(`${join(root, path)}: ここにはリンクを置けません`);
  });

  it(".github が外を指すなら、その中のリンクがリポジトリの中へ戻っていても落とす", () => {
    place("real/a.yaml");
    mkdirSync(join(base, "outside"));
    symlinkSync(join(root, "real"), join(base, "outside/workflows"));
    link(".github", join(base, "outside"));

    expect(() => found()).toThrow(`${join(root, ".github")}: リポジトリの外を指しています`);
  });

  it("中に切れたリンクがあれば落とす", () => {
    link(".github/workflows/a.yaml", "none");

    expect(() => found()).toThrow("リンクの先をたどれません");
  });
});
