import {
  appendMutableCookies,
  MutableRequestCookiesAdapter,
} from "next/dist/server/web/spec-extension/adapters/request-cookies";
import { RequestCookies } from "next/dist/server/web/spec-extension/cookies";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PROTECTED_PREFIXES } from "@/model/authz";
import {
  CONSENT_CHOICE,
  CONSENT_COOKIE_NAME,
  MEASUREMENT_ID_COOKIE_NAME,
  toConsentCookieValue,
} from "@/model/consent";
import { SESSION_ROLE } from "@/model/session";
import { proxy } from "./proxy";

const readOptimisticSession = vi.hoisted(() => vi.fn());
const localSignIn = vi.hoisted(() => vi.fn()); // sample:line
const maintenance = vi.hoisted(() => ({ isStopped: false }));
const allowedOrigins = vi.hoisted((): { current: readonly string[] } => ({ current: [] }));

vi.mock("@/adapters/server/auth/optimistic-session", () => ({ readOptimisticSession }));
// sample:begin
vi.mock("@/config/auth/auth.server", () => ({
  getAuthConfig: () => ({ localSignIn: localSignIn() }),
}));
// sample:end
vi.mock("@/config/maintenance/maintenance.server", () => ({
  getMaintenanceConfig: () => maintenance,
}));
vi.mock("@/config/http/http.server", () => ({
  getHttpConfig: () => ({ allowedOrigins: allowedOrigins.current }),
}));

const PARTNER_ORIGIN = "https://partner.example.test";

const session = {
  userId: "user-1",
  role: SESSION_ROLE.user,
  expiresAt: new Date("2026-08-14T01:00:00.000Z"),
};

function request(path: string, sealed?: string): NextRequest {
  const headers = sealed === undefined ? undefined : { cookie: `auth_session=${sealed}` };

  return new NextRequest(new URL(path, "http://localhost:3000"), { headers });
}

/** 別 origin から来た要求。 */
function crossOrigin(
  path: string,
  origin: string,
  init: { method?: string; headers?: Record<string, string> } = {},
): NextRequest {
  return new NextRequest(new URL(path, "http://localhost:3000"), {
    method: init.method ?? "GET",
    headers: { origin, host: "localhost:3000", ...init.headers },
  });
}

/** cookie を載せた要求。同意と計測 id の有無を組み替える。 */
function withCookies(cookies: Record<string, string>): NextRequest {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");

  return new NextRequest(new URL("/help", "http://localhost:3000"), { headers: { cookie } });
}

/** その名前の cookie を載せた `Set-Cookie` の 1 行ぶん。属性まで含む。 */
function setCookieFor(response: Response, name: string): string {
  return response.headers.getSetCookie().find((entry) => entry.startsWith(`${name}=`)) ?? "";
}

/** 応答が発行した計測 id。撤去のときは空文字が載る。 */
function issuedMeasurementId(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .find((entry) => entry.startsWith(`${MEASUREMENT_ID_COOKIE_NAME}=`))
    ?.slice(MEASUREMENT_ID_COOKIE_NAME.length + 1)
    .split(";")[0];
}

/** cookie のヘッダーを、文字のまま載せた要求。 */
function carrying(cookie: string, path = "/help", init: RequestInit = {}): NextRequest {
  return new NextRequest(new URL(path, "http://localhost:3000"), {
    method: init.method ?? "GET",
    headers: { host: "localhost:3000", ...Object.fromEntries(new Headers(init.headers)), cookie },
  });
}

/** 乱数の cookie の値と、それを載せた cookie。 */
const TURN = "t".repeat(43);
const LAST_TURN = "u".repeat(43);
const TURNS = `auth_turn=${TURN}; auth_last_turn=${LAST_TURN}`;

/** 画面と同じ origin から送る POST。 */
const SAME_ORIGIN_POST: RequestInit = {
  method: "POST",
  headers: { origin: "http://localhost:3000" },
};

/** 後段へ渡る要求のヘッダー。proxy が書き換えなければ、受け取ったもの。 */
function handedOn(received: NextRequest, response: Response): Headers {
  const overridden = response.headers.get("x-middleware-override-headers");
  if (!overridden) return received.headers;

  const headers = new Headers();
  for (const name of overridden.split(",")) {
    headers.set(name, response.headers.get(`x-middleware-request-${name}`) ?? "");
  }

  return headers;
}

