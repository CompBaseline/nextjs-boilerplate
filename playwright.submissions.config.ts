import { defineConfig, devices } from "@playwright/test";

import { deviceFor, ENGINES } from "./e2e/lib/browsers";

// 成立を数える受け手へ繋いだ起動で、二重に成立しないことを検査する。詳細は e2e/README.md を参照。
const BASE_URL = process.env["E2E_BASE_URL"] ?? "http://127.0.0.1:3000"; // DevSkim: ignore DS162092

export default defineConfig({
  testDir: "./e2e/submissions",
  testMatch: "**/*.spec.ts",
  outputDir: "tmp/e2e/submissions-results",
  fullyParallel: true,
  workers: 4,
  timeout: 60_000,
  expect: { timeout: 20_000 },
  retries: 0,
  // 失敗の報告は JSON を読む（scripts/verification/test-report）。ログの末尾を切り出すと、
  // 何件のうち何件が落ちたかが本文から消える。
  reporter: [["list"], ["json", { outputFile: "tmp/e2e/submissions-report.json" }]],
  use: {
    baseURL: BASE_URL,
    timezoneId: "Asia/Tokyo",
    locale: "ja-JP",
    trace: "retain-on-failure",
  },
  projects: ENGINES.map((engine) => ({
    name: engine,
    // 画面ごとの照合が見るのは包み忘れで、エンジンによって変わらない。
    testIgnore: engine === ENGINES[0] ? [] : ["**/viewer-rows.spec.ts"],
    use: { ...devices[deviceFor(engine)] },
  })),
});
