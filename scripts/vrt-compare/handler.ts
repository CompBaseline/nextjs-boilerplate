import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import type { OpenedComparison } from "../../baseline/lib/comparison.js";
import { contentType, resolveFilePath } from "../../vrt/lib/static-server.js";
import { errorMessage } from "../lib/error-message.js";
import { type AccessPolicy, isAllowedCall, isAllowedHost, TOKEN_HEADER } from "./access.js";
import { isNotFound } from "./collect.js";
import type { ReviewWriter } from "./review.js";
import { readApprovalCall, readCommentsCall } from "./review-call.js";
import type { Session } from "./session.js";

const BODY_LIMIT = 1_024;

/** コメントを投稿する要求の、本文の上限（バイト）。GitHub に送れる長さのコメントが、必ず収まる大きさにしてある。 */
const COMMENTS_BODY_LIMIT = 1_024 * 1_024;

const SWITCHED = "別の PR に切り替わりました。読み込み直してください。";

/** ビルドした画面の中で、style の nonce に置き換える文字。 */
export const STYLE_NONCE_PLACEHOLDER = "__VRT_COMPARE_STYLE_NONCE__";

const HEADERS = {
  "cache-control": "no-store",
  "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
} as const;

/** 要求に答えるために使うもの。 */
export type HandlerOptions = {
  readonly policy: AccessPolicy;
  readonly session: Session;
  readonly writer: ReviewWriter;
  /** PR のあるリポジトリ（`owner/repo`）。 */
  readonly repository: string;
  /** 投稿を断る理由。受けるなら null。 */
  readonly readOnlyReason: string | null;
  /** ビルドした画面の置き場所。 */
  readonly assets: string;
  /** 画面のファイルを読む。無ければ投げる。 */
  readonly readAsset: (file: string) => Promise<Buffer>;
};

/** 1 つの要求への答え。 */
type Answer = {
  readonly status: number;
  readonly type: string;
  readonly body: Buffer | string;
  /** この応答の画面が差し込む style に許す nonce。画面の入口だけが持つ。 */
  readonly styleNonce?: string;
};

/**
 * 要求に答える関数を作る。
 *
 * @param options - 要求に答えるために使うもの
 * @returns `node:http` のサーバーへ渡す関数。失敗も応答にするので、投げない
 */
export function createHandler(
  options: HandlerOptions,
): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
  return async (request, response) => {
    const answer = await answerTo(request, options).catch((error: unknown) =>
      isNotFound(error)
        ? failure(
            404,
            "PR か画像が見つかりません。番号と、gh でログインした人の権限を確かめてください。古い PR では、比べる画像が整理されて残っていないこともあります。",
          )
        : failure(502, errorMessage(error)),
    );

    response.writeHead(answer.status, {
      ...HEADERS,
      "content-security-policy": contentSecurityPolicy(answer.styleNonce),
      "content-type": answer.type,
    });
    response.end(answer.body);
  };
}

/**
 * 応答に付ける Content-Security-Policy を組み立てる。
 *
 * @param styleNonce - 差し込む style に許す nonce。無ければ、配るファイルの style だけを許す
 * @returns ヘッダーの値
 */
function contentSecurityPolicy(styleNonce: string | undefined): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    styleNonce === undefined ? "style-src 'self'" : `style-src 'self' 'nonce-${styleNonce}'`,
    "font-src 'self'",
    "img-src 'self' blob: data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/**
 * 要求を確かめて、答えを決める。
 *
 * @param request - 要求
 * @param options - 要求に答えるために使うもの
 * @returns 答え
 * @throws GitHub から読めないとき
 */
async function answerTo(request: IncomingMessage, options: HandlerOptions): Promise<Answer> {
  const { policy } = options;
  if (!isAllowedHost(request.headers.host, policy))
    return failure(403, "この宛先では応答しません。");

  const url = URL.parse(request.url ?? "", policy.origins[0]);
  if (url === null) return failure(400, "URL を読めません。");
  if (!url.pathname.startsWith("/api/")) return asset(request, url, options);

  const token = request.headers[TOKEN_HEADER];
  const allowed = isAllowedCall(
    {
      method: request.method,
      host: request.headers.host,
      origin: request.headers.origin,
      token: typeof token === "string" ? token : undefined,
    },
    policy,
  );
  if (!allowed) {
    return failure(401, "make vrt-compare が出した URL で開き直してください。");
  }

  const route = `${request.method} ${url.pathname}`;
  if (route === "POST /api/comparison") return comparison(request, options);
  if (route === "GET /api/image") return image(url, options.session);
  if (route === "POST /api/release") {
    options.session.release();
    return succeeded({});
  }
  if (route === "POST /api/comments") return comments(request, options);
  if (route === "POST /api/approval") return approval(request, options);

  return failure(404, "この操作はありません。");
}

/**
 * 本文の番号の PR を開く。
 *
 * @param request - 要求
 * @param options - 要求に答えるために使うもの
 * @returns 比較の結果か、開けない理由
 */
async function comparison(request: IncomingMessage, options: HandlerOptions): Promise<Answer> {
  const { session, repository, readOnlyReason } = options;
  const pullRequest = pullRequestIn(await bodyOf(request, BODY_LIMIT));
  if (pullRequest === null) return failure(400, "PR の番号を読めません。");

  const opened = await session.open(pullRequest);

  return opened === "superseded"
    ? failure(409, "別の PR に切り替わったか、もう 1 度読み込まれました。")
    : succeeded({ comparison: opened, repository, readOnlyReason } satisfies OpenedComparison);
}