/** client の JavaScript が動く前に、ブラウザが画面の遷移として送る form。 */
function formSubmission(path: string, init: { sealed?: string; origin?: string } = {}) {
  return new NextRequest(new URL(path, "http://localhost:3000"), {
    method: "POST",
    body: new FormData(),
    headers: {
      ...(init.sealed === undefined ? {} : { cookie: `auth_session=${init.sealed}` }),
      ...(init.origin === undefined ? {} : { origin: init.origin, host: "localhost:3000" }),
    },
  });
}

/** 読み取りだが GET ではない要求。 */
function headRequest(path: string): NextRequest {
  return new NextRequest(new URL(path, "http://localhost:3000"), { method: "HEAD" });
}

/** Server Action の送信。使用先の route へ `Next-Action` 付きの POST として届く。 */
function serverAction(
  path: string,
  init: { method?: string; sealed?: string; origin?: string } = {},
): NextRequest {
  const headers: Record<string, string> = {
    "next-action": "0123456789abcdef",
    ...(init.sealed === undefined ? {} : { cookie: `auth_session=${init.sealed}` }),
    ...(init.origin === undefined ? {} : { origin: init.origin, host: "localhost:3000" }),
  };

  return new NextRequest(new URL(path, "http://localhost:3000"), {
    method: init.method ?? "POST",
    headers,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  readOptimisticSession.mockResolvedValue(null);
  allowedOrigins.current = [];
  maintenance.isStopped = false;
  localSignIn.mockReset(); // sample:line
});

describe("proxy", () => {
  // ----- 正常系 -----
  // sample:begin
  it.each([
    ["/login", "http://localhost:3000/api/auth/login?prepare=1"],
    [
      "/login?returnUrl=%2Fcheckout",
      "http://localhost:3000/api/auth/login?prepare=1&returnUrl=%2Fcheckout",
    ],
  ])("所有ログインでブラウザ識別子のない %s は準備に送る", async (path, destination) => {
    localSignIn.mockReturnValue({});
    const response = await proxy(request(path));
    expect(response.headers.get("location")).toBe(destination);
  });

  it("準備済みの GET と、GET 以外のログイン要求は準備に送らない", async () => {
    localSignIn.mockReturnValue({});
    const get = new NextRequest("http://localhost:3000/login", {
      headers: { cookie: "auth_browser=known" },
    });
    expect((await proxy(get)).headers.get("location")).toBeNull();
    expect((await proxy(headRequest("/login"))).headers.get("location")).toBeNull();
  });

  it.each([
    { path: "/help", destination: null, next: "1" },
    { path: "/api/auth/login?prepare=1", destination: null, next: "1" },
    {
      path: "/account",
      destination: "http://localhost:3000/login?returnUrl=%2Faccount",
      next: null,
    },
  ])(
    "ブラウザ識別子のない GET でも、ログイン画面でない $path は準備に送らない",
    async ({ path, destination, next }) => {
      localSignIn.mockReturnValue({});

      const response = await proxy(request(path));

      expect(response.headers.get("location")).toBe(destination);
      expect(response.headers.get("x-middleware-next")).toBe(next);
    },
  );

  // sample:end

  // sample:replace-begin
  it("登録用セッションは登録画面へ進め、他の保護画面からは登録画面へ戻す", async () => {
    readOptimisticSession.mockResolvedValue({ ...session, role: null });
    expect((await proxy(request("/onboarding", "pending"))).headers.get("location")).toBeNull();

    const sentBack = await proxy(request("/mypage", "pending"));

    expect(sentBack.status).toBe(307);
    expect(sentBack.headers.get("location")).toBe("http://localhost:3000/onboarding");
  });
  // sample:replace-with
  // = it("登録用セッションでは保護画面からログインへ戻す", async () => {
  // =   readOptimisticSession.mockResolvedValue({ ...session, role: null });
  // =   const response = await proxy(request("/account", "pending"));
  // =   expect(response.status).toBe(307);
  // =   expect(response.headers.get("location")).toBe("http://localhost:3000/login");
  // = });
  // sample:replace-end

  it("保護されていないパスは素通しする", async () => {
    const response = await proxy(request("/help"));

    expect(response.headers.get("location")).toBeNull();
    expect(readOptimisticSession).not.toHaveBeenCalled();
  });

  it("session があれば保護されたパスも通す", async () => {
    readOptimisticSession.mockResolvedValue(session);

    const response = await proxy(request("/account", "sealed"));

    expect(response.headers.get("location")).toBeNull();
  });

  it("役割が足りる主体の form の送信も通す", async () => {
    readOptimisticSession.mockResolvedValue(session);

    const response = await proxy(formSubmission("/account", { sealed: "sealed" }));

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("location")).toBeNull();
  });

  // sample:begin
  it("登録用セッションが登録画面へ送る form は通す", async () => {
    readOptimisticSession.mockResolvedValue({ ...session, role: null });

    const response = await proxy(formSubmission("/onboarding", { sealed: "pending" }));

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("location")).toBeNull();
  });
  // sample:end

  it("役割が足りていれば管理の経路も通す", async () => {
    readOptimisticSession.mockResolvedValue({ ...session, role: SESSION_ROLE.admin });

    const response = await proxy(request("/admin/reports", "sealed"));

    expect(response.headers.get("location")).toBeNull();
  });

  it("cookie の値を判定へ渡す", async () => {
    readOptimisticSession.mockResolvedValue(session);

    await proxy(request("/account", "sealed-value"));

    expect(readOptimisticSession).toHaveBeenCalledWith("sealed-value");
  });

  it.each<{ title: string; path: string; init: RequestInit }>([
    { title: "保護されていない画面", path: "/help", init: {} },
    { title: "保護された画面", path: "/account", init: {} },
    { title: "ログインの開始", path: "/api/auth/login", init: {} },
    { title: "フォームのログイン", path: "/api/auth/login", init: SAME_ORIGIN_POST },
    { title: "ログインの完了", path: "/api/auth/callback", init: {} },
    { title: "登録の確定", path: "/api/auth/callback", init: SAME_ORIGIN_POST },
    { title: "ログアウト", path: "/api/auth/logout", init: SAME_ORIGIN_POST },
    {
      title: "Server Action",
      path: "/account",
      init: { method: "POST", headers: { "next-action": "id" } },
    },
    {
      title: "許した別 origin からの取得",
      path: "/api/help",
      init: { headers: { origin: PARTNER_ORIGIN } },
    },
  ])(
    "$title へ渡す要求から、乱数の cookie だけを外し、組をヘッダーで渡す",
    async ({ path, init }) => {
      allowedOrigins.current = [PARTNER_ORIGIN];
      readOptimisticSession.mockResolvedValue(session);
      const received = carrying(`auth_session=sealed; ${TURNS}`, path, {
        ...init,
        headers: { ...Object.fromEntries(new Headers(init.headers)), "x-viewer-pair": "outside" },
      });

      const response = await proxy(received);

      expect(response.headers.get("x-middleware-next")).toBe("1");
      expect(handedOn(received, response).get("cookie")).toBe("auth_session=sealed");
      expect(handedOn(received, response).get("x-viewer-pair")).toBe(`${TURN}.${LAST_TURN}`);
    },
  );

  // sample:begin
  it("登録用セッションで開く登録画面へ渡す要求からも、乱数の cookie だけを外す", async () => {
    readOptimisticSession.mockResolvedValue({ ...session, role: null });
    const received = carrying(`auth_session=pending; ${TURNS}`, "/onboarding", {
      headers: { "x-viewer-pair": "outside" },
    });

    const response = await proxy(received);

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(handedOn(received, response).get("cookie")).toBe("auth_session=pending");
    expect(handedOn(received, response).get("x-viewer-pair")).toBe(`${TURN}.${LAST_TURN}`);
  });
  // sample:end

  it("停止画面へ差し替える要求からも、乱数の cookie だけを外す", async () => {
    maintenance.isStopped = true;
    const received = carrying(`auth_session=sealed; ${TURNS}`, "/help", {
      headers: { "x-viewer-pair": "outside" },
    });

    const response = await proxy(received);

    expect(response.headers.get("x-middleware-rewrite")).toBe("http://localhost:3000/maintenance");
    expect(handedOn(received, response).get("cookie")).toBe("auth_session=sealed");
    expect(handedOn(received, response).get("x-viewer-pair")).toBe(`${TURN}.${LAST_TURN}`);
  });

  it("ほかの cookie は、似た名前、同じ名前の重なり、値の記号も含めて文字のまま残す", async () => {
    const received = carrying(
      'auth_session=a.b=c==; auth_turn=1;auth_turn=2; my_auth_turn=k; auth_turn_x=k; my_auth_last_turn=k; auth_last_turn_x=k; same=1; same=2; q="a b"; p=%E3%81%82%; auth_turn; flag; auth_last_turn=t; note=auth_turn=1',
    );

    const response = await proxy(received);

    expect(handedOn(received, response).get("cookie")).toBe(
      'auth_session=a.b=c==; my_auth_turn=k; auth_turn_x=k; my_auth_last_turn=k; auth_last_turn_x=k; same=1; same=2; q="a b"; p=%E3%81%82%; flag; note=auth_turn=1',
    );
  });

  it("乱数の cookie を外しても、ほかのヘッダーは変えない", async () => {
    const received = carrying("auth_turn=t; auth_session=sealed", "/help", {
      headers: { accept: "text/html", "x-custom": "a, b" },
    });

    const handed = Object.fromEntries(handedOn(received, await proxy(received)));

    expect(handed).toEqual({
      ...Object.fromEntries(received.headers),
      cookie: "auth_session=sealed",
      "x-viewer-pair": ".",
    });
  });

  it.each([
    { title: "cookie が無い", cookie: undefined },
    { title: "ほかの cookie だけの", cookie: "auth_session=sealed" },
  ])("$title 要求でも、外から届いた組は渡さない", async ({ cookie }) => {
    const received = new NextRequest("http://localhost:3000/help", {
      headers: {
        host: "localhost:3000",
        "x-viewer-pair": `${TURN}.${LAST_TURN}`,
        ...(cookie === undefined ? {} : { cookie }),
      },
    });

    expect(handedOn(received, await proxy(received)).get("x-viewer-pair")).toBe(".");
  });

  it.each([
    { title: "片方だけ", cookie: `auth_last_turn=${LAST_TURN}`, pair: `.${LAST_TURN}` },
    { title: "短い値", cookie: `auth_turn=t; auth_last_turn=${LAST_TURN}`, pair: `.${LAST_TURN}` },
    { title: "使えない文字", cookie: `auth_turn=${"%".repeat(43)}`, pair: "." },
    { title: "名前だけ", cookie: "auth_turn", pair: "." },
    {
      title: "同じ名前の重なり",
      cookie: `auth_turn=${TURN}; auth_turn=${LAST_TURN}`,
      pair: `${TURN}.`,
    },
  ])("組は、形の合う値だけで作り、重なれば先の値を使う: $title", async ({ cookie, pair }) => {
    const received = carrying(cookie);

    expect(handedOn(received, await proxy(received)).get("x-viewer-pair")).toBe(pair);
  });

  it("乱数の cookie しか無ければ、cookie のヘッダーごと外す", async () => {
    const received = carrying("auth_turn=t; auth_last_turn=t");

    expect(handedOn(received, await proxy(received)).has("cookie")).toBe(false);
  });

  it.each([
    { title: "cookie が無い", received: () => request("/help") },
    { title: "ほかの cookie だけの", received: () => carrying("auth_session=sealed;  same=1;") },
  ])("$title 要求は、書き換えずに渡す", async ({ received }) => {
    const response = await proxy(received());

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("x-middleware-override-headers")).toBeNull();
  });

  it.each([
    { title: "初めてのログイン", cookie: "theme=light", signsOut: false },
    { title: "再ログイン", cookie: "auth_turn=t; auth_last_turn=t", signsOut: false },
    { title: "間を空けたログイン", cookie: "auth_last_turn=t", signsOut: false },
    {
      title: "ログアウト",
      cookie: "auth_turn=t; auth_last_turn=t; auth_session=sealed",
      signsOut: true,
    },
  ])(
    "$title の要求が載せる cookie から始めて、session cookie を乱数より先に並べる",
    async ({ cookie, signsOut }) => {
      const received = carrying(cookie);
      const headers = handedOn(received, await proxy(received));
      const store = MutableRequestCookiesAdapter.wrap(new RequestCookies(headers));
      const sent = new Headers();

      if (signsOut) store.delete("auth_session");
      else store.set("auth_session", "sealed");
      store.set("auth_turn", "next");
      store.set("auth_last_turn", "next");
      appendMutableCookies(sent, store);

      expect(sent.getSetCookie().map((line) => line.split("=")[0])).toEqual([
        "auth_session",
        "auth_turn",
        "auth_last_turn",
      ]);
    },
  );

  it("session cookie を載せた要求の応答は共有キャッシュへ載せない", async () => {
    readOptimisticSession.mockResolvedValue(session);

    const response = await proxy(request("/account", "sealed"));

    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("保護されていないパスでも session cookie があれば共有キャッシュへ載せない", async () => {
    const response = await proxy(request("/api/help", "sealed"));

    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it.each(
    [
      "/api/submissions/shown",
      "/api/submissions/who",
      "/api/submissions/held/seal",
      "/api/submissions/held/open",
      "/api/submissions/held/sweep",
    ].flatMap((path) => [
      { path, session: "sealed", held: "あっても" },
      { path, session: undefined, held: "無くても" },
    ]),
  )(
    "送信の結果を扱う $path は、session cookie が$held共有キャッシュへ載せない",
    async ({ path, session: cookie }) => {
      const response = await proxy(request(path, cookie));

      expect(response.headers.get("cache-control")).toBe("private, no-store");
    },
  );

  it.each(["/login", "/api/auth/login", "/api/auth/callback", "/api/auth/logout"])(
    "認証を扱う %s への応答は、session cookie が無くても共有キャッシュへ載せない",
    async (path) => {
      const response = await proxy(request(path));

      expect(response.headers.get("cache-control")).toBe("private, no-store");
    },
  );

  // sample:begin
  it.each([
    "/api/inquiries/me/messages",
    "/api/inquiries/0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a60/messages",
  ])("以前のやり取りを返す %s は、共有キャッシュへ載せない", async (path) => {
    const response = await proxy(request(`${path}?before=51`, "sealed"));

    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
  // sample:end

  it.each(["/help", "/api/help", "/api/submissions"])(
    "session cookie を持たない %s への応答には Cache-Control を付けない",
    async (path) => {
      const response = await proxy(request(path));

      expect(response.headers.get("cache-control")).toBeNull();
    },
  );

  it("宣言で許した origin からの BFF への要求は、CORS ヘッダを付けて後段へ渡す", async () => {
    allowedOrigins.current = [PARTNER_ORIGIN];

    const response = await proxy(crossOrigin("/api/help", PARTNER_ORIGIN));

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("access-control-allow-origin")).toBe(PARTNER_ORIGIN);
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
    expect(response.headers.get("vary")).toBe("Origin");
  });

  it("宣言で許した origin からの preflight には 204 で求められたメソッドとヘッダを返す", async () => {
    allowedOrigins.current = [PARTNER_ORIGIN];

    const response = await proxy(
      crossOrigin("/api/help", PARTNER_ORIGIN, {
        method: "OPTIONS",
        headers: {
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
      }),
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-methods")).toBe("POST");
    expect(response.headers.get("access-control-allow-headers")).toBe("content-type");
    expect(response.headers.get("access-control-max-age")).toBe("600");
  });

  it.each([
    "/api/submissions/shown",
    "/api/submissions/who",
    "/api/submissions/held/seal",
    "/api/submissions/held/open",
    "/api/submissions/held/sweep",
  ])("同じ origin だけと宣言した %s も、自分自身からの書き込みは通す", async (path) => {
    const response = await proxy(crossOrigin(path, "http://localhost:3000", { method: "POST" }));

    expect(response.status).toBe(200);
  });

  it("自分自身からの書き込みは通す", async () => {
    const response = await proxy(
      crossOrigin("/api/telemetry", "http://localhost:3000", { method: "POST" }),
    );

    expect(response.status).toBe(200);
  });

  it("リバースプロキシの後ろでは X-Forwarded-Host を自分の host として読む", async () => {
    const response = await proxy(
      crossOrigin("/api/telemetry", "https://app.example.test", {
        method: "POST",
        headers: { "x-forwarded-host": "app.example.test" },
      }),
    );

    expect(response.status).toBe(200);
  });

  it("Origin を持たない書き込みは通す", async () => {
    const response = await proxy(
      new NextRequest(new URL("/api/telemetry", "http://localhost:3000"), { method: "POST" }),
    );

    expect(response.status).toBe(200);
  });

  it("停止中はどのパスも停止画面へ差し替える", async () => {
    maintenance.isStopped = true;

    const response = await proxy(request("/help"));

    expect(response.headers.get("x-middleware-rewrite")).toBe("http://localhost:3000/maintenance");
  });

  it("停止中は URL を動かさない", async () => {
    maintenance.isStopped = true;

    const response = await proxy(request("/help"));

    expect(response.headers.get("location")).toBeNull();
  });

  it("停止中は認可の前捌きへ進まない", async () => {
    maintenance.isStopped = true;

    await proxy(request("/account", "sealed"));

    expect(readOptimisticSession).not.toHaveBeenCalled();
  });

  it("停止中は状態を変える要求を差し替えずに断る", async () => {
    maintenance.isStopped = true;

    const response = await proxy(serverAction("/help"));

    expect(response.status).toBe(503);
  });

  it("停止中に断った要求は停止画面を描かせない", async () => {
    maintenance.isStopped = true;

    const response = await proxy(serverAction("/help"));

    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("停止中でも読み取りであれば HEAD も停止画面へ差し替える", async () => {
    maintenance.isStopped = true;

    const response = await proxy(headRequest("/help"));

    expect(response.headers.get("x-middleware-rewrite")).toBe("http://localhost:3000/maintenance");
  });

  it("停止中も生存確認は通す", async () => {
    maintenance.isStopped = true;

    const response = await proxy(request("/api/health"));

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("location")).toBeNull();
  });

  it("停止中の生存確認は method を問わず通す", async () => {
    maintenance.isStopped = true;

    const response = await proxy(serverAction("/api/health"));

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.status).not.toBe(503);
  });

  it("停止中も停止画面自身は差し替えない", async () => {
    maintenance.isStopped = true;

    const response = await proxy(request("/maintenance"));

    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("宣言に無い origin からの読み出しは止めないが CORS ヘッダを付けない", async () => {
    const response = await proxy(crossOrigin("/api/help", "https://evil.example.test"));

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("許した origin でも画面の経路には CORS ヘッダを付けない", async () => {
    allowedOrigins.current = [PARTNER_ORIGIN];

    const response = await proxy(crossOrigin("/help", PARTNER_ORIGIN));

    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("許した origin でも画面の経路への preflight は素通しにする", async () => {
    allowedOrigins.current = [PARTNER_ORIGIN];

    const response = await proxy(crossOrigin("/help", PARTNER_ORIGIN, { method: "OPTIONS" }));

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-methods")).toBeNull();
  });

  it("同意が得られていれば計測 id を発行する", async () => {
    const response = await proxy(
      withCookies({ [CONSENT_COOKIE_NAME]: toConsentCookieValue(CONSENT_CHOICE.granted) }),
    );

    expect(issuedMeasurementId(response)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("計測 id には、ブラウザ側の計測が読めるよう HttpOnly を付けない", async () => {
    const response = await proxy(
      withCookies({ [CONSENT_COOKIE_NAME]: toConsentCookieValue(CONSENT_CHOICE.granted) }),
    );

    const issued = setCookieFor(response, MEASUREMENT_ID_COOKIE_NAME);

    expect(issued).toContain("Path=/");
    expect(issued).not.toMatch(/httponly/i);
  });

  it("すでに配ってある計測 id は作り直さない", async () => {
    const response = await proxy(
      withCookies({
        [CONSENT_COOKIE_NAME]: toConsentCookieValue(CONSENT_CHOICE.granted),
        [MEASUREMENT_ID_COOKIE_NAME]: "issued-earlier",
      }),
    );

    expect(issuedMeasurementId(response)).toBeUndefined();
  });

  it("計測 id を配る応答は、資格情報が無くても共有キャッシュへ載せない", async () => {
    const response = await proxy(
      withCookies({ [CONSENT_COOKIE_NAME]: toConsentCookieValue(CONSENT_CHOICE.granted) }),
    );

    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("止めているあいだも、同意が得られていれば計測 id を配る", async () => {
    maintenance.isStopped = true;

    const response = await proxy(
      withCookies({ [CONSENT_COOKIE_NAME]: toConsentCookieValue(CONSENT_CHOICE.granted) }),
    );

    expect(issuedMeasurementId(response)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("https で配信されていれば、計測 id に secure を付ける", async () => {
    const secured = new NextRequest(new URL("/help", "https://app.example.test"), {
      headers: {
        cookie: `${CONSENT_COOKIE_NAME}=${toConsentCookieValue(CONSENT_CHOICE.granted)}`,
      },
    });

    const response = await proxy(secured);

    expect(setCookieFor(response, MEASUREMENT_ID_COOKIE_NAME)).toContain("Secure");
  });

  it("https でなければ secure を付けない。付けると手元で保存されない", async () => {
    const response = await proxy(
      withCookies({ [CONSENT_COOKIE_NAME]: toConsentCookieValue(CONSENT_CHOICE.granted) }),
    );

    expect(setCookieFor(response, MEASUREMENT_ID_COOKIE_NAME)).not.toContain("Secure");
  });

  // ----- 異常系 -----
  it("未認証で保護されたパスへ来たらログインへ送る", async () => {
    const response = await proxy(request("/account"));

    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/login?returnUrl=%2Faccount",
    );
  });

  it("認証の内側にある画面はいずれも前捌きの対象にする", async () => {
    const responses = await Promise.all(PROTECTED_PREFIXES.map((path) => proxy(request(path))));

    for (const response of responses) {
      expect(response.headers.get("location")).toContain("/login?returnUrl=");
    }
  });

  it("復帰先にクエリを含める", async () => {
    const response = await proxy(request("/account?tab=security"));

    expect(new URL(String(response.headers.get("location"))).searchParams.get("returnUrl")).toBe(
      "/account?tab=security",
    );
  });

  it("接頭辞の下のパスも保護の対象にする", async () => {
    const response = await proxy(request("/account/sessions"));

    expect(response.headers.get("location")).toContain("/login");
  });

  it("役割が足りない主体はログインへ戻さない", async () => {
    readOptimisticSession.mockResolvedValue(session);

    const response = await proxy(request("/admin/reports", "sealed"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/");
  });

  it("役割が足りない主体には復帰先を持たせない", async () => {
    readOptimisticSession.mockResolvedValue(session);

    const response = await proxy(request("/admin/reports?page=2", "sealed"));

    expect(response.headers.get("location")).not.toContain("returnUrl");
  });

  it("未認証で管理の経路へ来たらログインへ送る", async () => {
    const response = await proxy(request("/admin/reports"));

    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/login?returnUrl=%2Fadmin%2Freports",
    );
  });

  it("復元できない cookie で送り返す応答も共有キャッシュへ載せない", async () => {
    const response = await proxy(request("/account", "broken"));

    expect(response.headers.get("location")).toContain("/login");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("未認証でも保護されたパスへの Server Action はログインへ送らずに通す", async () => {
    const response = await proxy(serverAction("/account"));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(readOptimisticSession).not.toHaveBeenCalled();
  });

  it("役割が足りない主体の Server Action も送り返さずに通す", async () => {
    readOptimisticSession.mockResolvedValue(session);

    const response = await proxy(serverAction("/admin/reports", { sealed: "sealed" }));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("Next-Action を載せた読み取りは保護されたパスでログインへ送る", async () => {
    const response = await proxy(serverAction("/account", { method: "GET" }));

    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/login?returnUrl=%2Faccount",
    );
  });

  it.each(["PUT", "DELETE"])(
    "Next-Action を載せた POST 以外の %s は保護されたパスでログインへ送る",
    async (method) => {
      const response = await proxy(serverAction("/account", { method }));

      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(
        "http://localhost:3000/login?returnUrl=%2Faccount",
      );
    },
  );

  it("未認証の form の送信は、GET で開き直す 303 でログインへ送る", async () => {
    const response = await proxy(formSubmission("/account?tab=security"));

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/login?returnUrl=%2Faccount%3Ftab%3Dsecurity",
    );
  });

  it("役割が足りない主体の form の送信も 303 で送り返す", async () => {
    readOptimisticSession.mockResolvedValue(session);

    const response = await proxy(formSubmission("/admin/reports", { sealed: "sealed" }));

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("http://localhost:3000/");
  });

  // sample:replace-begin
  it("登録用セッションの form の送信も 303 で登録画面へ送り返す", async () => {
    readOptimisticSession.mockResolvedValue({ ...session, role: null });

    const response = await proxy(formSubmission("/mypage", { sealed: "pending" }));

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("http://localhost:3000/onboarding");
  });
  // sample:replace-with
  // = it("登録用セッションの form の送信も 303 でログインへ送り返す", async () => {
  // =   readOptimisticSession.mockResolvedValue({ ...session, role: null });
  // =   const response = await proxy(formSubmission("/account", { sealed: "pending" }));
  // =   expect(response.status).toBe(303);
  // =   expect(response.headers.get("location")).toBe("http://localhost:3000/login");
  // = });
  // sample:replace-end

  it("復元できない session cookie を持つ form の送信を送り返す応答も、共有キャッシュへ載せない", async () => {
    const response = await proxy(formSubmission("/account", { sealed: "broken" }));

    expect(readOptimisticSession).toHaveBeenCalledWith("broken");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/login?returnUrl=%2Faccount",
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it.each([
    ["GET", request("/account")],
    ["HEAD", headRequest("/account")],
  ])("未認証の読み取り %s は 307 でログインへ送る", async (_method, read) => {
    const response = await proxy(read);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/login?returnUrl=%2Faccount",
    );
  });

  it("宣言に無い origin からの form の送信は送り返さずに 403 で止める", async () => {
    const response = await proxy(
      formSubmission("/account", { origin: "https://evil.example.test" }),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("location")).toBeNull();
  });

  it("宣言に無い origin からの Server Action は保護されたパスでも 403 で止める", async () => {
    const response = await proxy(serverAction("/account", { origin: "https://evil.example.test" }));

    expect(response.status).toBe(403);
    expect(response.headers.get("location")).toBeNull();
  });

  it.each(["POST", "OPTIONS"])(
    "同じ origin だけと宣言した経路への %s は、許した origin からでも 403 で止める",
    async (method) => {
      allowedOrigins.current = [PARTNER_ORIGIN];

      const response = await proxy(
        crossOrigin("/api/submissions/shown", PARTNER_ORIGIN, { method }),
      );

      expect(response.status).toBe(403);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    },
  );

  it("同じ origin だけと宣言した経路への書き込みは、Origin が無ければ 403 で止める", async () => {
    const response = await proxy(
      new NextRequest("http://localhost:3000/api/submissions/shown", { method: "POST" }),
    );

    expect(response.status).toBe(403);
  });

  it("同じ origin だけと宣言した経路の読み取りには、許した origin でも CORS ヘッダを付けない", async () => {
    allowedOrigins.current = [PARTNER_ORIGIN];

    const response = await proxy(crossOrigin("/api/submissions/who", PARTNER_ORIGIN));

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("宣言に無い origin からの書き込みは 403 で止める", async () => {
    const response = await proxy(
      crossOrigin("/api/telemetry", "https://evil.example.test", { method: "POST" }),
    );

    expect(response.status).toBe(403);
    expect(readOptimisticSession).not.toHaveBeenCalled();
  });

  it("Origin が null の書き込みも 403 で止める", async () => {
    const response = await proxy(crossOrigin("/api/telemetry", "null", { method: "POST" }));

    expect(response.status).toBe(403);
  });

  it("同意が無い間は計測 id を発行しない", async () => {
    const response = await proxy(withCookies({}));

    expect(issuedMeasurementId(response)).toBeUndefined();
  });

  it("拒否されている間も計測 id を発行しない", async () => {
    const response = await proxy(
      withCookies({ [CONSENT_COOKIE_NAME]: toConsentCookieValue(CONSENT_CHOICE.denied) }),
    );

    expect(issuedMeasurementId(response)).toBeUndefined();
  });

  it("同意が外れていれば、配ってある計測 id を撤去する", async () => {
    const response = await proxy(withCookies({ [MEASUREMENT_ID_COOKIE_NAME]: "issued-earlier" }));

    expect(issuedMeasurementId(response)).toBe("");
  });

  it("計測 id を撤去する応答も共有キャッシュへ載せない", async () => {
    const response = await proxy(withCookies({ [MEASUREMENT_ID_COOKIE_NAME]: "issued-earlier" }));

    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("cookie を書き換えない応答は共有キャッシュへ載せてよい", async () => {
    const response = await proxy(
      withCookies({ [CONSENT_COOKIE_NAME]: toConsentCookieValue(CONSENT_CHOICE.denied) }),
    );

    expect(response.headers.get("cache-control")).toBeNull();
  });

  it("止めているあいだも、同意が外れた計測 id を撤去する", async () => {
    maintenance.isStopped = true;

    const response = await proxy(withCookies({ [MEASUREMENT_ID_COOKIE_NAME]: "issued-earlier" }));

    expect(issuedMeasurementId(response)).toBe("");
  });
});
