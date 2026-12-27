import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { marksReader } from "./marks-reader";

function workingTree() {
  const root = mkdtempSync(path.join(tmpdir(), "marks-reader-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const marks = path.join(root, "tmp/closed-loop/marks");
  mkdirSync(path.join(marks, "w1-a"), { recursive: true });

  return { root, marks, mark: path.join(marks, "w1-a/openedAt") };
}

describe("marksReader", () => {
  // ----- 正常系 -----
  it("置き場にあるフォルダだけを窓とする", () => {
    const { root, marks } = workingTree();
    writeFileSync(path.join(marks, "note"), "");

    expect(marksReader.listWindowIds(root)).toEqual(["w1-a"]);
  });

  it("置き場が無ければ、窓を空にする", () => {
    expect(marksReader.listWindowIds(path.join(workingTree().root, "none"))).toEqual([]);
  });

  it("打刻の内容を読み、無い打刻は無いと答える", () => {
    const { root, mark } = workingTree();
    writeFileSync(mark, "1\n読めない行\n");

    expect(marksReader.readMark(root, "w1-a", "openedAt")).toBe("1\n読めない行\n");
    expect(marksReader.readMark(root, "w1-a", "closedAt")).toBeNull();
  });

  it("時刻を書かない記録は、時刻が無くても読む", () => {
    const { root, marks } = workingTree();
    writeFileSync(path.join(marks, "w1-a/claude"), "session\n");

    expect(marksReader.readMark(root, "w1-a", "claude")).toBe("session\n");
  });

  // ----- 異常系 -----
  it.each(["", "時刻ではない\n"])("時刻を 1 つも読めない打刻「%s」を、失敗とする", (contents) => {
    const { root, mark } = workingTree();
    writeFileSync(mark, contents);

    expect(() => marksReader.readMark(root, "w1-a", "openedAt")).toThrow(TypeError);
  });

  it("指す先の無いリンクとフォルダを、無い打刻とせずに失敗とする", () => {
    const { root, marks, mark } = workingTree();
    symlinkSync(path.join(root, "none"), mark);
    mkdirSync(path.join(marks, "w1-a/closedAt"));

    expect(() => marksReader.readMark(root, "w1-a", "openedAt")).toThrow();
    expect(() => marksReader.readMark(root, "w1-a", "closedAt")).toThrow(TypeError);
  });
});
