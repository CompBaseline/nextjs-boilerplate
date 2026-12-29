import { spawn } from "node:child_process";

import { loadEnvironment } from "../../src/config/load-environment";
import { errorMessage } from "../lib/error-message";
import { exitCodeOf, openMockApi, servesMockApi } from "./build";

/**
 * 取得先を用意してから `next build` を回す。`pnpm build` の入口。
 *
 * @remarks
 * `APP_API_MODE=mock` のときに取得先を HTTP で立てる理由は
 * [mocks の README](../../mocks/README.md) が持つ。
 */
async function main(): Promise<void> {
  loadEnvironment();

  const baseUrl = process.env["APP_API_BASE_URL"];
  const servers =
    servesMockApi(process.env["APP_API_MODE"]) && baseUrl !== undefined
      ? await openMockApi(baseUrl)
      : [];
  const build = spawn("next", ["build"], { stdio: "inherit" });

  build.on("exit", (code, signal) => {
    for (const server of servers) {
      server.close();
    }

    process.exit(exitCodeOf(code, signal));
  });
}

main().catch((error: unknown) => {
  console.error(`❌ ${errorMessage(error)}`);
  process.exit(1);
});
