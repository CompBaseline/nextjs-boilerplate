import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { IMPLEMENTATION_TASK_LABEL, REQUIRED_HEADINGS } from "./required-fields";

const ROOT = resolve(import.meta.dirname, "../..");
const complete = {
  number: 1,
  title: "何かを作る",
  body: REQUIRED_HEADINGS.map((heading) => `### ${heading}\n\n書いた`).join("\n\n"),
  labels: [{ name: IMPLEMENTATION_TASK_LABEL }],
};
const incomplete = { ...complete, number: 301, title: "後のページ", body: "本文だけ" };
const other = { ...complete, number: 2, labels: [], body: "本文だけ" };

let room: string;

/**
 * 決めたページを返す偽の `gh` を先に置いて、入口を起動する。
 *
 * @param pages - `gh` が標準出力へ出すページ
 * @param options - 入口に渡す引数と、`gh` の終了コード
 * @returns 入口の終了コードと出力、`gh` が受け取った引数
 */
function lint(
  pages: readonly unknown[],
  { args = [], exit = 0 }: { args?: readonly string[]; exit?: number } = {},
) {
  writeFileSync(join(room, "pages.json"), JSON.stringify(pages));
  writeFileSync(
    join(room, "gh"),
    `#!/bin/sh\nprintf '%s\\n' "$@" > '${room}/called'\ncat '${room}/pages.json'\nexit ${exit}\n`,
    { mode: 0o755 },
  );

  const { status, stdout, stderr } = spawnSync(
    join(ROOT, "node_modules/.bin/tsx"),
    [join(ROOT, "scripts/issue-field-lint"), ...args],
    {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 20_000,
      env: {
        ...process.env,
        NODE_ENV: "test" as const,
        PATH: `${room}:${process.env["PATH"]}`,
      },
    },
  );

  return {
    status,
    stdout,
    stderr,
    called: readFileSync(join(room, "called"), "utf8").trimEnd().split("\n"),
  };
}

beforeEach(() => {
  room = mkdtempSync(join(tmpdir(), "issue-field-lint-"));
});

afterEach(() => {
  rmSync(room, { recursive: true });
});

describe("issue-field-lint の入口", { timeout: 30_000 }, () => {
  // ----- 正常系 -----
  it("開いている issue を最後のページまで求め、検査した件数を出す", () => {
    const { status, stdout, called } = lint([[complete, other], [{ ...complete, number: 3 }]]);

    expect(status).toBe(0);
    expect(stdout).toContain("issue 3 件のうち実装タスク 2 件");
    expect(called).toEqual([
      "api",
      "repos/{owner}/{repo}/issues?state=open&per_page=100",
      "--paginate",
      "--slurp",
    ]);
  });

  it("--all なら、閉じた issue も求める", () => {
    expect(lint([[complete]], { args: ["--all"] }).called).toContain(
      "repos/{owner}/{repo}/issues?state=all&per_page=100",
    );
  });

  // ----- 異常系 -----
  it("後のページの issue に欠けがあれば、名指しして 1 で終わる", () => {
    const { status, stderr } = lint([[complete], [other], [incomplete]]);

    expect(status).toBe(1);
    expect(stderr).toContain("issue 3 件のうち実装タスク 2 件");
    expect(stderr).toContain("#301 後のページ");
  });

  it("途中のページで gh が失敗すれば、読めた分に欠けが無くても 2 で終わる", () => {
    const { status, stdout, stderr } = lint([[complete]], { exit: 1 });

    expect(status).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toContain("最後まで読めませんでした");
  });

  it("gh が 0 で終わっても、応答が一覧の形でなければ 2 で終わる", () => {
    const { status, stdout, stderr } = lint([{ message: "Not Found" }]);

    expect(status).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toContain("最後まで読めませんでした");
  });
});
