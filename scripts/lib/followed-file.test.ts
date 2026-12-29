import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { followedStats, isFileInside } from "./followed-file";

let base: string;
let root: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "followed-file-"));
  root = join(base, "repo");
  mkdirSync(join(root, "dir"), { recursive: true });
  writeFileSync(join(root, "file"), "");
  writeFileSync(join(base, "outside"), "");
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

describe("followedStats", () => {
  // ----- 正常系 -----
  it("リンクをたどった先の種類を返す", () => {
    expect(followedStats(link("a", "file"))?.isFile()).toBe(true);
    expect(followedStats(link("b", "dir"))?.isDirectory()).toBe(true);
  });

  it("何も置かれていなければ undefined を返す", () => {
    expect(followedStats(join(root, "none"))).toBeUndefined();
  });

  // ----- 異常系 -----
  it.each([
    ["切れたリンク", "none"],
    ["輪になったリンク", "a"],
  ])("%sを、場所を添えて落とす", (_, target) => {
    const place = link("a", target);

    expect(() => followedStats(place)).toThrow(`${place}: リンクの先をたどれません`);
  });
});

describe("isFileInside", () => {
  // ----- 正常系 -----
  it("リポジトリの中のファイルと、それを指すリンクを真にする", () => {
    expect(isFileInside(root, join(root, "file"))).toBe(true);
    expect(isFileInside(root, link("a", "file"))).toBe(true);
  });

  it("ルートがリンクでも、中のファイルを中と見る", () => {
    const linked = join(base, "linked");
    symlinkSync(root, linked);

    expect(isFileInside(linked, join(linked, "file"))).toBe(true);
  });

  it("ディレクトリと、何も置かれていない場所を偽にする", () => {
    expect(isFileInside(root, join(root, "dir"))).toBe(false);
    expect(isFileInside(root, join(root, "none"))).toBe(false);
  });

  // ----- 異常系 -----
  it("リポジトリの外のファイルを指すリンクを、場所を添えて落とす", () => {
    const place = link("a", join(base, "outside"));

    expect(() => isFileInside(root, place)).toThrow(`${place}: リンクの先がリポジトリの外`);
  });

  it("リポジトリの外のディレクトリを通るファイルも落とす", () => {
    link("up", base);

    expect(() => isFileInside(root, join(root, "up", "outside"))).toThrow(
      "リンクの先がリポジトリの外",
    );
  });
});
