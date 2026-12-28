import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { text } from "node:stream/consumers";
import { setTimeout } from "node:timers/promises";

import { z } from "zod";

/** 振る舞いの指示と、数えた送信の読み取りを受けるパス。後ろに、ログインしている人のトークンを付ける。 */
export const CONTROL_PATH = "/__submissions/";

/** 数える操作と、そのパス。 */
export const OPERATION = {
  order: "/v1/purchases",
  claim: "/v1/campaigns/claims",
  issue: "/v1/coupons",
  bulkIssue: "/v1/coupons/bulk-issue",
} as const;

/** 数える操作のパス。 */
export type Operation = (typeof OPERATION)[keyof typeof OPERATION];

const OPERATIONS: ReadonlySet<string> = new Set(Object.values(OPERATION));

/** 持っているクーポンを読むパス。 */
export const COUPONS_PATH = "/v1/users/me/coupons";

const CART_PATH = "/v1/carts/me";
const USER_PATH = /^\/v1\/users\/(?<id>[0-9a-f-]{36})$/;

const planSchema = z.object({
  /** 操作を断るときの状態コード。 */
  refuse: z.number().int().optional(),
  /** 成立させた後の応答。`cut` は読めない本文を返し、`none` は応答せずに接続を切る。 */
  answer: z.enum(["whole", "cut", "none"]).default("whole"),
  /** 成立させた後、次の指示が届くまで答えない。 */
  held: z.boolean().default(false),
  /** 503 を返すパス。 */
  unreadable: z.string().optional(),
  /** カートの先頭の行のうち、変える値。 */
  firstLine: z
    .object({ unitPrice: z.string().optional(), quantity: z.number().int().optional() })
    .optional(),
});

/** 受け手の振る舞いの指示。 */
export type Plan = z.input<typeof planSchema>;

const submissionSchema = z.object({ operation: z.string(), key: z.string(), body: z.string() });

/** 届いた送信 1 件。 */
export type Submission = z.infer<typeof submissionSchema>;

/** 数えた送信の形。`sent` は届いた分、`completed` は成立させた分。 */
export const reportSchema = z.object({
  sent: z.array(submissionSchema),
  completed: z.array(submissionSchema),
});

/** 数えた送信。 */
export type SubmissionReport = z.infer<typeof reportSchema>;

const cartSchema = z.looseObject({ items: z.array(z.looseObject({})) });
const userSchema = z.looseObject({ id: z.string() });

type Account = {
  plan: z.output<typeof planSchema>;
  readonly sent: Submission[];
  readonly completed: Submission[];
};

type Exchange = {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: string;
};

/** 操作の成立を数えた後に、要求を渡す先。 */
export type Upstream = (url: string, init: RequestInit) => Promise<Response>;

/**
 * 送信と成立を、ログインしている人ごとに数える受け手を立てる。
 *
 * @param hostname - 待ち受けるホスト
 * @param port - 待ち受けるポート
 * @param upstream - 応答の中身を作る中継先
 * @returns 待ち受けを始めたサーバー。始められなければ失敗する
 */
export function serveSubmissionBackend(
  hostname: string,
  port: number,
  upstream: Upstream,
): Promise<Server> {
  const accounts = new Map<string, Account>();
  /**
   * 人ごとの指示と数を取り出す。無ければ作る。
   *
   * @param token - `Authorization` の値
   * @returns その人の指示と数
   */
  const accountOf = (token: string): Account => {
    const found = accounts.get(token);
    if (found !== undefined) return found;

    const opened = { plan: planSchema.parse({}), sent: [], completed: [] };
    accounts.set(token, opened);

    return opened;
  };

  return new Promise((resolve, reject) => {
    const server = createServer((incoming, response) => {
      void answer(incoming, response, accountOf, upstream).catch((cause: unknown) => {
        writeJson(response, 502, { message: String(cause) });
      });
    });

    // 使い回しの接続を切ると、切る瞬間に届いた要求が、応答の無いまま失敗する。
    server.keepAliveTimeout = 0;
    server.once("error", reject);
    server.listen(port, hostname, () => resolve(server));
  });
}

/**
 * 要求 1 件に答える。
 *
 * @param incoming - 届いた要求
 * @param response - 書き込む応答
 * @param accountOf - 人ごとの指示と数を取り出す関数
 * @param upstream - 中継先
 */
