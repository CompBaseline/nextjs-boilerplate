import { execFile } from "node:child_process";
import { text } from "node:stream/consumers";
import { promisify } from "node:util";
import { apiReader, listed } from "../../lib/actions-runs.js";
import { errorMessage } from "../../lib/error-message.js";
import { compareUsage, readInput } from "./report.js";

const run = promisify(execFile);

/**
 * 標準入力で指定した PR head を GitHub から読み、集計結果を標準出力へ書く。
 * @throws 入力や GitHub の答えを読めないとき
 */
async function main(): Promise<void> {
  if (process.argv.length !== 2 || process.stdin.isTTY) {
    throw new Error("使い方: pnpm exec tsx scripts/maintenance/ci-usage < tmp/ci-usage-input.json");
  }
  const input = readInput(JSON.parse(await text(process.stdin)));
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
