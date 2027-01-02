import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  it("窓の ID を持たない項目は、フォルダでも無視する", () => {
    const { root, marks } = workingTree();
    writeFileSync(path.join(marks, "note"), "");
    mkdirSync(path.join(marks, "w1-a copy"));

    expect(marksReader.listWindowIds(root)).toEqual(["w1-a"]);
  });

  it.each(["tmp", "tmp/closed-loop", "tmp/closed-loop/marks"])(
    "置き場までの %s が無ければ、窓を空にする",
    (missing) => {
      const { root } = workingTree();
      rmSync(path.join(root, missing), { recursive: true });

      expect(marksReader.listWindowIds(root)).toEqual([]);
    },
  );

  it("置き場がフォルダへのリンクでも、その先の窓を読む", () => {
    const { root, marks } = workingTree();
    const moved = path.join(root, "moved");
    renameSync(marks, moved);
    symlinkSync(moved, marks);
    writeFileSync(path.join(moved, "w1-a/openedAt"), "1\n");

    expect(marksReader.listWindowIds(root)).toEqual(["w1-a"]);
    expect(marksReader.readMark(root, "w1-a", "openedAt")).toBe("1\n");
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

  it("所見は時刻として解釈せず、上限を越えた記録は読み取れないとする", () => {
    const { root, marks } = workingTree();
    const file = path.join(marks, "w1-a/feedbackNote");
    writeFileSync(file, "kind: tooling\n");
    expect(marksReader.readMark(root, "w1-a", "feedbackNote")).toBe("kind: tooling\n");
    writeFileSync(file, "a".repeat(4097));
    expect(() => marksReader.readMark(root, "w1-a", "feedbackNote")).toThrow(RangeError);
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

  it.each(["tmp", "tmp/closed-loop", "tmp/closed-loop/marks"])(
    "置き場までの %s が、指す先の無いリンクかファイルなら、窓を空とせずに失敗とする",
    (name) => {
      const { root } = workingTree();
      const place = path.join(root, name);
      rmSync(place, { recursive: true });
      symlinkSync(path.join(root, "none"), place);
      expect(() => marksReader.listWindowIds(root)).toThrow();

      rmSync(place);
      writeFileSync(place, "");
      expect(() => marksReader.listWindowIds(root)).toThrow();
    },
  );

  it("作業ツリーのルートが無いかファイルなら、窓を空とせずに失敗とする", () => {
    const { root, mark } = workingTree();
    writeFileSync(mark, "1\n");

    expect(() => marksReader.listWindowIds(path.join(root, "none"))).toThrow();
    expect(() => marksReader.listWindowIds(mark)).toThrow(TypeError);
  });

  it("窓の ID を持つリンクとファイルを、窓として挙げ、読むと失敗とする", () => {
    const { root, marks, mark } = workingTree();
    writeFileSync(mark, "1\n");
    symlinkSync(path.join(marks, "w1-a"), path.join(marks, "w2-alias"));
    symlinkSync(path.join(root, "none"), path.join(marks, "w3-none"));
    writeFileSync(path.join(marks, "w4-file"), "");

    expect([...marksReader.listWindowIds(root)].sort()).toEqual([
      "w1-a",
      "w2-alias",
      "w3-none",
      "w4-file",
    ]);
    for (const id of ["w2-alias", "w3-none", "w4-file"]) {
      expect(() => marksReader.readMark(root, id, "openedAt")).toThrow(TypeError);
    }
  });

  it("挙げた後に消えた窓を、打刻の無い窓とせずに失敗とする", () => {
    const { root, marks } = workingTree();
    rmSync(path.join(marks, "w1-a"), { recursive: true });

    expect(() => marksReader.readMark(root, "w1-a", "openedAt")).toThrow();
  });
});
