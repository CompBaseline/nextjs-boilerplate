import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const REPOSITORY_ROOT = resolve(import.meta.dirname, "../..");

let room: string;
let neighbor: Server | undefined;

beforeEach(() => {
  room = mkdtempSync(join(tmpdir(), "build-"));
  writeFileSync(
    join(room, "next"),
    `#!${process.execPath}
const { connect } = require("node:net");
const { writeFileSync } = require("node:fs");
const socket = connect(Number(new URL(process.env.APP_API_BASE_URL).port), "localhost");
const finish = (reached) => {
  writeFileSync(process.env.CALLED, JSON.stringify({ args: process.argv.slice(2), reached }));
  process.exit(3);
};
socket.once("connect", () => finish(true));
socket.once("error", () => finish(false));
`,
    { mode: 0o755 },
  );
});

afterEach(() => {
  neighbor?.close();
  neighbor = undefined;
  rmSync(room, { recursive: true });
});

async function occupy(): Promise<number> {
  neighbor = createServer().listen(0, "localhost");
  await once(neighbor, "listening");

  return (neighbor.address() as AddressInfo).port;
}

async function release(): Promise<void> {
  const closing = neighbor;

  neighbor = undefined;
  await new Promise((done) => closing?.close(done));
}

async function build(port: number) {
  const called = join(room, "called");
  const child = spawn(
    process.execPath,
    [resolve(REPOSITORY_ROOT, "node_modules/tsx/dist/cli.mjs"), "scripts/build"],
    {
      cwd: REPOSITORY_ROOT,
      env: {
        ...process.env,
        PATH: `${room}:${process.env["PATH"]}`,
        APP_ENV: "ci",
        APP_API_MODE: "mock",
        APP_API_BASE_URL: `http://localhost:${port}`,
        CALLED: called,
      },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  let stderr = "";

  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const [status] = await once(child, "close");

  return {
    status,
    stderr,
    next: existsSync(called) ? JSON.parse(readFileSync(called, "utf8")) : undefined,
  };
}

describe("pnpm build の入口", { timeout: 30_000 }, () => {
  // ----- 正常系 -----
  it("取得先が待ち受けてから next build を始め、その終了コードで終わる", async () => {
    const port = await occupy();

    await release();

    await expect(build(port)).resolves.toMatchObject({
      status: 3,
      next: { args: ["build"], reached: true },
    });
  });

  // ----- 異常系 -----
  it("取得先のポートが塞がっていれば、next build を始めずに理由を出して 1 で終わる", async () => {
    const port = await occupy();
    const { status, stderr, next } = await build(port);

    expect(next).toBeUndefined();
    expect(stderr).toContain(`ポート ${port} `);
    expect(stderr).toContain("APP_API_BASE_URL");
    expect(status).toBe(1);
  });
});
