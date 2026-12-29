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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ContainedPath } from "./contained-path";
import { PendingFiles } from "./pending-files";

let root: string;

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), "pending-files-")));
  mkdirSync(join(root, "real"));
  writeFileSync(join(root, "real/a"), "a");
  writeFileSync(join(root, "b"), "b");
  symlinkSync("real/a", join(root, "link"));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { force: true, recursive: true });
});

const follow = (name: string): ContainedPath => ContainedPath.follow(root, join(root, name));

describe("PendingFiles", () => {
  // ----- 正常系 -----
  it("write までファイルに書かず、変わったものだけを書く", () => {
    const files = new PendingFiles();
    const write = vi.spyOn(ContainedPath.prototype, "write");
    files.replace(follow("b"), files.read(follow("b")));
    files.replace(follow("real/a"), `${files.read(follow("real/a"))}1`);

    expect(readFileSync(join(root, "real/a"), "utf8")).toBe("a");
    files.write();

    expect(write.mock.calls).toEqual([["a1"]]);
    expect(readFileSync(join(root, "real/a"), "utf8")).toBe("a1");
    expect(files.changedPlaces()).toEqual([join(root, "real/a")]);
  });

  it("同じファイルを指すパスは、変更を重ねて 1 度だけ書き、どのパスも挙げる", () => {
    const files = new PendingFiles();
    const write = vi.spyOn(ContainedPath.prototype, "write");
    files.replace(follow("link"), `${files.read(follow("link"))}1`);
    files.replace(follow("real/a"), `${files.read(follow("real/a"))}2`);
    files.write();

    expect(write.mock.calls).toEqual([["a12"]]);
    expect(files.changedPlaces()).toEqual([join(root, "link"), join(root, "real/a")]);
  });

  it("先に読まずに差し替えたファイルも、変わったものに挙げて書く", () => {
    const files = new PendingFiles();
    files.replace(follow("b"), "c");
    files.write();

    expect(files.changedPlaces()).toEqual([join(root, "b")]);
    expect(readFileSync(join(root, "b"), "utf8")).toBe("c");
  });

  it("変更を元へ戻したファイルは、変わったものに数えない", () => {
    const files = new PendingFiles();
    files.read(follow("b"));
    files.replace(follow("b"), "c");
    files.replace(follow("b"), "b");

    expect(files.changedPlaces()).toEqual([]);
  });

  // ----- 異常系 -----
  it("読めないファイルを、空の内容と見ずに投げる", () => {
    expect(() => new PendingFiles().read(follow("none"))).toThrow("ENOENT");
  });
});
