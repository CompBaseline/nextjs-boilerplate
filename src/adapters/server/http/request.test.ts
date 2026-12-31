import { PassThrough } from "node:stream";
import { inspect } from "node:util";
import { makeDynamicHangingPromise } from "next/dist/server/dynamic-rendering-utils";
import { notFound } from "next/navigation";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { z } from "zod";
import { createAppError, findAppError } from "@/errors/app-error";
import { resolveErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { LogLevel } from "@/logging/logger";
import { createLogger } from "@/logging/pino.server";
import { SCREEN_PERSON } from "@/model/viewer.fixture";
import type { authorizeViewer } from "../auth/viewer";
import {
  type AttemptReport,
  createHttpClient,
  IDEMPOTENCY_KEY_HEADER,
  type PublicHttpClient,
} from "./request";
import { DEFAULT_PROFILE, type ResilienceProfile } from "./resilience-profile";

const schema = z.object({ ok: z.boolean() });

const MAX_URL_BYTES = 8_000;

const profile: ResilienceProfile = {
  ...DEFAULT_PROFILE,
  breaker: { ...DEFAULT_PROFILE.breaker, sampleSize: 2, failureRate: 1 },
};

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

type ClientOverrides = {
  baseUrl?: string;
  maxUrlBytes?: number;
  profile?: ResilienceProfile;
  now?: () => number;
  wallClockNow?: () => number;
  getBearerToken?: () => Promise<string | null>;
  classifyRejectedResponse?: (response: Response) => Error | undefined;
  sleep?: (ms: number) => Promise<void>;
};

function createClient(fetchImpl: typeof fetch, overrides: ClientOverrides = {}) {
  return createHttpClient({
    scope: "user-scoped",
    baseUrl: "https://api.example.test",
    maxUrlBytes: MAX_URL_BYTES,
    profile,
    fetchImpl,
    now: () => 0,
    random: () => 0,
    sleep: async () => {},
    ...overrides,
  });
}

/**
 * user-scoped な口を、キャッシュを指定できる面として受け取る。
 *
 * @remarks
 * 型が禁じている組み合わせを実行時の関門へ届けるために要ります。関門が見ているのは
 * **型を迂回して組み立てられた spec** なので、型の側で通る書き方を用意しないと到達できません。
 */
function createEscapedClient(fetchImpl: typeof fetch): PublicHttpClient {
  const client = createHttpClient({
    scope: "user-scoped",
    baseUrl: "https://api.example.test",
    maxUrlBytes: MAX_URL_BYTES,
    profile,
    fetchImpl,
  });

  // @ts-expect-error -- user-scoped の口は、キャッシュを指定できる面としては渡せない
  return client;
}

function createPublicClient(fetchImpl: typeof fetch) {
  return createHttpClient({
    scope: "public",
    baseUrl: "https://api.example.test",
    maxUrlBytes: MAX_URL_BYTES,
    profile,
    fetchImpl,
    now: () => 0,
    random: () => 0,
    sleep: async () => {},
  });
}

const NO_RESPONSE = "応答なし";
const ABORTED = "中断";
const CALLED_OFF = "静的シェルの取りやめ";
const NOT_FOUND = "notFound の投げ直し";
const BODY_CALLED_OFF = "本文の途中の取りやめ";
const BODY_CUT = "本文が途中で切れた 200";
const BODY_TIMED_OUT = "本文の途中で期限が来た 200";
const NOT_JSON = "JSON でない 200";

type Outcome = number | keyof typeof FAILURES;

function callOffShellFetch(): Promise<Response> {
  const shell = new AbortController();
  const held = makeDynamicHangingPromise<Response>(shell.signal, "/v1/items", "fetch()");

  shell.abort();

  return held;
}

const FAILURES = {
  [NO_RESPONSE]: async () => Promise.reject(new Error(NO_RESPONSE)),
  [ABORTED]: async () => Promise.reject(new DOMException(ABORTED, "AbortError")),
  [CALLED_OFF]: callOffShellFetch,
  [NOT_FOUND]: async () => notFound(),
  [BODY_CUT]: async () =>
    new Response(new ReadableStream({ start: (body) => body.error(new Error(BODY_CUT)) })),
  [BODY_TIMED_OUT]: async () =>
    new Response(
      new ReadableStream({
        start: (body) => body.error(new DOMException(BODY_TIMED_OUT, "TimeoutError")),
      }),
    ),
  [NOT_JSON]: async () => new Response("<html>"),
  [BODY_CALLED_OFF]: async () => {
    const thrown = await callOffShellFetch().catch((error: unknown) => error);

    return new Response(new ReadableStream({ start: (body) => body.error(thrown) }));
  },
} as const;

const KEY_REUSED = { code: "IDEMPOTENCY_KEY_REUSED" };
const KEY_IN_PROGRESS = { code: "IDEMPOTENCY_KEY_IN_PROGRESS" };
const CUT_OFF_SUCCESSES = [BODY_CUT, BODY_TIMED_OUT] as const;
const UNREADABLE_SUCCESSES = [...CUT_OFF_SUCCESSES, NOT_JSON] as const;

const EMPTY_STATUSES: readonly number[] = [204, 304];

function respondWith(outcome: Outcome): Promise<Response> {
  if (typeof outcome !== "number") {
    return FAILURES[outcome]();
  }

  return Promise.resolve(
    EMPTY_STATUSES.includes(outcome)
      ? new Response(null, { status: outcome })
      : jsonResponse(outcome, { ok: true }),
  );
}

function respondingInOrder(...outcomes: readonly Outcome[]) {
  const fetchImpl = vi.fn<typeof fetch>();

  for (const outcome of outcomes) {
    fetchImpl.mockImplementationOnce(() => respondWith(outcome));
  }

  return fetchImpl;
}

const QUERY_VALUE = "query-value";
const QUERIED_TARGET = `https://api.example.test/v1/items?tenant=${QUERY_VALUE}`;

const post = { path: "/v1/items", method: "POST", schema } as const;
const get = { path: "/v1/items", schema } as const;
const keyedPost = { ...post, idempotent: true, keepsOpenOutcome: true } as const;

const cutOffAtHalf: ResilienceProfile = {
  ...profile,
  breaker: { ...profile.breaker, sampleSize: 2, failureRate: 0.5 },
};
const neverCutOff: ResilienceProfile = {
  ...profile,
  retryBudgetRatio: 1,
  breaker: { ...profile.breaker, sampleSize: 1_000 },
};
const oneProbe: ResilienceProfile = {
  ...profile,
  breaker: { ...profile.breaker, halfOpenProbes: 1 },
};

const rejectClassified = ({ status }: Response) =>
  status < 500 || status === 502 ? new Error("接続先が分類した拒否") : undefined;

type CountedOutcome = {
  outcome: Outcome;
  by: string;
  classifyRejectedResponse?: (response: Response) => Error | undefined;
};

const COUNTED_AS_SUCCESS: readonly CountedOutcome[] = [
  { outcome: NOT_JSON, by: "共通の分類" },
  ...[200, 204, 302, 304, 400, 401, 403, 404, 409, 422].map((outcome) => ({
    outcome,
    by: "共通の分類",
  })),
  { outcome: 401, by: "接続先の分類", classifyRejectedResponse: rejectClassified },
];
const THROTTLED = [
  { outcome: 429, by: "共通の分類" },
  { outcome: 429, by: "接続先の分類", classifyRejectedResponse: rejectClassified },
];
const COUNTED_AS_FAILURE: readonly CountedOutcome[] = [
  ...([NO_RESPONSE, ABORTED, ...CUT_OFF_SUCCESSES, 500, 501, 503] as const).map((outcome) => ({
    outcome,
    by: "共通の分類",
  })),
  { outcome: 502, by: "接続先の分類", classifyRejectedResponse: rejectClassified },
];

async function isCutOffAfter(
  outcomes: readonly Outcome[],
  overrides: ClientOverrides = {},
): Promise<boolean> {
  const fetchImpl = respondingInOrder(...outcomes, 200);
  const client = createClient(fetchImpl, { profile: cutOffAtHalf, ...overrides });

  await settle(client, outcomes.length + 1);

  return fetchImpl.mock.calls.length === outcomes.length;
}

async function isRetriedAfter(
  outcomes: readonly Outcome[],
  overrides: ClientOverrides = {},
): Promise<boolean> {
  const fetchImpl = respondingInOrder(...outcomes, 503, 200);
  const client = createClient(fetchImpl, { profile: neverCutOff, ...overrides });

  await settle(client, outcomes.length);
  await client.request(get).catch(() => undefined);

  return fetchImpl.mock.calls.length === outcomes.length + 2;
}

async function createHalfOpen(
  overrides: ClientOverrides,
  ...outcomes: readonly Outcome[]
): Promise<{
  client: ReturnType<typeof createClient>;
  fetchImpl: typeof fetch & ReturnType<typeof respondingInOrder>;
}> {
  let elapsed = 0;
  const fetchImpl = respondingInOrder(503, 503, ...outcomes);
  const client = createClient(fetchImpl, {
    now: () => elapsed,
    profile: oneProbe,
    ...overrides,
  });

  await settle(client, 2);
  elapsed = profile.breaker.openMs;
  fetchImpl.mockClear();

  return { client, fetchImpl };
}

async function waitForAbort(...[, init]: Parameters<typeof fetch>): Promise<Response> {
  await new Promise((resolve) => {
    init?.signal?.addEventListener("abort", resolve, { once: true });
  });

  throw init?.signal?.reason;
}

function respondUntilAborted(onRead: () => void): typeof fetch {
  return async (_, init) => {
    const signal = init?.signal;

    return new Response(
      new ReadableStream(
        {
          pull(controller) {
            signal?.addEventListener("abort", () => controller.error(signal.reason), {
              once: true,
            });
            onRead();
          },
        },
        { highWaterMark: 0 },
      ),
    );
  };
}

function controlOverallTimeout(): () => void {
  let overall = new AbortController();

  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    if (ms !== profile.overallTimeoutMs) {
      return new AbortController().signal;
    }

    overall = new AbortController();

    return overall.signal;
  });

  return () => overall.abort(new DOMException("期限", "TimeoutError"));
}

