import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { text } from "node:stream/consumers";
import { scheduler } from "node:timers/promises";

import { z } from "zod";

/** 振る舞いの指示と、数えた送信の読み取りを受けるパス。後ろに、ログインしている人のトークンを付ける。 */
export const CONTROL_PATH = "/__submissions/";

/** 数える操作と、そのパス。 */
export const OPERATION = {
  order: "/v1/purchases",
  claim: "/v1/campaigns/claims",
  issue: "/v1/coupons",
  bulkIssue: "/v1/coupons/bulk-issue",
  inquiryMessage: "/v1/inquiries/me/messages",
  defineCampaign: "/v1/campaigns",
  register: "/v1/users",
} as const;

/** 数える操作のパス。 */
export type Operation = (typeof OPERATION)[keyof typeof OPERATION];

const OPERATIONS: ReadonlySet<string> = new Set(Object.values(OPERATION));

/** 問い合わせへの回答のパス。回答先を含む。 */
const INQUIRY_REPLY_PATH = /^\/v1\/inquiries\/[0-9a-f-]{36}\/messages$/;

/** 持っているクーポンを読むパス。 */
export const COUPONS_PATH = "/v1/users/me/coupons";

const CART_PATH = "/v1/carts/me";
/** 発送を待つ便を読むパス。 */
export const SHIPPABLE_PATH = "/v1/purchases/shippable";
const USER_PATH = /^\/v1\/users\/(?<id>[0-9a-f-]{36})$/;

const planSchema = z.object({
  /** 操作を断るときの状態コード。 */
  refuse: z.number().int().optional(),
  /** 成立させた後の応答。`cut` は読めない本文を返し、`none` は応答せずに接続を切る。 */
  answer: z.enum(["whole", "cut", "none"]).default("whole"),
  /** 成立させた後、次の指示が届くまで答えない。 */
  held: z.boolean().default(false),
  /** 数える操作のほかの、GET でない要求を断るときの状態コード。 */
  refuseWrites: z.number().int().optional(),
  /** 503 を返すパス。 */
  unreadable: z.string().optional(),
  /** 購入履歴の続きを、終わりなく返すか。 */
  endlessHistory: z.boolean().default(false),
  /** キャンペーンの一覧に付ける総件数。 */
  campaignTotal: z.number().int().optional(),
  /** 発送待ちの一覧から、先頭の便を除くか。 */
  hidesFirstGroup: z.boolean().default(false),
  /** カートの先頭の行のうち、変える値。 */
  firstLine: z
    .object({
      productId: z.string().optional(),
      unitPrice: z.string().optional(),
      quantity: z.number().int().optional(),
      availableQuantity: z.number().int().optional(),
      issues: z.array(z.string()).optional(),
    })
    .optional(),
});

/** 受け手の振る舞いの指示。 */
export type Plan = z.input<typeof planSchema>;

const submissionSchema = z.object({ operation: z.string(), key: z.string(), body: z.string() });

/** 届いた送信 1 件。 */
type Submission = z.infer<typeof submissionSchema>;

/** 数えた送信の形。`sent` は届いた分、`completed` は成立させた分、`written` はほかに届いた、GET でない要求の method とパス。 */
export const reportSchema = z.object({
  sent: z.array(submissionSchema),
  completed: z.array(submissionSchema),
  written: z.array(z.string()),
});

/** 数えた送信。 */
export type SubmissionReport = z.infer<typeof reportSchema>;

const cartSchema = z.looseObject({ items: z.array(z.looseObject({})) });
/** 尽きない購入履歴が、1 回に返す件数。 */
export const HISTORY_PAGE_SIZE = 20;
const historySchema = z.looseObject({ items: z.array(z.looseObject({})).min(1) });
const campaignsSchema = z.looseObject({ total: z.number() });
const shippableSchema = z.looseObject({ groups: z.array(z.unknown()) });
const userSchema = z.looseObject({ id: z.string() });

/** 成立させた送信。`answer` は、初めの応答ができるまで null。 */
type Completion = Submission & { answer: Answer | null };

type Answer = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer;
};

type Account = {
  plan: z.output<typeof planSchema>;
  readonly sent: Submission[];
  readonly completed: Completion[];
  readonly written: string[];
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
 * 送信と成立と書き込みを、ログインしている人ごとに数える受け手を立てる。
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
   * @remarks
   * トークンは人を最後に持つ。登録の途中と登録の後でトークンが替わっても、同じ人として数える。
   *
   * @param token - `Authorization` の値
   * @returns その人の指示と数
   */
  const accountOf = (token: string): Account => {
    const person = token.slice(token.lastIndexOf(":") + 1);
    const found = accounts.get(person);
    if (found !== undefined) return found;

    const opened = { plan: planSchema.parse({}), sent: [], completed: [], written: [] };
    accounts.set(person, opened);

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

    const { sent, completed, written } = account;

    return writeJson(response, 200, {
      sent,
      completed: completed.map(({ operation, key, body }) => ({ operation, key, body })),
      written,
    });
  }

  const account = accountOf(exchange.headers.get("authorization") ?? "");

  if (
    exchange.method === "POST" &&
    (OPERATIONS.has(pathname) || INQUIRY_REPLY_PATH.test(pathname))
  ) {
    return submit(pathname, exchange, account, response, upstream);
  }

  if (exchange.method !== "GET") account.written.push(`${exchange.method} ${pathname}`);

  const { plan } = account;
  if (exchange.method !== "GET" && plan.refuseWrites !== undefined) {
    return writeJson(response, plan.refuseWrites, REFUSAL);
  }
  if (pathname === plan.unreadable) return writeJson(response, 503, REFUSAL);

  await relayAsPlanned(await forward(exchange, upstream), exchange.url, plan, response);
}

