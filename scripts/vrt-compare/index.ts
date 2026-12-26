#!/usr/bin/env node

// 基準画像の前後を手元の 1 画面で見比べるサーバーを立てる。
//
//   vrt-compare --port <port> --host <host> [--pr <番号>]
//
// 誰の要求を受けるかは access.ts、GitHub から何を集めるかは collect.ts、集めた画像をいつまで
// 持つかは session.ts、要求への答えは handler.ts が決める。
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { parseOptions, requireOption } from "../lib/cli-options.js";
import { errorMessage } from "../lib/error-message.js";
import { assertPortFree } from "../lib/free-port.js";
import { imagesRepository } from "../lib/images-repository.js";
import {
  allowedOrigins,
  assertHostSpelling,
  assertSingleAddress,
  isLoopback,
  originOf,
} from "./access.js";
import { collectComparison, collectImage, type Gh, type Repositories } from "./collect.js";
import { createHandler } from "./handler.js";
import { createSession } from "./session.js";

const ROOT = path.resolve(import.meta.dirname, "../..");

const ASSETS = path.join(ROOT, "tmp/vrt-compare");

const MAX_RESPONSE = 64 * 1_024 * 1_024;

const run = promisify(execFile);

/** ログイン済みの `gh` を呼ぶ。応答の上限は、置き場の一覧が収まる大きさにしてある。 */
const gh: Gh = async (args) =>
  (await run("gh", [...args], { cwd: ROOT, encoding: "buffer", maxBuffer: MAX_RESPONSE })).stdout;

/** 宛先と番号を確かめ、画面をビルドして、サーバーを立てる。 */
async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const port = Number(requireOption(options, "port"));
  const host = requireOption(options, "host");
  const pullRequest = options.get("pr") ?? "";

  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("VRT_COMPARE_PORT には 1 から 65535 の番号を渡してください。");
  }
  if (!/^([1-9]\d*)?$/.test(pullRequest)) throw new Error("PR には番号を渡してください。");
  assertHostSpelling(host);
  const { address } = await lookup(host);
  assertSingleAddress(address);
  await assertPortFree(port, "VRT_COMPARE_PORT", address);

  const repositories = await readRepositories();
  await buildViewer();

  const token = randomBytes(32).toString("base64url");
  const handler = createHandler({
    policy: { origins: allowedOrigins(host, address, port), token },
    session: createSession({
      comparison: (number) => collectComparison(gh, repositories, number),
      image: (sha) => collectImage(gh, repositories.images, sha),
    }),
    assets: ASSETS,
    readAsset: (file) => readFile(file),
  });
  const server = createServer((request, response) => void handler(request, response));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, address, resolve);
  });

  const fragment = new URLSearchParams({ token, ...(pullRequest && { pr: pullRequest }) });
  const page = `${originOf(host, port)}/#${fragment}`;
  console.log(`\n基準画像の比較: ${page}\n`);
  console.log("この URL を知っている人は画像を見られます。止めるときは Ctrl-C を押してください。");
  if (!isLoopback(address)) {
    console.warn(
      "\n⚠️ 127.0.0.1 以外で待ち受けています。通信は暗号化されません。画像と合言葉は、同じネットワークから読まれることがあります。信頼できるネットワークか、VPN の宛先で使ってください。",
    );
  }

  const removeOpener = process.stdout.isTTY ? openPage(page) : () => undefined;
  /** 接続を切ってサーバーを閉じ、終了する。 */
  const stop = (): void => {
    removeOpener();
    server.closeAllConnections();
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

/** 画面を `tmp/vrt-compare/` へビルドする。 */
async function buildViewer(): Promise<void> {
  const config = path.join(ROOT, "baseline/viewer/vite.config.mts");

  await run(
    "pnpm",
    ["exec", "vite", "build", "--config", config, "--outDir", ASSETS, "--emptyOutDir"],
    { cwd: ROOT },
  );
}

/**
 * 読みに行くリポジトリを、`gh` と `.gitmodules` から決める。
 *
 * @returns リポジトリ
 * @throws 基準画像のリポジトリを読めないとき
 */
async function readRepositories(): Promise<Repositories> {
  const view = await gh(["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"]);
  const images = imagesRepository(readFileSync(path.join(ROOT, ".gitmodules"), "utf8"));
  if (images === undefined) throw new Error(".gitmodules から基準画像のリポジトリを読めません。");

  return { source: view.toString("utf8").trim(), images };
}

/**
 * 画面をブラウザーで開く。
 *
 * @remarks
 * トークンの付いた URL を引数で渡すと、ほかのユーザーがプロセスの一覧で読める。自分だけが読める
 * ファイルを開き、そこから移動させる。
 *
 * @param page - トークンの付いた URL
 * @returns そのファイルを消す関数
 */
function openPage(page: string): () => void {
  const directory = mkdtempSync(path.join(tmpdir(), "vrt-compare-"));
  const file = path.join(directory, "open.html");
  writeFileSync(path.join(directory, "open.js"), `location.replace(${JSON.stringify(page)});`, {
    mode: 0o600,
  });
  writeFileSync(file, '<!doctype html><script src="open.js"></script>', { mode: 0o600 });
  const opener = spawn(process.platform === "darwin" ? "open" : "xdg-open", [file], {
    stdio: "ignore",
  });
  opener.on("error", () =>
    console.log("ブラウザーを開けませんでした。上の URL を開いてください。"),
  );

  return () => rmSync(directory, { recursive: true, force: true });
}

main().catch((error: unknown) => {
  console.error(`❌ ${errorMessage(error)}`);
  process.exitCode = 1;
});
