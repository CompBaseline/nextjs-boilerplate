import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { followInside } from "./followed-file";

let base: string;
let root: string;

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "followed-file-")));
  root = join(base, "repo");
  mkdirSync(join(root, "dir"), { recursive: true });
  mkdirSync(join(base, "repo-next/deep"), { recursive: true });
  writeFileSync(join(root, "file"), "中");
  writeFileSync(join(base, "repo-next/file"), "外");
});

afterEach(() => {
  rmSync(base, { force: true, recursive: true });
});

/** リポジトリの中へリンクを置き、そのパスを返す。 */
function link(name: string, target: string): string {
  const place = join(root, name);
  symlinkSync(target, place);

  return place;
}

describe("followInside", () => {
  // ----- 正常系 -----
  it("リンクをたどった先のパスと種類を返す", () => {
    const file = { path: join(root, "file"), isFile: true, isDirectory: false };

    expect(followInside(root, join(root, "file"))).toEqual(file);
    expect(followInside(root, link("a", "file"))).toEqual(file);
    expect(followInside(root, link("b", "dir"))).toEqual({
      path: join(root, "dir"),
      isFile: false,
      isDirectory: true,
    });
  });

  it("ルートがリンクでも、中のファイルを中と見る", () => {
    const linked = join(base, "linked");
    symlinkSync(root, linked);

    expect(followInside(linked, join(linked, "file"))?.path).toBe(join(root, "file"));
  });

  it("途中のリンクの後の .. を、読み書きと同じ場所へたどる", () => {
    mkdirSync(join(root, "dir/deep"));
    writeFileSync(join(root, "dir/file"), "奥");
    link("up", "dir/deep");

    const followed = followInside(root, link("a", "up/../file"));

    expect(followed?.path).toBe(join(root, "dir/file"));
    expect(readFileSync(join(root, "a"), "utf8")).toBe("奥");
  });

  it("何も置かれていなければ undefined を返す", () => {
    expect(followInside(root, join(root, "none"))).toBeUndefined();
  });

  // ----- 異常系 -----
  it.each([
    ["切れたリンク", "none"],
    ["輪になったリンク", "a"],
  ])("%sを、場所を添えて落とす", (_, target) => {
    const place = link("a", target);

    expect(() => followInside(root, place)).toThrow(`${place}: リンクの先をたどれません`);
  });

  it.each([
    ["ファイル", "../repo-next/file"],
    ["ディレクトリ", "../repo-next"],
    ["途中のリンクを通る場所", "out/../file"],
  ])("リポジトリの外の%sを指すリンクを、場所を添えて落とす", (_, target) => {
    link("out", "../repo-next/deep");
    const place = link("a", target);

    expect(() => followInside(root, place)).toThrow(`${place}: リンクの先がリポジトリの外`);
  });

  it("リポジトリの外のディレクトリを通るファイルも落とす", () => {
    link("out", "../repo-next");

    expect(() => followInside(root, join(root, "out/file"))).toThrow("リンクの先がリポジトリの外");
  });
});