/**
 * 操作ではない要求への中継先の応答を、指示と、要求した利用者の id に合わせて返す。合わせる所が無ければそのまま返す。
 *
 * @param answered - 中継先の応答
 * @param url - 届いた要求の URL
 * @param plan - その人の指示
 * @param response - 書き込む応答
 */
async function relayAsPlanned(
  answered: Response,
  url: string,
  plan: Account["plan"],
  response: ServerResponse,
): Promise<void> {
  const { pathname, searchParams } = new URL(url);
  const { campaignTotal, endlessHistory, firstLine, hidesFirstGroup } = plan;

  if (pathname === CART_PATH && firstLine !== undefined) {
    const cart = cartSchema.parse(await answered.json());
    const [first, ...rest] = cart.items;

    return writeJson(response, answered.status, {
      ...cart,
      items: [{ ...first, ...firstLine }, ...rest],
    });
  }

  if (pathname === SHIPPABLE_PATH && hidesFirstGroup) {
    const { groups, ...page } = shippableSchema.parse(await answered.json());

    return writeJson(response, answered.status, { ...page, groups: groups.slice(1) });
  }

  if (pathname === OPERATION.order && endlessHistory) {
    const { items, ...page } = historySchema.parse(await answered.json());
    const start = Number(searchParams.get("after") ?? 0);

    return writeJson(response, answered.status, {
      ...page,
      items: Array.from({ length: HISTORY_PAGE_SIZE }, (_, index) => ({
        ...items[index % items.length],
        code: `history-${start + index}`,
      })),
      nextCursor: String(start + HISTORY_PAGE_SIZE),
    });
  }

  if (pathname === OPERATION.defineCampaign && campaignTotal !== undefined) {
    const campaigns = campaignsSchema.parse(await answered.json());

    return writeJson(response, answered.status, { ...campaigns, total: campaignTotal });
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
 * 同じキーは 1 回だけ成立させ、2 回目からは初めの応答を返す。キーは人ごとに全部の操作で共通なので、
 * 操作か内容が違えば 422 で断る。初めの応答ができる前なら 409、キーが無ければ 400 で断る。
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
  if (plan.refuse !== undefined) return writeJson(response, plan.refuse, refusalOf(plan.refuse));

  const earlier = completed.find((done) => done.key === key);
  if (earlier !== undefined && (earlier.operation !== operation || earlier.body !== body)) {
    return writeJson(response, 422, refusalOf(422));
  }
  if (earlier?.answer === null) return writeJson(response, 409, REFUSAL);

  const completion = earlier ?? { ...submission, answer: null };
  if (earlier === undefined) completed.push(completion);

  while (account.plan.held && !response.destroyed) await scheduler.wait(HELD_INTERVAL_MS);

  const answered = completion.answer ?? (await toAnswer(await forward(exchange, upstream)));
  if (answered.status >= 400) completed.splice(completed.indexOf(completion), 1);
  completion.answer = answered;

  if (plan.answer === "none") {
    response.destroy();

    return;
  }

  if (plan.answer === "cut") {
    response.writeHead(answered.status, { "content-type": "application/json" });
    response.end(answered.body.subarray(0, 1));

    return;
  }

  writeAnswer(answered, response);
}

/** 答えずに待つ間、次の指示が届いたかを見る間隔（ミリ秒）。 */
const HELD_INTERVAL_MS = 20;

const REFUSAL = { code: "REFUSED", message: "refused", details: [] };

/**
 * 断るときの本文を作る。422 は、同じキーが別の内容で届いたことを表す。
 *
 * @param status - 断る状態コード
 * @returns 応答の本文
 */
function refusalOf(status: number): typeof REFUSAL {
  return status === 422 ? { ...REFUSAL, code: "IDEMPOTENCY_KEY_REUSED" } : REFUSAL;
}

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
  writeAnswer(await toAnswer(answered), response);
}

/**
 * 中継先の応答を、何度でも返せる形に読む。
 *
 * @param answered - 中継先の応答
 * @returns 読み終えた応答
 */
async function toAnswer(answered: Response): Promise<Answer> {
  return {
    status: answered.status,
    headers: Object.fromEntries(answered.headers),
    body: Buffer.from(await answered.arrayBuffer()),
  };
}

/**
 * 読み終えた応答を返す。
 *
 * @param answer - 読み終えた応答
 * @param response - 書き込む応答
 */
function writeAnswer({ status, headers, body }: Answer, response: ServerResponse): void {
  response.writeHead(status, headers);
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
