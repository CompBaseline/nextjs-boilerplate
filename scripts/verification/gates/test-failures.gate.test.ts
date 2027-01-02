import { spawnSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const REPOSITORY = resolve(import.meta.dirname, "../../..");

const TIMEOUT_MS = 60_000;

const PASSED_REPORT = JSON.stringify({ numTotalTests: 3, success: true, testResults: [] });
const SHORT_LCOV = "SF:src/a.ts\nDA:4,0\nend_of_record\n";

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "test-failures-"));
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "pnpm"),
    `#!/bin/sh\nshift 2\nscript=$1\nshift\nexec "${REPOSITORY}/node_modules/.bin/tsx" "${REPOSITORY}/$script" "$@"\n`,
  );
  chmodSync(join(bin, "pnpm"), 0o755);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function place(path: string, content: string) {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), content);
}

function testFailures(recipe: readonly string[]) {
  place("report.json", PASSED_REPORT);
  place("short.info", SHORT_LCOV);
  place(
    "Makefile",
    [
      `include ${REPOSITORY}/.makefiles/testing/test.mk`,
      "stub:",
      ...recipe.map((line) => `\t@${line}`),
      "",
    ].join("\n"),
  );
  const outputFile = openSync(join(root, "output.txt"), "w+");
  const result = spawnSync("make", ["--no-print-directory", "test-failures", "TEST_RUN=stub"], {
    cwd: root,
    env: {
      ...process.env,
      MAKEFLAGS: "",
      MAKELEVEL: "0",
      PATH: `${join(root, "bin")}${delimiter}${process.env["PATH"]}`,
    },
    stdio: ["ignore", outputFile, "ignore"],
    timeout: TIMEOUT_MS / 2,
  });
  const body = Buffer.alloc(fstatSync(outputFile).size);
  readSync(outputFile, body, 0, body.length, 0);
  closeSync(outputFile);
  if (result.error) throw result.error;

  return { status: result.status, body: body.toString("utf8") };
}

const WRITES_REPORT = "cp report.json $(TEST_REPORT_JSON)";
const WRITES_LCOV = "mkdir -p coverage; cp short.info $(TEST_LCOV)";

describe("make test-failures", () => {
  // ----- 正常系 -----
  it(
    "実行が成功したら、全件通ったと述べて成功で終わる",
    () => {
      const result = testFailures([WRITES_REPORT, WRITES_LCOV]);

      expect(result.body).toBe("全 3 件のテストが通りました。\n");
      expect(result.status).toBe(0);
    },
    TIMEOUT_MS,
  );

  // ----- 異常系 -----
  it(
    "カバレッジが足りずに落ちたら、足りない行と記録の末尾を述べて失敗で終わる",
    () => {
      const result = testFailures([WRITES_REPORT, WRITES_LCOV, "echo 最後の行; exit 1"]);

      expect(result.body).toContain("- `src/a.ts`: 通っていない行 4");
      expect(result.body).toContain("最後の行");
      expect(result.status).not.toBe(0);
    },
    TIMEOUT_MS,
  );

  it(
    "記録を書く前に落ちたら、前の実行の記録を読まない",
    () => {
      place("tmp/test-report.json", PASSED_REPORT);
      place("coverage/lcov.info", SHORT_LCOV);

      const result = testFailures(["exit 1"]);

      expect(result.body).toContain("JSON レポート");
      expect(result.body).toContain("がありません");
      expect(result.body).not.toContain("src/a.ts");
      expect(result.status).not.toBe(0);
    },
    TIMEOUT_MS,
  );
});
