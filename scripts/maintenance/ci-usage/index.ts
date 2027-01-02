import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { apiReader, listed } from "../../lib/actions-runs.js";
import { errorMessage } from "../../lib/error-message.js";
import { compareUsage, readInput } from "./report.js";

const run = promisify(execFile);

/**
 * 入力ファイルの PR head を GitHub から読み、集計結果を標準出力へ書く。
 * @throws 入力ファイルや GitHub の答えを読めないとき
 */
async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file || process.argv.length !== 3) {
    throw new Error("使い方: pnpm exec tsx scripts/maintenance/ci-usage <計測対象の JSON>");
  }
  const input = readInput(JSON.parse(await readFile(file, "utf8")));
  const api = apiReader(async (args) => {
    const { stdout } = await run("gh", [...args], { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  }, input.repository);
  const root = `repos/${input.repository}/actions/runs`;
  const report = await compareUsage(input, {
    runs: (sha) => api.pages(`${root}?event=pull_request&head_sha=${sha}`),
    jobs: async (runId) =>
      listed(
        await api.pages(`${root}/${runId}/attempts/1/jobs?exclude_pull_requests=true`),
        "jobs",
      ),
  });
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error: unknown) => {
  console.error(errorMessage(error));
  process.exitCode = 1;
});