async function settle(client: ReturnType<typeof createClient>, times: number) {
  for (let count = 0; count < times; count += 1) {
    await client.request(post).catch(() => undefined);
  }
}

async function causeOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return findAppError(error)?.cause;
  }

  return undefined;
}

async function detailsOf(run: () => Promise<unknown>): Promise<readonly string[]> {
  try {
    await run();
  } catch (error) {
    return resolveErrorMeta(error)?.details ?? [];
  }

  return [];
}

async function kindOf(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
  } catch (error) {
    return findAppError(error)?.kind;
  }

  return undefined;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 冪等な POST を 1 回呼び、知らされたことを順に返す。 */
async function reportsOf(fetchImpl: typeof fetch): Promise<readonly AttemptReport[]> {
  const reports: AttemptReport[] = [];
  await createClient(fetchImpl)
    .request({
      path: "/v1/items",
      method: "POST",
      schema,
      idempotent: true,
      onAttempt: (report) => reports.push(report),
    })
    .catch(() => {});

  return reports;
}

describe("createHttpClient", () => {
  it("接続先が分類した拒否はそのまま返し、再試行しない", async () => {
    const response = jsonResponse(503, { error: "known rejection" });
    const rejection = new Error("classified rejection");
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(response);
    const classifyRejectedResponse = vi.fn().mockReturnValue(rejection);
    const client = createClient(fetchImpl, { classifyRejectedResponse });

    await expect(client.request({ path: "/rejected", schema })).rejects.toBe(rejection);
    expect(classifyRejectedResponse).toHaveBeenCalledExactlyOnceWith(response);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  // ----- 正常系 -----
  it("実装を渡さなければ呼び出し時の fetch を使う", async () => {
    const globalFetch = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    vi.stubGlobal("fetch", globalFetch);

    const client = createHttpClient({
      scope: "public",
      baseUrl: "https://api.example.test",
      maxUrlBytes: MAX_URL_BYTES,
      profile,
    });

    await client.request({ path: "/v1/items", schema });

    expect(globalFetch).toHaveBeenCalledOnce();
  });

  it("契約に沿う応答を検証して返す", async () => {
    const client = createClient(vi.fn(async () => jsonResponse(200, { ok: true })));

    await expect(client.request({ path: "/v1/ping", schema })).resolves.toEqual({ ok: true });
  });

  it("base URL とクエリから接続先を組み立てる", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    await client.request({
      path: "/v1/items",
      searchParams: { keyword: "本", tag: undefined },
      schema,
    });

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://api.example.test/v1/items?keyword=%E6%9C%AC",
    );
  });

  it("base URL の path を残したまま繋ぐ", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl, { baseUrl: "https://api.example.test/api/" });

    await client.request({ path: "v1/items", schema });

    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://api.example.test/api/v1/items");
  });

  it("接続先を離れる要求には資格情報を載せない", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl, { getBearerToken: async () => "token" });

    await client.request({ path: "https://idp.example.test/default/token", schema });

    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).has("Authorization")).toBe(false);
  });

  it("絶対 URL を渡されたら base URL へ繋がない", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    await client.request({ path: "https://idp.example.test/default/token", schema });

    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://idp.example.test/default/token");
  });

  it("並びで渡した値を同じキーの繰り返しにする", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    await client.request({
      path: "/v1/items",
      searchParams: { tag: ["a", "b"], state: [] },
      schema,
    });

    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://api.example.test/v1/items?tag=a&tag=b");
  });

  it("public な口では再検証のタグを渡す", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createPublicClient(fetchImpl);

    await client.request({ path: "/v1/items", schema, tags: ["items"] });

    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ next: { tags: ["items"] } });
  });

  it("public な口ではキャッシュの指定を渡す", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createPublicClient(fetchImpl);

    await client.request({ path: "/v1/items", schema, cache: "force-cache" });

    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ cache: "force-cache" });
  });

  it("確立中の口では解決済みの Bearer を載せる", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createHttpClient({
      scope: "user-scoped",
      baseUrl: "https://api.example.test",
      maxUrlBytes: MAX_URL_BYTES,
      profile,
      fetchImpl,
      bearerToken: "establishing-token",
    });

    await client.request({ path: "/v1/users/me/roles", schema });

    expect(fetchImpl.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: "Bearer establishing-token",
    });
  });

  it("本文があれば JSON として送る", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    await client.request({
      path: "/v1/items",
      method: "POST",
      body: { name: "名前" },
      schema,
    });

    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
      body: '{"name":"名前"}',
      headers: { "Content-Type": "application/json" },
    });
  });

  it("form を指定すれば URL 符号化して送る", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    await client.request({
      path: "/token",
      method: "POST",
      form: { grant_type: "authorization_code", code: "a b" },
      schema,
    });

    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
      body: "grant_type=authorization_code&code=a+b",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
  });

  it("multipart を指定すれば FormData をそのまま送る", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);
    const multipart = new FormData();

    multipart.append("file", new File(["x"], "a.png", { type: "image/png" }));

    await client.request({ method: "POST", path: "/uploads", multipart, schema });

    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe(multipart);
  });

  it("multipart には Content-Type を付けない。境界文字列を決めるのは runtime のため", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);
    const multipart = new FormData();

    multipart.append("file", new File(["x"], "a.png", { type: "image/png" }));

    await client.request({ method: "POST", path: "/uploads", multipart, schema });

    const headers = fetchImpl.mock.calls[0]?.[1]?.headers;

    expect(headers).not.toHaveProperty("Content-Type");
  });

  it("本文が無ければ Content-Type を付けない", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    await client.request({ path: "/v1/items", schema });

    expect(fetchImpl.mock.calls[0]?.[1]?.headers).not.toHaveProperty("Content-Type");
  });

  it("204 は本文を読まず、本文を持たない契約として通す", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const client = createClient(fetchImpl);

    await expect(
      client.request({ path: "/v1/items/1", method: "DELETE", schema: z.void() }),
    ).resolves.toBeUndefined();
  });

  it("Bearer の取得口を渡さない接続先へ認証ヘッダを付けない", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    await client.request({ path: "/v1/items", schema });

    expect(fetchImpl.mock.calls[0]?.[1]?.headers).not.toHaveProperty("Authorization");
  });

  it("Bearer を解決できたら Authorization を付ける", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl, { getBearerToken: async () => "access-token" });

    await client.request({ path: "/v1/items", schema });

    expect(fetchImpl.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: "Bearer access-token",
    });
  });

  it("Bearer の解決を試行ごとに繰り返さない", async () => {
    const getBearerToken = vi.fn(async () => "access-token");
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(503, {}))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl, { getBearerToken });

    await client.request({ path: "/v1/items", schema });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(getBearerToken).toHaveBeenCalledOnce();
  });

  it("5xx のあとに成功すれば結果を返す", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(503, {}))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    await expect(client.request({ path: "/v1/ping", schema })).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("接続に失敗しても再試行する", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("接続できません"))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    await expect(client.request({ path: "/v1/ping", schema })).resolves.toEqual({ ok: true });
  });

  it("Retry-After が日時なら壁時計との差を待ち時間に使う", async () => {
    const sleep = vi.fn(async () => {});
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(503, {}, { "Retry-After": "Fri, 07 Aug 2026 00:00:03 GMT" }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl, {
      sleep,
      wallClockNow: () => Date.parse("2026-08-07T00:00:00.000Z"),
      profile: { ...profile, overallTimeoutMs: 10_000 },
    });

    await client.request({ path: "/v1/ping", schema });

    expect(sleep).toHaveBeenCalledWith(3_000);
  });

  it("Retry-After の指示を待ち時間に使う", async () => {
    const sleep = vi.fn(async () => {});
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(503, {}, { "Retry-After": "2" }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl, {
      sleep,
      profile: { ...profile, overallTimeoutMs: 10_000 },
    });

    await client.request({ path: "/v1/ping", schema });

    expect(sleep).toHaveBeenCalledWith(2_000);
  });

  it("待ち時間の指定が無ければ、回を追って延びる時間を待ってから再試行する", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(503, {}))
      .mockResolvedValueOnce(jsonResponse(503, {}))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    const client = createHttpClient({
      scope: "public",
      baseUrl: "https://api.example.test",
      maxUrlBytes: MAX_URL_BYTES,
      profile: DEFAULT_PROFILE,
      fetchImpl,
      now: () => 0,
      random: () => 0.5,
    });

    const settled = Promise.allSettled([client.request({ path: "/v1/ping", schema })]);

    await vi.advanceTimersByTimeAsync(49);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(99);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    await expect(settled).resolves.toEqual([{ status: "fulfilled", value: { ok: true } }]);
  });

  it("冪等の宣言があれば POST も再試行する", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(503, {}))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    await client.request({ path: "/v1/items", method: "POST", idempotent: true, schema });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("呼び出し固有のヘッダを送る", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    await client.request({ path: "/v1/ping", headers: { "X-Session-Token": "token" }, schema });

    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
      headers: expect.objectContaining({ "X-Session-Token": "token" }),
    });
  });

  it("認証を任意にした要求は、資格情報が無くても認証なしで送る", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl, { getBearerToken: async () => null });

    await expect(
      client.request({ path: "/v1/ping", schema, allowAnonymous: true }),
    ).resolves.toEqual({ ok: true });
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
      headers: expect.not.objectContaining({ Authorization: expect.anything() }),
    });
  });

  it("認証を任意にした要求でも、取得できた資格情報は載せる", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl, { getBearerToken: async () => "token" });

    await client.request({ path: "/v1/ping", schema, allowAnonymous: true });

    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
      headers: expect.objectContaining({ Authorization: "Bearer token" }),
    });
  });

  it("区間の途中にある点は落とさない", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    await client.request({ path: "/v1/items/a..b/ship", schema });

    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://api.example.test/v1/items/a..b/ship");
  });

  it("確立中の口でも、接続先を離れる要求には資格情報を載せない", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createHttpClient({
      scope: "user-scoped",
      baseUrl: "https://api.example.test",
      maxUrlBytes: MAX_URL_BYTES,
      profile,
      fetchImpl,
      bearerToken: "establishing-token",
    });

    await client.request({ path: "https://idp.example.test/token", schema });

    expect(fetchImpl.mock.calls[0]?.[1]?.headers).not.toHaveProperty("Authorization");
  });

  // ----- 異常系 -----
  it("user-scoped な口へキャッシュ指定を与えたら、送らずに invalid-argument で落とす", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createEscapedClient(fetchImpl);

    expect(
      await kindOf(() => client.request({ path: "/v1/users/me", schema, cache: "force-cache" })),
    ).toBe(ErrorKind.INVALID_ARGUMENT);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("user-scoped な口へ再検証のタグを与えたら、送らずに invalid-argument で落とす", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createEscapedClient(fetchImpl);

    expect(
      await kindOf(() => client.request({ path: "/v1/users/me", schema, tags: ["users"] })),
    ).toBe(ErrorKind.INVALID_ARGUMENT);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("呼び出しごとの指定に資格情報のヘッダを置いたら、送らずに invalid-argument で落とす", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    expect(
      await kindOf(() =>
        client.request({ path: "/v1/items", schema, headers: { authorization: "Bearer x" } }),
      ),
    ).toBe(ErrorKind.INVALID_ARGUMENT);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("路を畳む区間を含む path を、送らずに invalid-argument で落とす", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    expect(
      await kindOf(() =>
        client.request({ path: `/v1/items/${encodeURIComponent("..")}/ship`, schema }),
      ),
    ).toBe(ErrorKind.INVALID_ARGUMENT);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("路の末尾で畳む区間も落とす", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    expect(await kindOf(() => client.request({ path: "/v1/items/..", schema }))).toBe(
      ErrorKind.INVALID_ARGUMENT,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("路の先頭が畳む区間でも落とす", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    expect(await kindOf(() => client.request({ path: "../v1/items", schema }))).toBe(
      ErrorKind.INVALID_ARGUMENT,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("現在地を指す区間も落とす", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl);

    expect(await kindOf(() => client.request({ path: "/v1/items/./ship", schema }))).toBe(
      ErrorKind.INVALID_ARGUMENT,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("予算を超えた URL を、送らずに uri-too-long で落とす", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl, { maxUrlBytes: 60 });

    expect(
      await kindOf(() =>
        client.request({ path: "/v1/items", searchParams: { keyword: "x".repeat(100) }, schema }),
      ),
    ).toBe(ErrorKind.URI_TOO_LONG);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("base URL のパスを含めた合成後の長さで予算を判定する", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl, {
      baseUrl: "https://api.example.test/very/long/prefix",
      maxUrlBytes: 20,
    });

    expect(await kindOf(() => client.request({ path: "/v1/items", schema }))).toBe(
      ErrorKind.URI_TOO_LONG,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  describe("画面を開いた人としての書き込み", () => {
    const spec = {
      path: "/v1/ping",
      method: "POST",
      viewer: SCREEN_PERSON,
      schema,
    } as const;
    const writer = (
      fetchImpl: typeof fetch,
      authorizeWrite: typeof authorizeViewer,
      getBearerToken = vi.fn(async () => "read-token"),
    ) =>
      createHttpClient({
        scope: "user-scoped",
        baseUrl: "https://api.example.test",
        maxUrlBytes: MAX_URL_BYTES,
        profile,
        fetchImpl,
        getBearerToken,
        authorizeWrite,
        random: () => 0,
        sleep: async () => {},
      });
    const authorizationOf = (
      fetchImpl: { mock: { calls: Parameters<typeof fetch>[] } },
      attempt = 0,
    ) => new Headers(fetchImpl.mock.calls[attempt]?.[1]?.headers).get("Authorization");

    it("照合が返した資格情報だけを載せ、読み取りの資格情報は取りに行かない", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
      const authorizeWrite = vi.fn<typeof authorizeViewer>(async () => "write-token");
      const getBearerToken = vi.fn(async () => "read-token");
      const guest = { reference: null } as const;

      await writer(fetchImpl, authorizeWrite, getBearerToken).request({ ...spec, guest });

      expect(authorizeWrite).toHaveBeenCalledWith(SCREEN_PERSON, guest);
      expect(authorizationOf(fetchImpl)).toBe("Bearer write-token");
      expect(getBearerToken).not.toHaveBeenCalled();
    });

    it("ログインしていない人として通ったら、資格情報を載せない", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));

      await writer(fetchImpl, async () => null).request(spec);

      expect(authorizationOf(fetchImpl)).toBeNull();
    });

    it("再試行しても、照合は 1 度だけ行い、同じ資格情報で送る", async () => {
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse(503, {}))
        .mockResolvedValue(jsonResponse(200, { ok: true }));
      const authorizeWrite = vi.fn<typeof authorizeViewer>(async () => "write-token");

      const getBearerToken = vi.fn(async () => "read-token");

      await writer(fetchImpl, authorizeWrite, getBearerToken).request({
        ...spec,
        idempotent: true,
      });

      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(authorizationOf(fetchImpl, 0)).toBe("Bearer write-token");
      expect(authorizationOf(fetchImpl, 1)).toBe("Bearer write-token");
      expect(authorizeWrite).toHaveBeenCalledOnce();
      expect(getBearerToken).not.toHaveBeenCalled();
    });

    it("接続先を離れる要求も照合し、資格情報は載せない", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
      const authorizeWrite = vi.fn<typeof authorizeViewer>(async () => "write-token");

      await writer(fetchImpl, authorizeWrite).request({
        ...spec,
        path: "https://other.example.test/v1/ping",
      });

      expect(authorizeWrite).toHaveBeenCalledOnce();
      expect(authorizationOf(fetchImpl)).toBeNull();
    });

    it("照合で断られたら、送らずにその失敗を返す", async () => {
      const fetchImpl = vi.fn<typeof fetch>();
      const refusal = createAppError(ErrorKind.VIEWER_CHANGED);

      await expect(writer(fetchImpl, () => Promise.reject(refusal)).request(spec)).rejects.toBe(
        refusal,
      );
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it("照合の口を持たない client は、型を外して渡されても送らない", async () => {
      const fetchImpl = vi.fn<typeof fetch>();

      await expect(createClient(fetchImpl).request(spec)).rejects.toSatisfy(
        (error: unknown) => findAppError(error)?.kind === ErrorKind.INTERNAL,
      );
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it("照合の口を持たない client の失敗に、送り先のクエリの値を残さない", async () => {
      const client = createClient(vi.fn<typeof fetch>());

      expect(await causeOf(() => client.request({ ...spec, path: QUERIED_TARGET }))).toStrictEqual(
        new Error("この client は画面を開いた人として送れません: /v1/items"),
      );
    });

    it("接続先が返した 412 は、画面を開いた人が変わったこととして扱わない", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(412, {}));

      await expect(writer(fetchImpl, async () => "write-token").request(spec)).rejects.toSatisfy(
        (error: unknown) => findAppError(error)?.kind === ErrorKind.INTERNAL,
      );
    });
  });

  it("予算を超えた要求では Bearer の解決を試みない", async () => {
    const getBearerToken = vi.fn(async () => "token");
    const client = createClient(
      vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true })),
      {
        maxUrlBytes: 60,
        getBearerToken,
      },
    );

    await kindOf(() =>
      client.request({ path: "/v1/items", searchParams: { keyword: "x".repeat(100) }, schema }),
    );

    expect(getBearerToken).not.toHaveBeenCalled();
  });

  it("予算を超えた要求では遮断器を進めない", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl, { maxUrlBytes: 60 });
    const tooLong = { path: "/v1/items", searchParams: { keyword: "x".repeat(100) }, schema };

    await kindOf(() => client.request(tooLong));
    await kindOf(() => client.request(tooLong));

    await expect(client.request({ path: "/v1/items", schema })).resolves.toEqual({ ok: true });
  });

  it("認証を任意にしていない要求で Bearer を解決できないとき、送らずに未認証で落とす", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, { ok: true }));
    const client = createClient(fetchImpl, { getBearerToken: async () => null });

    expect(await kindOf(() => client.request({ path: "/v1/items", schema }))).toBe(
      ErrorKind.UNAUTHENTICATED,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("生の status を漏らさず分類で落とす", async () => {
    const client = createClient(vi.fn(async () => jsonResponse(404, {})));

    expect(await kindOf(() => client.request({ path: "/v1/items/1", schema }))).toBe(
      ErrorKind.NOT_FOUND,
    );
  });

  it("接続先が名指しした項目名を、失敗に載せて渡す", async () => {
    const client = createClient(
      vi.fn(async () => jsonResponse(422, { code: "VALIDATION_FAILED", details: ["email"] })),
    );

    expect(await detailsOf(() => client.request({ path: "/v1/users/1", schema }))).toEqual([
      "email",
    ]);
  });

  it("項目を名指ししていない 422 では詳細を載せない", async () => {
    const client = createClient(
      vi.fn(async () => jsonResponse(422, { code: "VALIDATION_FAILED" })),
    );

    expect(await detailsOf(() => client.request({ path: "/v1/users/1", schema }))).toEqual([]);
  });

  it("詳細を宣言していない status では本文を読まない", async () => {
    const client = createClient(vi.fn(async () => jsonResponse(409, { details: ["email"] })));

    expect(await detailsOf(() => client.request({ path: "/v1/users/1", schema }))).toEqual([]);
  });

  it("同じキーを別の本文に使ったという 422 は、前の結果が分からないので internal にする", async () => {
    const client = createClient(vi.fn(async () => jsonResponse(422, KEY_REUSED)));

    expect(await kindOf(() => client.request({ path: "/v1/users/1", schema }))).toBe(
      ErrorKind.INTERNAL,
    );
  });

  it("本文が JSON でない 422 でも、分類をすり替えない", async () => {
    const client = createClient(
      vi.fn(async () => new Response("<html>Gateway</html>", { status: 422 })),
    );

    expect(await kindOf(() => client.request({ path: "/v1/users/1", schema }))).toBe(
      ErrorKind.VALIDATION,
    );
  });

  it("本文が JSON でない 422 では詳細を載せない", async () => {
    const client = createClient(
      vi.fn(async () => new Response("<html>Gateway</html>", { status: 422 })),
    );

    expect(await detailsOf(() => client.request({ path: "/v1/users/1", schema }))).toEqual([]);
  });

  it("契約と違う形の詳細は載せない", async () => {
    const client = createClient(vi.fn(async () => jsonResponse(422, { details: [{ name: 1 }] })));

    expect(await detailsOf(() => client.request({ path: "/v1/users/1", schema }))).toEqual([]);
  });

  it("要求が誤っている 4xx を再試行しない", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(400, {}));
    const client = createClient(fetchImpl);

    await kindOf(() => client.request({ path: "/v1/items", schema }));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  describe("前の試行の結果未確定を保つ宣言", () => {
    const keyed = {
      path: "/v1/items",
      method: "POST",
      idempotent: true,
      keepsOpenOutcome: true,
      schema,
    } as const;

    it.each([
      { outcomes: [NO_RESPONSE, 409], kind: ErrorKind.UNAVAILABLE },
      { outcomes: [500, 409], kind: ErrorKind.INTERNAL },
      { outcomes: [500, 429, 409], kind: ErrorKind.TOO_MANY_REQUESTS },
      { outcomes: [NO_RESPONSE, 501, 409], kind: ErrorKind.UNAVAILABLE },
      { outcomes: [NO_RESPONSE, 501, 501], kind: ErrorKind.UNAVAILABLE },
    ] as const)(
      "$outcomes の順に受けたら、結果の定まらない最後の試行の分類 $kind で投げる",
      async ({ outcomes, kind }) => {
        const fetchImpl = respondingInOrder(...outcomes);

        expect(
          await kindOf(() => createClient(fetchImpl, { profile: neverCutOff }).request(keyed)),
        ).toBe(kind);
        expect(fetchImpl).toHaveBeenCalledTimes(outcomes.length);
      },
    );

    it.each([
      { outcomes: [409], kind: ErrorKind.CONFLICT },
      { outcomes: [501, 409], kind: ErrorKind.CONFLICT },
      { outcomes: [501, 501, 501], kind: ErrorKind.UNIMPLEMENTED },
      { outcomes: [NO_RESPONSE, 404], kind: ErrorKind.NOT_FOUND },
      { outcomes: [NO_RESPONSE, 422], kind: ErrorKind.VALIDATION },
    ] as const)(
      "$outcomes の順に受けたら、最後の応答の分類 $kind で投げる",
      async ({ outcomes, kind }) => {
        const fetchImpl = respondingInOrder(...outcomes);

        expect(
          await kindOf(() => createClient(fetchImpl, { profile: neverCutOff }).request(keyed)),
        ).toBe(kind);
        expect(fetchImpl).toHaveBeenCalledTimes(outcomes.length);
      },
    );

    it("再送が受けた status と、結果の定まらない試行の失敗の両方を cause に残す", async () => {
      const cause = await causeOf(() =>
        createClient(respondingInOrder(NO_RESPONSE, 409)).request(keyed),
      );

      expect(cause).toMatchObject({
        message: expect.stringContaining("409"),
        cause: expect.objectContaining({ message: NO_RESPONSE }),
      });
    });

    it.each([
      { path: "/v1/items/1", method: "PUT" },
      { path: "/v1/items", method: "POST", idempotent: true },
    ] as const)(
      "宣言の無い $method では、再送への 409 をそのまま競合として投げる",
      async (undeclared) => {
        const fetchImpl = respondingInOrder(NO_RESPONSE, 409);

        expect(await kindOf(() => createClient(fetchImpl).request({ ...undeclared, schema }))).toBe(
          ErrorKind.CONFLICT,
        );
        expect(fetchImpl).toHaveBeenCalledTimes(2);
      },
    );

    it.each([
      { header: IDEMPOTENCY_KEY_HEADER, status: 403, kind: ErrorKind.UNAVAILABLE },
      { header: IDEMPOTENCY_KEY_HEADER.toLowerCase(), status: 403, kind: ErrorKind.UNAVAILABLE },
      { header: IDEMPOTENCY_KEY_HEADER, status: 409, kind: ErrorKind.CONFLICT },
      { header: "X-Other", status: 403, kind: ErrorKind.PERMISSION_DENIED },
    ])(
      "宣言が無く $header を載せた要求では、再送への $status で送るのをやめ、$kind で投げる",
      async ({ header, status, kind }) => {
        const fetchImpl = respondingInOrder(NO_RESPONSE, status);

        expect(
          await kindOf(() =>
            createClient(fetchImpl, { profile: neverCutOff }).request({
              ...post,
              idempotent: true,
              headers: { [header]: "key" },
            }),
          ),
        ).toBe(kind);
        expect(fetchImpl).toHaveBeenCalledTimes(2);
      },
    );

    it("ヘッダーの値の検証は fetch に任せ、拒まれたら送れなかった失敗の分類で投げる", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
        const sent = new Headers(init?.headers);

        return jsonResponse(200, { ok: sent.has("X-Other") });
      });
      const send = (value: string) =>
        createClient(fetchImpl).request({ ...post, headers: { "X-Other": value } });

      await expect(send("ab")).resolves.toEqual({ ok: true });
      expect(await kindOf(() => send("a\nb"))).toBe(ErrorKind.UNAVAILABLE);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it.each([
      { header: IDEMPOTENCY_KEY_HEADER, kind: ErrorKind.UNAVAILABLE },
      { header: "X-Other", kind: ErrorKind.UNIMPLEMENTED },
    ])(
      "宣言が無く $header を載せた要求では、再送への 501 の後も送り直し、続けば $kind で投げる",
      async ({ header, kind }) => {
        const keyedOnly = { ...post, idempotent: true, headers: { [header]: "key" } } as const;
        const recovering = respondingInOrder(NO_RESPONSE, 501);
        recovering.mockResolvedValueOnce(jsonResponse(200, { ok: true }));
        const failing = respondingInOrder(NO_RESPONSE, 501, 501);

        await expect(
          createClient(recovering, { profile: neverCutOff }).request(keyedOnly),
        ).resolves.toEqual({ ok: true });
        expect(
          await kindOf(() => createClient(failing, { profile: neverCutOff }).request(keyedOnly)),
        ).toBe(kind);
        expect(failing).toHaveBeenCalledTimes(3);
      },
    );

    it("結果の定まらない試行のあとに再送が成功したら、その値を返す", async () => {
      const fetchImpl = respondingInOrder(NO_RESPONSE);
      fetchImpl.mockResolvedValueOnce(jsonResponse(200, { ok: true }));

      await expect(
        createClient(fetchImpl, { profile: neverCutOff }).request(keyed),
      ).resolves.toEqual({ ok: true });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it("前の要求で残った結果未確定を、次の要求が受けた 409 に持ち越さない", async () => {
      const client = createClient(respondingInOrder(NO_RESPONSE, 409, 409), {
        profile: DEFAULT_PROFILE,
      });

      expect(await kindOf(() => client.request(keyed))).toBe(ErrorKind.UNAVAILABLE);
      expect(await kindOf(() => client.request(keyed))).toBe(ErrorKind.CONFLICT);
    });

    it("再送が受けた 409 の本文を読まない", async () => {
      const conflicted = jsonResponse(409, { details: ["email"] });
      const fetchImpl = respondingInOrder(NO_RESPONSE);
      fetchImpl.mockResolvedValueOnce(conflicted);

      expect(
        await kindOf(() => createClient(fetchImpl, { profile: neverCutOff }).request(keyed)),
      ).toBe(ErrorKind.UNAVAILABLE);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(conflicted.bodyUsed).toBe(false);
    });
  });

  it("宣言の無い POST を再試行しない", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(503, {}));
    const client = createClient(fetchImpl);

    await kindOf(() => client.request({ path: "/v1/items", method: "POST", schema }));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("契約と一致しない応答を internal として扱う", async () => {
    const client = createClient(vi.fn(async () => jsonResponse(200, { ok: "はい" })));

    expect(await kindOf(() => client.request({ path: "/v1/ping", schema }))).toBe(
      ErrorKind.INTERNAL,
    );
  });

  it("試行の上限で打ち切る", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(503, {}));
    const client = createClient(fetchImpl, { profile: neverCutOff });

    expect(await kindOf(() => client.request({ path: "/v1/ping", schema }))).toBe(
      ErrorKind.UNAVAILABLE,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(profile.maxAttempts);
  });

  it("全体の期限を越える待ちを挟まず諦める", async () => {
    const sleep = vi.fn(async () => {});
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(503, {}, { "Retry-After": "60" }),
    );
    const client = createClient(fetchImpl, { sleep });

    await kindOf(() => client.request({ path: "/v1/ping", schema }));

    expect(sleep).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("経過時間だけで期限に達したら、待ちが短くても諦める", async () => {
    const now = vi.fn(() => 0);

    now.mockReturnValueOnce(0).mockReturnValue(profile.overallTimeoutMs);

    const sleep = vi.fn(async () => {});
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(503, {}));
    const client = createClient(fetchImpl, { now, sleep });

    await kindOf(() => client.request({ path: "/v1/ping", schema }));

    expect(sleep).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("Error の失敗は原因をそのまま残す", async () => {
    const cause = new Error("接続できません");

    expect(
      await causeOf(() =>
        createClient(
          vi.fn(async () => {
            throw cause;
          }),
        ).request({ path: "/v1/ping", schema }),
      ),
    ).toBe(cause);
  });

  it("期限の前に中断された通信は、応答の無い失敗として再試行する", async () => {
    const fetchImpl = respondingInOrder(ABORTED, ABORTED, ABORTED);
    const client = createClient(fetchImpl, { profile: neverCutOff });

    expect(await kindOf(() => client.request(get))).toBe(ErrorKind.UNAVAILABLE);
    expect(fetchImpl).toHaveBeenCalledTimes(profile.maxAttempts);
  });

  it("全体の期限を過ぎた中断を canceled として扱う", async () => {
    const client = createClient(
      // 期限そのものを待ってから失敗する。実時間の長さで競争させると、どちらが先に来るかを
      // ホストの混み具合が決める。
      vi.fn(async (_url, init) => {
        await new Promise((resolve) => {
          init?.signal?.addEventListener("abort", resolve, { once: true });
        });

        throw new DOMException("中断されました", "AbortError");
      }),
      { profile: { ...profile, overallTimeoutMs: 1 } },
    );

    expect(await kindOf(() => client.request({ path: "/v1/ping", schema }))).toBe(
      ErrorKind.CANCELED,
    );
  });

  it("Error でない失敗は文字列を残した Error へ包んで落とす", async () => {
    const disconnect = () => createClient(vi.fn(async () => Promise.reject("切断")));

    expect(await kindOf(() => disconnect().request({ path: "/v1/ping", schema }))).toBe(
      ErrorKind.UNAVAILABLE,
    );
    expect(await causeOf(() => disconnect().request({ path: "/v1/ping", schema }))).toStrictEqual(
      new Error("切断"),
    );
  });

  it.each([
    { outcome: BODY_CUT, reason: "Error", kind: ErrorKind.UNAVAILABLE },
    { outcome: BODY_TIMED_OUT, reason: "TimeoutError", kind: ErrorKind.UNAVAILABLE },
    { outcome: NOT_JSON, reason: "SyntaxError", kind: ErrorKind.INTERNAL },
  ] as const)(
    "$outcomeは、送り先と状態コードと種類だけを残した $kind として落とす",
    async ({ outcome, reason, kind }) => {
      const send = () => createClient(() => respondWith(outcome)).request(get);

      expect(await kindOf(send)).toBe(kind);
      expect(await causeOf(send)).toStrictEqual(
        new Error(`応答を読めませんでした: /v1/items（200、${reason}）`),
      );
    },
  );

  it("読めなかった応答の失敗には、送り先のクエリを残さない", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response("<html>"));
    const target = "https://idp.example.test/token?tenant=demo";
    const send = () => createClient(fetchImpl).request({ path: target, schema });

    expect(await causeOf(send)).toStrictEqual(
      new Error("応答を読めませんでした: /token（200、SyntaxError）"),
    );
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(target);
  });

  it.each([
    { name: "応答なし", outcomes: [NO_RESPONSE], cause: NO_RESPONSE },
    {
      name: "本文が途中で切れた応答",
      outcomes: [BODY_CUT],
      cause: "応答を読めませんでした: /v1/items",
    },
    {
      name: "本文が途中で切れた後に拒まれた再送",
      outcomes: [BODY_CUT, 403],
      cause: "/v1/items の再送が",
    },
    { name: "拒まれた要求", outcomes: [403], cause: "POST /v1/items が失敗しました" },
    { name: "契約と違う形の応答", outcomes: [204], cause: "応答が契約と一致しません: /v1/items" },
  ] as const)("$nameの失敗に、送り先のクエリの値を残さない", async ({ outcomes, cause }) => {
    const fetchImpl = respondingInOrder(...outcomes);
    const error = await createClient(fetchImpl, {
      profile: { ...neverCutOff, maxAttempts: outcomes.length },
    })
      .request({
        ...keyedPost,
        path: QUERIED_TARGET,
        searchParams: { keyword: QUERY_VALUE },
        headers: { [IDEMPOTENCY_KEY_HEADER]: "key-1" },
      })
      .catch((thrown: unknown) => thrown);

    expect(fetchImpl.mock.calls[0]?.[0]).toContain(QUERY_VALUE);
    expect(findAppError(error)?.cause).toMatchObject({ message: expect.stringContaining(cause) });
    expect(inspect(error, { depth: null })).not.toContain(QUERY_VALUE);
  });

  it("遮断中の失敗に、送り先のクエリの値を残さない", async () => {
    const client = createClient(respondingInOrder(503, 503), { profile: cutOffAtHalf });
    await settle(client, 2);

    expect(await causeOf(() => client.request({ ...get, path: QUERIED_TARGET }))).toStrictEqual(
      new Error("接続先が遮断されています: /v1/items"),
    );
  });

  it("認証が要る要求の失敗に、送り先のクエリの値を残さない", async () => {
    const client = createClient(respondingInOrder(), { getBearerToken: async () => null });

    expect(
      await causeOf(() => client.request({ ...get, searchParams: { keyword: QUERY_VALUE } })),
    ).toStrictEqual(new Error("認証が要る要求です: /v1/items"));
  });

  it("Error でない値で読み取りが止まっても、その型だけを残す", async () => {
    const stop = () => new ReadableStream({ start: (body) => body.error("切断") });
    const send = () => createClient(async () => new Response(stop())).request(get);

    expect(await causeOf(send)).toStrictEqual(
      new Error("応答を読めませんでした: /v1/items（200、string）"),
    );
  });

  it("読めなかった応答の失敗を記録すると、送り先と状態コードと種類だけが出る", async () => {
    const body = "応答の本文";
    const output = new PassThrough();
    const error = await createClient(async () => new Response(body))
      .request(get)
      .catch((thrown: unknown) => thrown);

    createLogger({ level: LogLevel.WARN, destination: output }).warn("取得できません", {
      error: String(error),
      cause: String(findAppError(error)?.cause),
    });

    expect(JSON.parse(String(output.read()))).toMatchObject({
      error: "AppError: internal",
      cause: "Error: 応答を読めませんでした: /v1/items（200、SyntaxError）",
    });
    expect(inspect(error, { depth: null })).not.toContain(body);
  });

  it("遮断中は接続せずに落とす", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(503, {}));
    const client = createClient(fetchImpl);

    await kindOf(() => client.request({ path: "/v1/ping", schema }));
    const callsBeforeBreak = fetchImpl.mock.calls.length;
    const kind = await kindOf(() => client.request({ path: "/v1/ping", schema }));

    expect(kind).toBe(ErrorKind.UNAVAILABLE);
    expect(fetchImpl).toHaveBeenCalledTimes(callsBeforeBreak);
  });

  it("予算を使い切ったら再試行しない", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(503, {}));
    const client = createClient(fetchImpl, {
      profile: { ...profile, breaker: { ...profile.breaker, sampleSize: 1_000 } },
    });
    const attemptsPerRequest: number[] = [];

    for (let count = 0; count < 3; count += 1) {
      const before = fetchImpl.mock.calls.length;

      await kindOf(() => client.request({ path: "/v1/ping", schema }));
      attemptsPerRequest.push(fetchImpl.mock.calls.length - before);
    }

    expect(attemptsPerRequest).toEqual([profile.maxAttempts, 2, 1]);
  });

  // ----- 試行の結果の数え方 -----
  it.each(COUNTED_AS_SUCCESS)(
    "$outcome（$by）は、遮断器の成功に数える",
    async ({ outcome, by: _, ...overrides }) => {
      expect(await isCutOffAfter([outcome, outcome], overrides)).toBe(false);
      expect(await isCutOffAfter([outcome, 503], overrides)).toBe(true);
    },
  );

  it.each(COUNTED_AS_SUCCESS)(
    "$outcome（$by）は、予算を 1 回分だけ回復させる",
    async ({ outcome, by: _, ...overrides }) => {
      expect(await isRetriedAfter([503, 503, 503, 503, outcome], overrides)).toBe(true);
      expect(await isRetriedAfter([503, 503, 503, 503, 503, outcome], overrides)).toBe(false);
    },
  );

  it.each(THROTTLED)(
    "$outcome（$by）は、遮断器では数えない",
    async ({ outcome, by: _, ...overrides }) => {
      expect(await isCutOffAfter([outcome, outcome], overrides)).toBe(false);
      expect(await isCutOffAfter([outcome, 503], overrides)).toBe(false);
    },
  );

  it.each(COUNTED_AS_FAILURE)(
    "$outcome（$by）は、遮断器の失敗に数える",
    async ({ outcome, by: _, ...overrides }) => {
      expect(await isCutOffAfter([outcome, outcome], overrides)).toBe(true);
    },
  );

  it.each([...THROTTLED, ...COUNTED_AS_FAILURE])(
    "$outcome（$by）は、予算を 1 回分だけ減らす",
    async ({ outcome, by: _, ...overrides }) => {
      expect(await isRetriedAfter([503, 503, outcome], overrides)).toBe(true);
      expect(await isRetriedAfter([503, 503, 503, outcome], overrides)).toBe(false);
    },
  );

  it("1 回分の期限だけが過ぎたら、その試行だけを中断して再送する", async () => {
    const attempts: AbortController[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      if (ms === profile.perAttemptTimeoutMs) attempts.push(controller);

      return controller.signal;
    });
    const fetchImpl = respondingInOrder();
    fetchImpl.mockImplementationOnce((...call) => {
      const aborted = waitForAbort(...call);
      attempts.at(-1)?.abort(new DOMException("期限", "TimeoutError"));

      return aborted;
    });
    fetchImpl.mockImplementationOnce(() => respondWith(200));

    await expect(createClient(fetchImpl).request(get)).resolves.toEqual({ ok: true });
    expect(attempts).toHaveLength(2);
    expect(fetchImpl.mock.calls.map(([, init]) => init?.signal?.aborted)).toEqual([true, false]);
  });

  it("全体の期限で中断した試行も、遮断器の失敗に数える", async () => {
    const fetchImpl = vi.fn<typeof fetch>(waitForAbort);
    const client = createClient(fetchImpl, { profile: { ...cutOffAtHalf, overallTimeoutMs: 1 } });

    await settle(client, 3);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([
    { name: "2 件の失敗の後なら、次の失敗は再送できる", failures: 2, retried: true },
    { name: "3 件の失敗の後なら、次の失敗は再送できない", failures: 3, retried: false },
  ])("全体の期限で中断した試行は、予算を 1 回分だけ減らす。$name", async (scenario) => {
    const expire = controlOverallTimeout();
    const fetchImpl = respondingInOrder(...Array.from({ length: scenario.failures }, () => 503));
    fetchImpl.mockImplementationOnce((...call) => {
      const aborted = waitForAbort(...call);
      expire();

      return aborted;
    });
    fetchImpl.mockImplementationOnce(() => respondWith(503));
    fetchImpl.mockImplementation(() => respondWith(200));
    const client = createClient(fetchImpl, { profile: neverCutOff });

    await settle(client, scenario.failures);
    expect(await kindOf(() => client.request(post))).toBe(ErrorKind.CANCELED);
    fetchImpl.mockClear();
    await client.request(get).catch(() => undefined);

    expect(fetchImpl).toHaveBeenCalledTimes(scenario.retried ? 2 : 1);
  });

  it.each([
    { thrown: 3, calls: 5 },
    { thrown: 4, calls: 5 },
  ])(
    "予算が残り少ないときに 429 を受けた要求は、残りに従って再試行する（それまでの失敗 $thrown 件）",
    async ({ thrown, calls }) => {
      const fetchImpl = respondingInOrder(...Array.from({ length: thrown }, () => 503), 429, 200);
      const client = createClient(fetchImpl, { profile: neverCutOff });

      await settle(client, thrown);
      const kind = await kindOf(() => client.request(get));

      expect(kind).toBe(thrown === 4 ? ErrorKind.TOO_MANY_REQUESTS : undefined);
      expect(fetchImpl).toHaveBeenCalledTimes(calls);
    },
  );

  it.each([
    { failureRate: 1, calls: 3 },
    { failureRate: 0.5, calls: 2 },
  ])(
    "応答なしの後の再送が 409 を受けたら、失敗 1 件と成功 1 件に数える（しきい値 $failureRate）",
    async ({ failureRate, calls }) => {
      const fetchImpl = respondingInOrder(NO_RESPONSE, 409, 200);
      const client = createClient(fetchImpl, {
        profile: { ...profile, breaker: { ...profile.breaker, failureRate } },
      });

      await client.request(keyedPost).catch(() => undefined);
      await settle(client, 1);

      expect(fetchImpl).toHaveBeenCalledTimes(calls);
    },
  );

  it("再送が受けた 409 は、予算を回復させる", async () => {
    const fetchImpl = respondingInOrder(503, 503, 503, NO_RESPONSE, 409, 503, 200);
    const client = createClient(fetchImpl, { profile: neverCutOff });

    await settle(client, 3);
    await client.request(keyedPost).catch(() => undefined);
    await client.request(get);

    expect(fetchImpl).toHaveBeenCalledTimes(7);
  });

  // ----- Next.js による取りやめ -----
  it.each([CALLED_OFF, NOT_FOUND, BODY_CALLED_OFF] as const)(
    "%s は、GET でも遮断器と予算のどちらにも数えない",
    async (outcome) => {
      const cutOff = respondingInOrder(outcome, outcome, 200);
      const cutOffClient = createClient(cutOff, { profile: cutOffAtHalf });
      await cutOffClient.request(get).catch(() => undefined);
      await cutOffClient.request(get).catch(() => undefined);
      await expect(cutOffClient.request(get)).resolves.toEqual({ ok: true });

      const budget = respondingInOrder(503, 503, 503, outcome, outcome, 503, 200);
      const budgetClient = createClient(budget, { profile: neverCutOff });
      await settle(budgetClient, 3);
      await budgetClient.request(get).catch(() => undefined);
      await budgetClient.request(get).catch(() => undefined);
      await expect(budgetClient.request(get)).resolves.toEqual({ ok: true });

      const failing = respondingInOrder(outcome, 503, 200);
      const failingClient = createClient(failing, { profile: cutOffAtHalf });
      await failingClient.request(get).catch(() => undefined);
      await settle(failingClient, 1);
      await expect(failingClient.request(post)).resolves.toEqual({ ok: true });

      const exhausted = respondingInOrder(503, 503, 503, 503, outcome, 503, 200);
      const exhaustedClient = createClient(exhausted, { profile: neverCutOff });
      await settle(exhaustedClient, 4);
      await exhaustedClient.request(get).catch(() => undefined);
      await exhaustedClient.request(get).catch(() => undefined);
      expect(exhausted).toHaveBeenCalledTimes(6);

      expect(await isCutOffAfter([outcome, 503])).toBe(false);
      expect(await isRetriedAfter([503, 503, 503, 503, outcome])).toBe(false);
    },
  );

  it.each([CALLED_OFF, NOT_FOUND] as const)(
    "%s は、再試行せず、届いたエラーそのものを投げる",
    async (outcome) => {
      const thrown = await FAILURES[outcome]().catch((error: unknown) => error);
      const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(thrown);

      await expect(createClient(fetchImpl).request(get)).rejects.toBe(thrown);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    },
  );

  it.each([CALLED_OFF, NOT_FOUND] as const)(
    "本文を読むあいだの%sは、届いたエラーそのものを投げる",
    async (outcome) => {
      const thrown = await FAILURES[outcome]().catch((error: unknown) => error);
      const stopped = new ReadableStream({ start: (body) => body.error(thrown) });
      const fetchImpl = vi.fn<typeof fetch>(async () => new Response(stopped));

      await expect(createClient(fetchImpl).request(get)).rejects.toBe(thrown);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    },
  );

  it.each(
    [
      { status: 409, reports: ["sent"] },
      { status: 422, reports: ["sent"] },
    ].flatMap((refusal) =>
      ([CALLED_OFF, NOT_FOUND] as const).map((outcome) => ({ ...refusal, outcome })),
    ),
  )(
    "$status の本文を読むあいだの$outcomeは、再送せず、届いたエラーそのものを投げる",
    async ({ status, reports, outcome }) => {
      const thrown = await FAILURES[outcome]().catch((error: unknown) => error);
      const stopped = new ReadableStream({ start: (body) => body.error(thrown) });
      const fetchImpl = vi.fn<typeof fetch>(async () => new Response(stopped, { status }));
      const onAttempt = vi.fn<(report: AttemptReport) => void>();

      await expect(createClient(fetchImpl).request({ ...keyedPost, onAttempt })).rejects.toBe(
        thrown,
      );
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(onAttempt.mock.calls.flat()).toEqual(reports);
    },
  );

  // ----- 遮断が明けた後の復帰の試行 -----
  it("復帰の試行の数を超えた同時の要求は、送らずに unavailable で落とす", async () => {
    const { client, fetchImpl } = await createHalfOpen({
      profile: { ...profile, breaker: { ...profile.breaker, halfOpenProbes: 3 } },
    });
    fetchImpl.mockImplementation(() => respondWith(200));

    const kinds = await Promise.all(
      Array.from({ length: 5 }, () => kindOf(() => client.request(post))),
    );

    expect(kinds).toEqual([
      undefined,
      undefined,
      undefined,
      ErrorKind.UNAVAILABLE,
      ErrorKind.UNAVAILABLE,
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    await settle(client, 5);
    expect(fetchImpl).toHaveBeenCalledTimes(8);
  });

  it("404 は、復帰の成功に数える", async () => {
    const { client, fetchImpl } = await createHalfOpen({}, 404, 503, 200);

    await settle(client, 3);

    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it.each([429, CALLED_OFF, NOT_FOUND, BODY_CALLED_OFF] as const)(
    "%s を受けた試行は、復帰に数えず、次の試行へ枠を返す",
    async (outcome) => {
      const { client, fetchImpl } = await createHalfOpen({}, outcome, outcome, 503, 200);

      await settle(client, 4);

      expect(fetchImpl).toHaveBeenCalledTimes(3);
    },
  );

  const WITHOUT_CREDENTIAL = [
    { name: "資格情報が無い", first: async () => null },
    { name: "資格情報の取得に失敗した", first: async () => Promise.reject(new Error("取得失敗")) },
  ];

  it.each(WITHOUT_CREDENTIAL)("$name 要求は、復帰の試行の枠を使わない", async ({ first }) => {
    const getBearerToken = vi.fn<() => Promise<string | null>>().mockResolvedValue("test");
    const { client, fetchImpl } = await createHalfOpen({ getBearerToken }, 200);
    getBearerToken.mockImplementationOnce(first);

    await settle(client, 1);
    expect(fetchImpl).not.toHaveBeenCalled();

    await expect(client.request(post)).resolves.toEqual({ ok: true });
  });

  it("資格情報の取得を待つ間は、復帰の試行の枠を使わない", async () => {
    const waiting = Promise.withResolvers<string | null>();
    const getBearerToken = vi.fn<() => Promise<string | null>>().mockResolvedValue("test");
    const { client, fetchImpl } = await createHalfOpen({ getBearerToken }, 200, 200);
    getBearerToken.mockReturnValueOnce(waiting.promise);

    const slow = client.request(post);
    try {
      await expect(client.request(post)).resolves.toEqual({ ok: true });
    } finally {
      waiting.resolve("test");
      await slow.catch(() => undefined);
    }

    await expect(slow).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("遮断中でも、資格情報が無ければ unauthenticated で落とす", async () => {
    const getBearerToken = vi.fn<() => Promise<string | null>>().mockResolvedValue("test");
    const fetchImpl = respondingInOrder(503, 503);
    const client = createClient(fetchImpl, { getBearerToken });
    await settle(client, 2);

    expect(await kindOf(() => client.request(post))).toBe(ErrorKind.UNAVAILABLE);
    getBearerToken.mockResolvedValue(null);
    expect(await kindOf(() => client.request(post))).toBe(ErrorKind.UNAUTHENTICATED);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("全体の期限は、資格情報を取り終えてから数える", async () => {
    let elapsed = 0;
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetchImpl = respondingInOrder(503, 200);
    const client = createClient(fetchImpl, {
      now: () => elapsed,
      profile: neverCutOff,
      getBearerToken: async () => {
        elapsed += profile.overallTimeoutMs * 2;
        expect(timeout).not.toHaveBeenCalled();
        return "test";
      },
    });

    await expect(client.request(get)).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("本文を受け取り終えるまで復帰の枠を使い、途中で切れたら復帰の失敗に数える", async () => {
    const { client, fetchImpl } = await createHalfOpen({});
    const reading = Promise.withResolvers<void>();
    const rest = Promise.withResolvers<void>();
    const body = new ReadableStream(
      {
        async pull(controller) {
          reading.resolve();
          await rest.promise;
          controller.error(new Error("切断"));
        },
      },
      { highWaterMark: 0 },
    );
    fetchImpl.mockImplementationOnce(async () => new Response(body));
    fetchImpl.mockImplementation(() => respondWith(200));
    const held = client.request(post).then(
      () => undefined,
      (error: unknown) => error,
    );

    try {
      await Promise.race([
        reading.promise,
        held.then((cause) => {
          throw new Error("本文を読む前に要求が終わった", { cause });
        }),
      ]);
      expect(await kindOf(() => client.request(post))).toBe(ErrorKind.UNAVAILABLE);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      rest.resolve();
      await held;
    }
    expect(await held).toMatchObject({ kind: ErrorKind.UNAVAILABLE });
    expect(await kindOf(() => client.request(post))).toBe(ErrorKind.UNAVAILABLE);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("遮断の前に送った要求の応答を、復帰の成功に数えない", async () => {
    let elapsed = 0;
    const late = Promise.withResolvers<Response>();
    const probe = Promise.withResolvers<Response>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(late.promise)
      .mockImplementationOnce(() => respondWith(503))
      .mockImplementationOnce(() => respondWith(503))
      .mockReturnValueOnce(probe.promise)
      .mockImplementation(() => respondWith(200));
    const client = createClient(fetchImpl, { now: () => elapsed, profile: oneProbe });

    const lateRequest = settle(client, 1);
    await settle(client, 2);
    elapsed = profile.breaker.openMs;
    const probeRequest = settle(client, 1);
    late.resolve(jsonResponse(404, {}));
    await lateRequest;
    probe.resolve(jsonResponse(503, {}));
    await probeRequest;

    expect(await kindOf(() => client.request(post))).toBe(ErrorKind.UNAVAILABLE);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  // ----- 再試行を待つ間の変化 -----
  it.each([
    { name: "遮断が始まった", failures: 2, profile },
    { name: "予算が尽きた", failures: 4, profile: neverCutOff },
  ])("待つ間に$nameら、再送せずに前の失敗を返す", async ({ failures, profile: used }) => {
    const fetchImpl = respondingInOrder(429, ...Array.from({ length: failures }, () => 503), 200);
    const client = createClient(fetchImpl, {
      profile: used,
      sleep: async () => settle(client, failures),
    });

    expect(await kindOf(() => client.request(get))).toBe(ErrorKind.TOO_MANY_REQUESTS);
    expect(fetchImpl).toHaveBeenCalledTimes(1 + failures);
  });

  it("待つ間に別の要求が復帰の枠を取ったら、再送せずに前の失敗を返す", async () => {
    const held = Promise.withResolvers<Response>();
    const others: Promise<unknown>[] = [];
    const { client, fetchImpl } = await createHalfOpen(
      {
        sleep: async () => {
          others.push(client.request(post).catch(() => undefined));
          await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
        },
      },
      429,
    );
    fetchImpl.mockReturnValueOnce(held.promise);
    fetchImpl.mockImplementation(() => respondWith(200));

    try {
      expect(await kindOf(() => client.request(get))).toBe(ErrorKind.TOO_MANY_REQUESTS);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      held.resolve(jsonResponse(200, { ok: true }));
      await Promise.all(others);
    }
  });

  it.each([
    { name: "1 ms 前なら、再送する", offset: -1, result: { ok: true }, calls: 2 },
    { name: "ちょうどなら、再送しない", offset: 0, result: ErrorKind.TOO_MANY_REQUESTS, calls: 1 },
    { name: "1 ms 後なら、再送しない", offset: 1, result: ErrorKind.TOO_MANY_REQUESTS, calls: 1 },
  ])("中断の通知が無くても、待った後の時計が全体の期限の$name", async (scenario) => {
    let elapsed = 0;
    const fetchImpl = respondingInOrder(429, 200);
    const client = createClient(fetchImpl, {
      now: () => elapsed,
      profile: neverCutOff,
      sleep: async () => {
        elapsed = neverCutOff.overallTimeoutMs + scenario.offset;
      },
    });

    const result = await client.request(get).catch((error: unknown) => findAppError(error)?.kind);

    expect(result).toEqual(scenario.result);
    expect(fetchImpl).toHaveBeenCalledTimes(scenario.calls);
  });

  it("JSON でない 200 は、送り直せる要求でも再送しない", async () => {
    const fetchImpl = respondingInOrder(NOT_JSON, 200);
    const client = createClient(fetchImpl, { profile: neverCutOff });

    expect(await kindOf(() => client.request(keyedPost))).toBe(ErrorKind.INTERNAL);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each(CUT_OFF_SUCCESSES)("%sを受けた読み取りは、再送して成功する", async (outcome) => {
    const fetchImpl = respondingInOrder(outcome, 200);
    const client = createClient(fetchImpl, { profile: neverCutOff });

    await expect(client.request(get)).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each(CUT_OFF_SUCCESSES)("%sが続いたら、試行の上限で unavailable にする", async (outcome) => {
    const fetchImpl = vi.fn<typeof fetch>(() => respondWith(outcome));
    const client = createClient(fetchImpl, { profile: neverCutOff });

    expect(await kindOf(() => client.request(get))).toBe(ErrorKind.UNAVAILABLE);
    expect(fetchImpl).toHaveBeenCalledTimes(neverCutOff.maxAttempts);
  });

  it.each(
    CUT_OFF_SUCCESSES.flatMap((outcome) =>
      (["POST", "PATCH"] as const).map((method) => ({ outcome, method })),
    ),
  )("$outcomeを受けても、冪等と宣言していない $method は再送しない", async (scenario) => {
    const fetchImpl = respondingInOrder(scenario.outcome, 200);
    const client = createClient(fetchImpl, { profile: neverCutOff });

    expect(await kindOf(() => client.request({ ...post, method: scenario.method }))).toBe(
      ErrorKind.UNAVAILABLE,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each(CUT_OFF_SUCCESSES)("%sの後の再送は、同じ冪等キーと内容で送る", async (outcome) => {
    const fetchImpl = respondingInOrder(outcome, 200);
    const client = createClient(fetchImpl, { profile: neverCutOff });

    await client.request({
      ...keyedPost,
      headers: { [IDEMPOTENCY_KEY_HEADER]: "key-1" },
      body: { quantity: 2 },
    });

    expect(
      fetchImpl.mock.calls.map(([url, init]) => ({
        url,
        method: init?.method,
        key: new Headers(init?.headers).get(IDEMPOTENCY_KEY_HEADER),
        body: init?.body,
      })),
    ).toEqual(
      Array.from({ length: 2 }, () => ({
        url: "https://api.example.test/v1/items",
        method: "POST",
        key: "key-1",
        body: JSON.stringify({ quantity: 2 }),
      })),
    );
  });

  it("本文の途中で切れた後の再送が処理中の 409 を受けたら、結果の分からない失敗のままにする", async () => {
    const fetchImpl = respondingInOrder(BODY_CUT);
    fetchImpl.mockResolvedValueOnce(jsonResponse(409, KEY_IN_PROGRESS));
    const client = createClient(fetchImpl, { profile: neverCutOff });
    const reports: AttemptReport[] = [];
    const send = () =>
      client.request({
        ...keyedPost,
        headers: { [IDEMPOTENCY_KEY_HEADER]: "key-1" },
        onAttempt: (report) => reports.push(report),
      });

    expect(await kindOf(send)).toBe(ErrorKind.UNAVAILABLE);
    expect(reports).toEqual(["sent", "sent"]);
  });

  it("本文の途中で 1 回分の期限だけが過ぎたら、その試行だけを中断して再送する", async () => {
    const attempts: AbortController[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      if (ms === profile.perAttemptTimeoutMs) attempts.push(controller);

      return controller.signal;
    });
    const fetchImpl = respondingInOrder();
    fetchImpl.mockImplementationOnce(
      respondUntilAborted(() => attempts.at(-1)?.abort(new DOMException("期限", "TimeoutError"))),
    );
    fetchImpl.mockImplementationOnce(() => respondWith(200));

    await expect(createClient(fetchImpl).request(get)).resolves.toEqual({ ok: true });
    expect(fetchImpl.mock.calls.map(([, init]) => init?.signal?.aborted)).toEqual([true, false]);
  });

  it("本文の途中で全体の期限が来たら、再送せずに canceled にする", async () => {
    const expire = controlOverallTimeout();
    const fetchImpl = vi.fn<typeof fetch>(respondUntilAborted(expire));
    const client = createClient(fetchImpl, { profile: neverCutOff });

    expect(await kindOf(() => client.request(get))).toBe(ErrorKind.CANCELED);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("待つ間に全体の期限が来たら、再送せずに前の失敗を返す", async () => {
    const fetchImpl = respondingInOrder(429, 200);
    const client = createClient(fetchImpl, {
      profile: { ...neverCutOff, overallTimeoutMs: 1 },
      sleep: async () => {
        const expired = AbortSignal.timeout(20);
        await new Promise((resolve) => expired.addEventListener("abort", resolve, { once: true }));
      },
    });

    expect(await kindOf(() => client.request(get))).toBe(ErrorKind.TOO_MANY_REQUESTS);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("成功した送信は、送ることと、応答を読めたことを順に知らせる", async () => {
    expect(await reportsOf(respondingInOrder(200))).toEqual(["sent", "completed"]);
  });

  it("試行のたびに、送ることを知らせる", async () => {
    expect(await reportsOf(respondingInOrder(503, 200))).toEqual(["sent", "sent", "completed"]);
  });

  it("再送が拒まれたら、前の試行の結果が分からないことと区別できる順に知らせる", async () => {
    expect(await reportsOf(respondingInOrder(NO_RESPONSE, 422))).toEqual([
      "sent",
      "sent",
      "refused",
    ]);
  });

  it.each([400, 401, 403, 404, 422])(
    "%i の応答は、成立しなかった拒否と知らせる",
    async (status) => {
      expect(await reportsOf(respondingInOrder(status))).toEqual(["sent", "refused"]);
    },
  );

  it("処理中でない競合は、成立しなかった拒否と知らせる", async () => {
    expect(await reportsOf(async () => jsonResponse(409, { code: "OUT_OF_STOCK" }))).toEqual([
      "sent",
      "refused",
    ]);
  });

  it.each([
    ["処理中を表す識別子", () => jsonResponse(409, KEY_IN_PROGRESS)],
    ["同じキーを別の本文に使ったという識別子", () => jsonResponse(422, KEY_REUSED)],
    ["識別子の無い本文", () => jsonResponse(409, {})],
    ["JSON でない本文", () => new Response("<html>", { status: 409 })],
  ])("%sの失敗では、拒否と知らせない", async (_, respond) => {
    expect(await reportsOf(async () => respond())).toEqual(["sent"]);
  });

  it.each([429, 500])("%i の応答では、拒否とも成功とも知らせない", async (status) => {
    const reports = await reportsOf(async () => jsonResponse(status, {}));

    expect(new Set(reports)).toEqual(new Set(["sent"]));
  });

  it("契約と違う形の成功は、読めたと知らせない", async () => {
    expect(await reportsOf(async () => jsonResponse(200, { ok: "yes" }))).toEqual(["sent"]);
  });

  it.each(UNREADABLE_SUCCESSES)("%sは、読めたとも拒否とも知らせない", async (outcome) => {
    expect(new Set(await reportsOf(() => respondWith(outcome)))).toEqual(new Set(["sent"]));
  });

  it.each(CUT_OFF_SUCCESSES)(
    "%sの後の再送を読めたら、送信 2 回と完了を知らせる",
    async (outcome) => {
      expect(await reportsOf(respondingInOrder(outcome, 200))).toEqual([
        "sent",
        "sent",
        "completed",
      ]);
    },
  );

  it("拒否を知らせても、名指しされた項目名は失敗に載る", async () => {
    const client = createClient(async () => jsonResponse(422, { details: ["name"] }));

    expect(
      await detailsOf(() =>
        client.request({ path: "/v1/items", method: "POST", schema, onAttempt: () => {} }),
      ),
    ).toEqual(["name"]);
  });

  it("送らずに落とした要求では、何も知らせない", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const reports: AttemptReport[] = [];
    const client = createClient(fetchImpl, { getBearerToken: async () => null });

    await client
      .request({
        path: "/v1/items",
        method: "POST",
        schema,
        onAttempt: (report) => reports.push(report),
      })
      .catch(() => {});

    expect(reports).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
