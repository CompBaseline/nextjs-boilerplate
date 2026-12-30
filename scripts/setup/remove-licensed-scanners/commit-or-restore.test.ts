import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { commitOrRestore } from "./commit-or-restore";

let root: string;

function git(...args: readonly string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function write(name: string, content: string): void {
  writeFileSync(join(root, name), content);
}

beforeEach(() => {
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  root = mkdtempSync(join(tmpdir(), "commit-or-restore's "));
  git("init", "--quiet");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  write("keep.md", "前\n");
  write("gone.yaml", "前\n");
  git("add", "keep.md", "gone.yaml");
  git("commit", "--quiet", "-m", "はじめ");
});

afterEach(() => {
  rmSync(root, { recursive: true });
  vi.unstubAllEnvs();
});

describe("commitOrRestore", () => {
  // ----- 正常系 -----
  it("書き換えと削除を 1 つのコミットに記録し、もう無いパスは飛ばす", () => {
    commitOrRestore(root, ["keep.md", "gone.yaml", "absent.yaml"], "撤去する", () => {
      write("keep.md", "後\n");
      rmSync(join(root, "gone.yaml"));
    });

    expect(git("log", "--format=%s")).toBe("撤去する\nはじめ");
    expect(git("show", "--format=", "--name-status", "HEAD")).toBe("D\tgone.yaml\nM\tkeep.md");
    expect(git("status", "--porcelain")).toBe("");
  });

  // ----- 異常系 -----
  it("書き換えの途中で失敗したら、消したファイルも戻し、原因と戻したことを伝える", () => {
    expect(() =>
      commitOrRestore(root, ["keep.md", "gone.yaml", "absent.yaml"], "撤去する", () => {
        write("keep.md", "後\n");
        rmSync(join(root, "gone.yaml"));
        throw new Error("文書が動いています");
      }),
    ).toThrow("文書が動いています\n書き換えは元へ戻しました。");

    expect(readFileSync(join(root, "keep.md"), "utf8")).toBe("前\n");
    expect(existsSync(join(root, "gone.yaml"))).toBe(true);
    expect(git("status", "--porcelain")).toBe("");
  });

  it("コミットだけが失敗したら、先のコミットを残し、index と作業ツリーの両方を戻す", () => {
    commitOrRestore(root, ["gone.yaml"], "1 つ目", () => rmSync(join(root, "gone.yaml")));

    expect(() => commitOrRestore(root, ["keep.md"], "", () => write("keep.md", "後\n"))).toThrow(
      "書き換えは元へ戻しました。",
    );

    expect(git("log", "--format=%s")).toBe("1 つ目\nはじめ");
    expect(readFileSync(join(root, "keep.md"), "utf8")).toBe("前\n");
    expect(git("status", "--porcelain")).toBe("");
  });

  it("元へ戻せなければ、2 つの原因を伝え、出した戻し方はどこからでもそのまま打てる", () => {
    let message = "";

    try {
      commitOrRestore(root, ["keep.md"], "撤去する", () => {
        write("keep.md", "後\n");
        write(".git/index.lock", "");
        throw new Error("文書が動いています");
      });
    } catch (error) {
      message = String(error);
    }

    expect(message).toContain("文書が動いています");
    expect(message).toMatch(/書き換えを元へ戻せませんでした: .*index\.lock/);
    expect(readFileSync(join(root, "keep.md"), "utf8")).toBe("後\n");

    rmSync(join(root, ".git/index.lock"));
    execFileSync("sh", ["-c", message.slice(message.indexOf("git -C "))], { cwd: tmpdir() });

    expect(readFileSync(join(root, "keep.md"), "utf8")).toBe("前\n");
  });
});
