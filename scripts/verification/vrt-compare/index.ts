#!/usr/bin/env node

// 基準画像の前後を手元の 1 画面で見比べるサーバーを立てる。
//
// 渡された値の読み方は options.ts、誰の要求を受けるかは access.ts、GitHub から何を集めるかは collect.ts、集めた画像をいつまで
// 持つかは session.ts、要求への答えは handler.ts が決める。
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

import { errorMessage } from "../../lib/error-message.js";
import { assertPortFree } from "../../lib/free-port.js";
import { imagesRepository } from "../../lib/images-repository.js";
import {
  allowedOrigins,
  assertSingleAddress,
  isLoopback,
  originOf,
  readOnlyReasonFor,
} from "./access.js";
import { collectComparison, collectImage, type Gh, type Repositories } from "./collect.js";
import { createHandler } from "./handler.js";
import { readOptions } from "./options.js";
import { createReviewWriter, type Judgement, readJudgement, refusalIn } from "./review.js";
import { createSession } from "./session.js";

const ROOT = path.resolve(import.meta.dirname, "../../..");

const MAX_RESPONSE = 64 * 1_024 * 1_024;

const JUDGE_INTERVAL_MS = 2_000;

const REMOVE_INTERVAL_MS = 1_000;

const run = promisify(execFile);

/** ログイン済みの `gh` を呼ぶ。応答の上限は、置き場の一覧が収まる大きさにしてある。 */
const gh: Gh = async (args, input) => {
  const calling = run("gh", [...args], { cwd: ROOT, encoding: "buffer", maxBuffer: MAX_RESPONSE });
  calling.child.stdin?.on("error", () => undefined);
  calling.child.stdin?.end(input);

  return (await calling).stdout;
};

/** 宛先と番号を確かめ、画面をビルドして、サーバーを立てる。 */
async function main(): Promise<void> {
  const { port, host, pullRequest, write } = readOptions(process.env);
  const { address } = await lookup(host);
  assertSingleAddress(address);
  await assertPortFree(port, "VRT_COMPARE_PORT", address);

  const repositories = await readRepositories();
  const assets = path.join(ROOT, "tmp/vrt-compare", String(port));
  await buildViewer(assets);

  const token = randomBytes(32).toString("base64url");
  const comparison = (number: number) => collectComparison(gh, repositories, number);
  const readOnlyReason = readOnlyReasonFor(address, write, process.stdout.isTTY);
  const handler = createHandler({
    repository: repositories.source,
    readOnlyReason,
    writer: createReviewWriter({
      gh,
      repositories,
      comparison,
      judge: (number, head) => judgeApproval(repositories.source, number, head),
      pause: () => delay(REMOVE_INTERVAL_MS),
    }),
    policy: { origins: allowedOrigins(host, address, port), token },
    session: createSession({
      comparison,
      image: (sha) => collectImage(gh, repositories.images, sha),
    }),
    assets,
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
  const reach =
    readOnlyReason === null ? "画像を見て、あなたの名前で投稿できます" : "画像を見られます";
  console.log(`この URL を知っている人は${reach}。止めるときは Ctrl-C を押してください。`);
  if (readOnlyReason !== null) console.log(readOnlyReason);
  if (!isLoopback(address)) {
    console.warn(
      // 伝える文に出す宛先で、接続はしない。
      "\n⚠️ 127.0.0.1 以外で待ち受けています。通信は暗号化されません。画像と合言葉は、同じネットワークから読まれることがあります。信頼できるネットワークか、VPN の宛先で使ってください。", // DevSkim: ignore DS162092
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
  process.on("SIGHUP", stop);
}

/**
 * 画面をビルドする。
 *
 * @param assets - 書き出す場所。前の中身は消える
 */
async function buildViewer(assets: string): Promise<void> {
  const config = path.join(ROOT, "baseline/viewer/vite.config.mts");

  await run(
    "pnpm",
    ["exec", "vite", "build", "--config", config, "--outDir", assets, "--emptyOutDir"],
    { cwd: ROOT },
  );
}

/**
 * CI と同じ判定で、いまの画像が承認されているかを調べる。
 *
 * @remarks
 * ラベルを付けた記録は、GitHub が遅れて返すことがある。承認されていなければ、間を空けて 2 回まで調べ直す。
 *
 * @param repository - PR のあるリポジトリ
 * @param number - PR の番号
 * @param head - PR の先頭のコミット
 * @returns 判定
 * @throws 判定まで進めなかったとき
 */
async function judgeApproval(repository: string, number: number, head: string): Promise<Judgement> {
  const env = { ...process.env, GITHUB_REPOSITORY: repository, PR: String(number), HEAD_SHA: head };
  const command = ["exec", "tsx", "scripts/delivery/baseline-store", "approval", "--json"];
  const judge = async () =>
    readJudgement(
      await run("pnpm", command, { cwd: ROOT, env }).then(({ stdout }) => stdout, refusalIn),
    );

  let verdict = await judge();
  for (let retried = 0; !verdict.approved && retried < 2; retried += 1) {
    await delay(JUDGE_INTERVAL_MS);
    verdict = await judge();
  }

  return verdict;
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
