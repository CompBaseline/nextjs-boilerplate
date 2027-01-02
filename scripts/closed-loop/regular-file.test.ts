import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { hasEntry, readRegularFile } from "./regular-file";

function temporary(): string {
  const root = mkdtempSync(path.join(tmpdir(), "regular-file-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));

  return root;
}

describe("readRegularFile", () => {
  // ----- 正常系 -----
  it("ふつうのファイルと、それを指すリンクの内容を読む", () => {
    const root = temporary();
    const file = path.join(root, "file");
    writeFileSync(file, "内容\n");
    symlinkSync(file, path.join(root, "link"));

    expect(readRegularFile(file)).toBe("内容\n");
    expect(readRegularFile(path.join(root, "link"))).toBe("内容\n");
  });

  // ----- 異常系 -----
  it("書き手のいない名前付きパイプを、待たずに失敗とする", () => {
    const pipe = path.join(temporary(), "pipe");
    execFileSync("mkfifo", [pipe]);
    const source = JSON.stringify(path.join(import.meta.dirname, "regular-file.ts"));
    const script = `import(${source}).then(({ readRegularFile }) => {
      try { readRegularFile(process.argv[1]); } catch (error) { console.log(error.name); }
    });`;
    const name = execFileSync(process.execPath, ["--import", "tsx", "-e", script, pipe], {
      encoding: "utf8",
      timeout: 10_000,
    });

    expect(name.trim()).toBe("TypeError");
    expect(() => readRegularFile(pipe)).toThrow(TypeError);
  }, 15_000);

  it("フォルダを失敗とし、無いファイルは無いと分かる失敗にする", () => {
    const root = temporary();

    expect(() => readRegularFile(root)).toThrow(TypeError);
    expect(() => readRegularFile(path.join(root, "none"))).toThrow(
      expect.objectContaining({ code: "ENOENT" }),
    );
  });

  it("サイズ上限のある読み取りでは上限超過とリンクを拒む", () => {
    const root = temporary();
    const file = path.join(root, "file");
    const link = path.join(root, "link");
    writeFileSync(file, "内容");
    symlinkSync(file, link);

    expect(readRegularFile(file, 6)).toBe("内容");
    expect(() => readRegularFile(file, 5)).toThrow(RangeError);
    expect(() => readRegularFile(link, 6)).toThrow();
  });
});

describe("hasEntry", () => {
  // ----- 正常系 -----
  it("ファイルにも、指す先の無いリンクにも真を返し、何も無ければ偽を返す", () => {
    const root = temporary();
    writeFileSync(path.join(root, "file"), "");
    symlinkSync(path.join(root, "none"), path.join(root, "link"));

    expect(["file", "link", "none"].map((name) => hasEntry(path.join(root, name)))).toEqual([
      true,
      true,
      false,
    ]);
  });
});
