import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ContainedPath } from "./contained-path";

let base: string;
let root: string;

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "contained-")));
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

const follow = (name: string): ContainedPath => ContainedPath.follow(root, join(root, name));

describe("ContainedPath", () => {
  // ----- 正常系 -----
  it("置かれているパスと種類、リンクかどうかを返す", () => {
    link("to-file", "file");
    link("to-dir", "dir");
    execFileSync("mkfifo", [join(root, "pipe")]);
    const kinds = ["file", "to-file", "dir", "to-dir", "pipe", "none"].map((name) => {
      const { place, kind, isLink } = follow(name);

      return [place, kind, isLink];
    });

    expect(kinds).toEqual([
      [join(root, "file"), "file", false],
      [join(root, "to-file"), "file", true],
      [join(root, "dir"), "directory", false],
      [join(root, "to-dir"), "directory", true],
      [join(root, "pipe"), "other", false],
      [join(root, "none"), "absent", false],
    ]);
  });

  it("同じ行き先を指すパスは、同じ identity を持つ", () => {
    link("a", "file");

    expect(follow("a").identity).toBe(follow("file").identity);
    expect(follow("a").identity).not.toBe(follow("dir").identity);
  });

  it("リンクを残したまま、行き先を読み書きする", () => {
    const place = link("a", "file");
    const file = follow("a");

    expect(file.read()).toBe("中");
    file.write("新");

    expect(readFileSync(join(root, "file"), "utf8")).toBe("新");
    expect(ContainedPath.follow(root, place).isLink).toBe(true);
  });

  it("確かめた後にリンクが付け替わっても、確かめた行き先に書く", () => {
    const place = link("a", "file");
    const file = follow("a");
    rmSync(place);
    symlinkSync("../repo-next/file", place);

    file.write("新");

    expect(readFileSync(join(base, "repo-next/file"), "utf8")).toBe("外");
    expect(readFileSync(join(root, "file"), "utf8")).toBe("新");
  });

  it("何も置かれていない場所には、読み取り専用でない一般的な権限で作る", () => {
    link("to-dir", "dir");

    follow("to-dir/new").write("新");

    expect(readFileSync(join(root, "dir/new"), "utf8")).toBe("新");
    expect(statSync(join(root, "dir/new")).mode & 0o733).toBe(0o600);
  });

  it("途中のリンクの後の .. を、読み書きと同じ場所へたどる", () => {
    mkdirSync(join(root, "dir/deep"));
    writeFileSync(join(root, "dir/file"), "奥");
    link("up", "dir/deep");
    link("a", "up/../file");

    expect(follow("a").identity).toBe(join(root, "dir/file"));
    expect(follow("a").read()).toBe("奥");
  });

  it("ルートがリンクでも、中のファイルを中と見る", () => {
    const linked = join(base, "linked");
    symlinkSync(root, linked);

    expect(ContainedPath.follow(linked, join(linked, "file")).read()).toBe("中");
  });

  it("直下の名前を並べ、名前からパスをたどる", () => {
    writeFileSync(join(root, "dir/a"), "a");
    link("to-dir", "dir");

    expect(follow("to-dir").names()).toEqual(["a"]);
    expect(follow("to-dir").child("a").place).toBe(join(root, "to-dir/a"));
    expect(follow("to-dir").child("a").read()).toBe("a");
  });

  it("何も置かれていなければ、直下の名前は空になる", () => {
    expect(follow("none").names()).toEqual([]);
    expect(follow("none").child("deep").kind).toBe("absent");
  });

  // ----- 異常系 -----
  it("末尾に / が付いていても、リンクの行き先を確かめる", () => {
    link("in", "dir");
    link("out", "../repo-next");

    expect(ContainedPath.follow(root, `${root}/in/`)).toMatchObject({ isLink: true });
    expect(ContainedPath.follow(root, `${root}/in/`).identity).toBe(join(root, "dir"));
    expect(() => ContainedPath.follow(root, `${root}/out//`)).toThrow(
      "リポジトリの外を指しています",
    );
  });

  it.each(["none/../out/file", "none/../../repo-next/new", "dir/../file", "dir/.."])(
    ".. を含むパス %s を、行き先を問わず落とす",
    (name) => {
      link("out", "../repo-next");

      expect(() => ContainedPath.follow(root, `${root}/${name}`)).toThrow(
        `${root}/${name}: パスに .. を含めないでください`,
      );
      expect(() => follow("dir").child(`../${name}`)).toThrow("パスに .. を含めないでください");
    },
  );

  it("名前の一部が .. のパスは落とさない", () => {
    expect(follow("a..b").kind).toBe("absent");
  });

  it("確かめた後に、ファイルそのものがリンクへ置き換わったら、読みも書きもしない", () => {
    const file = follow("file");
    rmSync(join(root, "file"));
    link("file", "../repo-next/file");

    expect(() => file.read()).toThrow("ELOOP");
    expect(() => file.write("新")).toThrow("ELOOP");
    expect(readFileSync(join(base, "repo-next/file"), "utf8")).toBe("外");
  });

  it("確かめた後に、無かった場所へリンクが置かれたら、書かない", () => {
    const file = follow("new");
    link("new", "../repo-next/file");

    expect(() => file.write("新")).toThrow("EEXIST");
    expect(readFileSync(join(base, "repo-next/file"), "utf8")).toBe("外");
  });

  it("確かめずに作った値では、読み書きも作成もできない", () => {
    const forged: ContainedPath = Object.create(ContainedPath.prototype);

    expect(() => forged.read()).toThrow(TypeError);
    expect(() => forged.write("x")).toThrow(TypeError);
    expect(() => Reflect.construct(ContainedPath, [undefined, root, {}])).toThrow(
      "確かめていないパスは使えません",
    );
  });

  it.each([
    ["切れたリンク", "none", "a"],
    ["輪になったリンク", "a", "a"],
    ["切れたリンクの先", "none", "a/b"],
    ["輪になったリンクの先", "a", "a/b"],
  ])("%sを、場所を添えて落とす", (_, target, name) => {
    link("a", target);

    expect(() => follow(name)).toThrow(/\/repo\/a(?:\/b)?: リンクの先をたどれません/);
  });

  it.each([
    ["ファイル", "../repo-next/file"],
    ["名前の先頭がリポジトリと同じディレクトリ", "../repo-next"],
    ["途中のリンクを通る場所", "out/../file"],
  ])("リポジトリの外の%sを指すリンクを、場所を添えて落とす", (_, target) => {
    link("out", "../repo-next/deep");
    const place = link("a", target);

    expect(() => follow("a")).toThrow(`${place}: リポジトリの外を指しています`);
  });

  it.each(["file", "none"])("リポジトリの外のディレクトリを通る %s も落とす", (name) => {
    link("out", "../repo-next");

    expect(() => follow(`out/${name}`)).toThrow("リポジトリの外を指しています");
  });

  it("ファイルの直下の名前は並べられない", () => {
    expect(() => follow("file").names()).toThrow("ENOTDIR");
  });
});