/**
 * 開いている PR へ、コメントを投稿する。
 *
 * @param request - 要求
 * @param options - 要求に答えるために使うもの
 * @returns 成功か、断る理由
 */
async function comments(request: IncomingMessage, options: HandlerOptions): Promise<Answer> {
  if (options.readOnlyReason !== null) return failure(403, options.readOnlyReason);
  const call = readCommentsCall(await bodyOf(request, COMMENTS_BODY_LIMIT));
  if (call === null)
    return failure(400, "コメントを読めません。長すぎるときは、短くしてください。");
  const shown = options.session.opened(call.key);
  if (shown === null) return failure(409, SWITCHED);
  const listed = new Set(shown.images.map(({ path }) => path));
  if (!call.comments.every(({ path }) => listed.has(path))) {
    return failure(400, "この PR で動いた画像ではありません。");
  }

  await options.writer.comment(shown, call.comments);

  return succeeded({});
}

/**
 * 開いている PR の画像を承認する。
 *
 * @param request - 要求
 * @param options - 要求に答えるために使うもの
 * @returns 判定か、断る理由
 */
async function approval(request: IncomingMessage, options: HandlerOptions): Promise<Answer> {
  if (options.readOnlyReason !== null) return failure(403, options.readOnlyReason);
  const call = readApprovalCall(await bodyOf(request, BODY_LIMIT));
  if (call === null) return failure(400, "承認する PR を読めません。");
  const shown = options.session.opened(call.key);

  return shown === null ? failure(409, SWITCHED) : succeeded(await options.writer.approve(shown));
}

/**
 * 開いている比較の画像を返す。
 *
 * @param url - 鍵と SHA を持つ URL
 * @param session - 開いている比較
 * @returns 画像か、返せない理由
 */
async function image(url: URL, session: Session): Promise<Answer> {
  const bytes = await session.image(
    url.searchParams.get("key") ?? "",
    url.searchParams.get("sha") ?? "",
  );
  if (bytes === "switched") {
    return failure(409, "別の PR に切り替わったか、画像が変わりました。読み込み直してください。");
  }
  if (bytes === "unlisted") return failure(404, "この PR で動いた画像ではありません。");

  return { status: 200, type: "image/png", body: bytes };
}

/**
 * 画面のファイルを返す。
 *
 * @param request - 要求
 * @param url - ファイルの位置を持つ URL
 * @returns ファイルか、返せない理由
 */
async function asset(
  request: IncomingMessage,
  url: URL,
  { assets, readAsset }: HandlerOptions,
): Promise<Answer> {
  if (request.method !== "GET") return failure(405, "この操作はありません。");

  const file = assetPath(assets, url.pathname === "/" ? "/index.html" : url.pathname);
  if (file === null) return failure(404, "ページがありません。");

  try {
    const type = contentType(file);
    const body = await readAsset(file);
    if (!type.startsWith("text/html")) return { status: 200, type, body };

    const styleNonce = randomBytes(16).toString("base64url");
    const page = Buffer.from(body.toString("utf8").replaceAll(STYLE_NONCE_PLACEHOLDER, styleNonce));

    return { status: 200, type, body: page, styleNonce };
  } catch {
    return failure(404, "ページがありません。");
  }
}

/**
 * URL の位置を、配るファイルの位置へ直す。
 *
 * @param assets - ビルドした画面の置き場所
 * @param pathname - URL の位置
 * @returns ファイルの位置。置き場所の外を指すか、綴りを読めなければ null
 */
function assetPath(assets: string, pathname: string): string | null {
  try {
    return resolveFilePath(assets, pathname);
  } catch {
    return null;
  }
}

/**
 * 本文を、上限まで読む。
 *
 * @param request - 要求
 * @param limit - 本文の上限（バイト）
 * @returns 本文。上限を超えたら null
 */
async function bodyOf(request: IncomingMessage, limit: number): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) return null;
    chunks.push(bytes);
  }

  return Buffer.concat(chunks).toString("utf8");
}

/**
 * 本文から PR の番号を読む。
 *
 * @param body - JSON の本文
 * @returns 番号。読めなければ null
 */
function pullRequestIn(body: string | null): number | null {
  try {
    const value: unknown = JSON.parse(body ?? "");
    const number =
      value !== null && typeof value === "object" && "pullRequest" in value
        ? value.pullRequest
        : null;

    return typeof number === "number" && Number.isSafeInteger(number) && number > 0 ? number : null;
  } catch {
    return null;
  }
}

/**
 * 成功の答えを作る。
 *
 * @param body - 返す中身
 * @returns 答え
 */
function succeeded(body: unknown): Answer {
  return { status: 200, type: "application/json; charset=utf-8", body: JSON.stringify(body) };
}

/**
 * 断る理由を持つ答えを作る。
 *
 * @param status - HTTP の status
 * @param message - 画面に出す文面
 * @returns 答え
 */
function failure(status: number, message: string): Answer {
  return {
    status,
    type: "application/json; charset=utf-8",
    body: JSON.stringify({ message }),
  };
}