async function answer(
  incoming: IncomingMessage,
  response: ServerResponse,
  accountOf: (token: string) => Account,
  upstream: Upstream,
): Promise<void> {
  const exchange = await read(incoming);
  const { pathname } = new URL(exchange.url);

  if (pathname.startsWith(CONTROL_PATH)) {
    const account = accountOf(decodeURIComponent(pathname.slice(CONTROL_PATH.length)));
    if (exchange.method === "PUT") account.plan = planSchema.parse(JSON.parse(exchange.body));

    return writeJson(response, 200, { sent: account.sent, completed: account.completed });
  }

  const account = accountOf(exchange.headers.get("authorization") ?? "");

  if (exchange.method === "POST" && OPERATIONS.has(pathname)) {
    return submit(pathname, exchange, account, response, upstream);
  }

  const { firstLine, unreadable } = account.plan;
  if (pathname === unreadable) return writeJson(response, 503, REFUSAL);

  const answered = await forward(exchange, upstream);

  if (pathname === CART_PATH && firstLine !== undefined) {
    const cart = cartSchema.parse(await answered.json());
    const [first, ...rest] = cart.items;

    return writeJson(response, answered.status, {
      ...cart,
      items: [{ ...first, ...firstLine }, ...rest],
    });
  }

  const id = USER_PATH.exec(pathname)?.groups?.["id"];

  if (id !== undefined && answered.ok) {
    return writeJson(response, answered.status, { ...userSchema.parse(await answered.json()), id });
  }

  await relay(answered, response);
}

/**
 * 操作の送信を数え、指示どおりに答える。
 *
 * @remarks
 * 同じキーは 1 回だけ成立させ、内容が違えば 422、キーが無ければ 400 で断る。
 *
 * @param operation - 操作のパス
 * @param exchange - 届いた要求
 * @param account - その人の指示と数
 * @param response - 書き込む応答
 * @param upstream - 中継先
 */
async function submit(
  operation: string,
  exchange: Exchange,
  account: Account,
  response: ServerResponse,
  upstream: Upstream,
): Promise<void> {
  const { plan, sent, completed } = account;
  const { body } = exchange;
  const key = exchange.headers.get("idempotency-key") ?? "";
  const submission = { operation, key, body };

  sent.push(submission);
  if (key === "") return writeJson(response, 400, REFUSAL);
  if (plan.refuse !== undefined) return writeJson(response, plan.refuse, REFUSAL);

  const earlier = completed.find((done) => done.operation === operation && done.key === key);
  if (earlier !== undefined && earlier.body !== body) return writeJson(response, 422, REFUSAL);
  if (earlier === undefined) completed.push(submission);

  while (account.plan.held && !response.destroyed) await setTimeout(HELD_INTERVAL_MS);

  const answered = await forward(exchange, upstream);

  if (plan.answer === "none") {
    response.destroy();

    return;
  }

  if (plan.answer === "cut") {
    response.writeHead(answered.status, { "content-type": "application/json" });
    response.end((await answered.text()).slice(0, 1));

    return;
  }

  await relay(answered, response);
}

/** 答えずに待つ間、次の指示が届いたかを見る間隔（ミリ秒）。 */
const HELD_INTERVAL_MS = 20;

const REFUSAL = { code: "REFUSED", message: "refused", details: [] };

/**
 * 届いた要求を、中継できる形に読む。
 *
 * @param incoming - 届いた要求
 * @returns 要求の中身。接続だけに関わるヘッダーは除く
 */
async function read(incoming: IncomingMessage): Promise<Exchange> {
  const headers = new Headers();

  for (const [name, value] of Object.entries(incoming.headers)) {
    if (typeof value === "string" && !CONNECTION_HEADERS.has(name)) headers.set(name, value);
  }

  return {
    url: `http://localhost${incoming.url}`,
    method: String(incoming.method),
    headers,
    body: await text(incoming),
  };
}

const CONNECTION_HEADERS: ReadonlySet<string> = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
]);

/**
 * 要求を中継先へ渡す。
 *
 * @param exchange - 要求の中身
 * @param upstream - 中継先
 * @returns 中継先の応答
 */
function forward({ url, method, headers, body }: Exchange, upstream: Upstream): Promise<Response> {
  return upstream(url, { method, headers, ...(body === "" ? {} : { body }) });
}

/**
 * 中継先の応答を、そのまま返す。
 *
 * @param answered - 中継先の応答
 * @param response - 書き込む応答
 */
async function relay(answered: Response, response: ServerResponse): Promise<void> {
  const body = Buffer.from(await answered.arrayBuffer());

  response.writeHead(answered.status, Object.fromEntries(answered.headers));
  response.end(body);
}

/**
 * JSON で答える。
 *
 * @param response - 書き込む応答
 * @param status - 状態コード
 * @param value - 本文
 */
function writeJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}
