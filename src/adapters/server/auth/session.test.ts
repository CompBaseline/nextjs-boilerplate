import { UnsecuredJWT } from "jose";
import { NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_ROLE } from "@/model/session";
import { createRandomToken } from "./random-token";
import {
  activateRegistrationSession,
  assertAuthorizationAllowed,
  beginDevelopmentSession,
  browserAttemptContext,
  clearSession,
  discardBrowserSession,
  getAccessToken,
  getAuthRedirectOrigin,
  getRegistrationAccessToken,
  identifyPerson,
  identifyRegistrant,
  matchesLocalAuthOrigin,
  ownedSignInEnabled,
  prepareBrowserAttempt,
  readBrowserCookie,
  readCurrentViewer,
  readDrawnPair,
  readRequester,
  signOut,
  storeBoundSession,
  storeSession,
  storeTransaction,
  takeTransaction,
  verifyRegistrationSession,
  verifySession,
} from "./session";
import { CookieTooLargeError } from "./session-cookie";
import * as attempts from "./sign-in-attempt";

const sessionSecret = vi.hoisted(() => vi.fn());
const localSignIn = vi.hoisted(() => vi.fn()); // sample:line
const publicOrigin = vi.hoisted(() => ({ value: "" }));
const idpOrigins = vi.hoisted(() => ({ value: [""] }));
const logger = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn() }));

const cookieStore = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  delete: vi.fn(),
}));
const { taintObjectReference } = vi.hoisted(() => ({ taintObjectReference: vi.fn() }));
const resolver = vi.hoisted(() => ({
  restore: vi.fn(),
  seal: vi.fn(),
  sealTransaction: vi.fn(),
  restoreTransaction: vi.fn(),
  endSession: vi.fn(),
}));

vi.mock("./random-token", async (importOriginal) => {
  const original = await importOriginal<typeof import("./random-token")>();
  return { createRandomToken: vi.fn(original.createRandomToken) };
});
const requestHeaders = vi.hoisted(() => ({ value: new Headers() }));
vi.mock("next/headers", () => ({
  cookies: async () => cookieStore,
  headers: async () => requestHeaders.value,
}));
vi.mock("../taint/taint", () => ({ taintObjectReference }));
vi.mock("./resolver", () => ({ getSessionResolver: () => resolver }));
vi.mock("@/logging/logging.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/logging/logging.server")>()),
  getLogger: () => logger,
}));
vi.mock("@/config/auth/auth.server", () => ({
  getAuthConfig: () => ({
    idpOrigins: idpOrigins.value,
    redirectUri: `${publicOrigin.value}/api/auth/callback`,
    sessionSecret: sessionSecret(),
    localSignIn: localSignIn(), // sample:line
  }),
}));

const session = {
  userId: "user-1",
  role: SESSION_ROLE.user,
  expiresAt: new Date(Date.now() + 3600 * 1000),
};
const record = { session, accessToken: "access-token", idToken: "id-token" };

const transaction = {
  state: "state-value",
  codeVerifier: "verifier-value",
  nonce: "nonce-value",
  returnUrl: "/settings",
};

beforeEach(() => {
  vi.clearAllMocks();
  publicOrigin.value = "http://localhost:3000";
  idpOrigins.value = ["https://idp.example.test"];
  sessionSecret.mockReset().mockReturnValue("session-secret");
  localSignIn.mockReset(); // sample:line
  requestHeaders.value = new Headers();
  cookieStore.get.mockReset().mockReturnValue(undefined);
  cookieStore.set.mockReset();
  cookieStore.delete.mockReset();
  resolver.restore.mockResolvedValue(null);
  resolver.seal.mockReset().mockResolvedValue("sealed-value");
  resolver.sealTransaction.mockResolvedValue("sealed-transaction");
  resolver.restoreTransaction.mockResolvedValue(transaction);
});

afterEach(() => {
  vi.useRealTimers();
});

/** 名前ごとの、最後に書いた値と属性。破棄は undefined。 */
function lastWrites(): Map<
  string,
  { value: string; options: { maxAge?: number; secure?: boolean } } | undefined
> {
  const calls = [
    ...cookieStore.set.mock.calls.map(([name, value, options], index) => ({
      name,
      written: { value, options },
      order: cookieStore.set.mock.invocationCallOrder[index] ?? 0,
    })),
    ...cookieStore.delete.mock.calls.map(([name], index) => ({
      name,
      written: undefined,
      order: cookieStore.delete.mock.invocationCallOrder[index] ?? 0,
    })),
  ].sort((a, b) => a.order - b.order);

  return new Map(calls.map(({ name, written }) => [name, written]));
}

/** 書いた cookie と破棄した cookie の名前を、呼んだ順に並べたもの。 */
function writtenOrder(): string[] {
  return [cookieStore.set.mock, cookieStore.delete.mock]
    .flatMap(({ calls, invocationCallOrder }) =>
      calls.map(([name], index) => ({ name, order: invocationCallOrder[index] ?? 0 })),
    )
    .sort((a, b) => a.order - b.order)
    .map(({ name }) => name);
}

/** 名前で絞った、書き込みの引数。 */
function writesOf(name: string) {
  return cookieStore.set.mock.calls.filter(([written]) => written === name);
}

function expectFreshTurn(value: string | undefined): void {
  expect(value).toMatch(/^[\w-]{43}$/);
  expect(value).toBe(vi.mocked(createRandomToken).mock.results.at(-1)?.value);
}

/** 同じ応答が、同じ乱数を、同じ属性で `auth_last_turn` にも書いたことを確かめる。 */
function expectSameValueKept(written: ReturnType<typeof lastWrites>, maxAge = THIRTY_DAYS): void {
  const turn = written.get("auth_turn");
  expect(turn).toBeDefined();
  expect(written.get("auth_last_turn")).toEqual({
    value: turn?.value,
    options: { ...turn?.options, maxAge },
  });
}

/** session を書いた応答が、ブラウザから読める乱数を session より 1 秒長い寿命で書いたことを確かめる。 */
function expectReplacedWithSession(): void {
  const written = lastWrites();
  const turn = written.get("auth_turn");
  expect(written.get("auth_session")).toBeDefined();
  expectFreshTurn(turn?.value);
  const sessionOptions = written.get("auth_session")?.options;
  expect(turn?.options).toEqual({
    ...sessionOptions,
    httpOnly: false,
    maxAge: (sessionOptions?.maxAge ?? Number.NaN) + 1,
  });
  expectSameValueKept(written);
}

/** session を破棄した応答が、ブラウザから読める乱数を 10 分の寿命で書いたことを確かめる。 */
function expectReplacedOnDiscard(): void {
  const written = lastWrites();
  const turn = written.get("auth_turn");
  expect(written.has("auth_session")).toBe(true);
  expect(written.get("auth_session")).toBeUndefined();
  expectFreshTurn(turn?.value);
  expect(turn?.options).toEqual({
    httpOnly: false,
    secure: publicOrigin.value.startsWith("https:"),
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
  expectSameValueKept(written);
}

function expectOnlySessionReplaced(): void {
  const names = cookieStore.set.mock.calls.map(([name]) => name);
  expect(names.sort()).toEqual(["auth_last_turn", "auth_session", "auth_turn"]);
  expect(cookieStore.delete).not.toHaveBeenCalled();
}

function expectCookiesUntouched(): void {
  expect(cookieStore.set).not.toHaveBeenCalled();
  expect(cookieStore.delete).not.toHaveBeenCalled();
}

const THIRTY_DAYS = 2_592_000;

type Lives = { readonly session: number; readonly turn: number; readonly last: number };

/** 1 秒以上残る session の残りと、書かれる寿命の秒数。 */
const LIVES = [
  { left: 1000, session: 1, turn: 2, last: THIRTY_DAYS },
  { left: 2_591_999_000, session: 2_591_999, turn: THIRTY_DAYS, last: THIRTY_DAYS },
  { left: 2_592_000_000, session: THIRTY_DAYS, turn: 2_592_001, last: 2_592_001 },
] as const;

/** 1 秒に満たない session の残りと、書かれる寿命の秒数。 */
const ENDING = { left: 999, session: 0, turn: 600, last: THIRTY_DAYS } as const;

/** 書いた寿命と、2 つの乱数の値と属性が揃っていることを確かめる。 */
function expectLives({ session: sessionLife, turn, last }: Lives): void {
  const written = lastWrites();
  expect(written.get("auth_session")?.options.maxAge).toBe(sessionLife);
  expect(written.get("auth_turn")?.options.maxAge).toBe(turn);
  expectFreshTurn(written.get("auth_turn")?.value);
  expectSameValueKept(written, last);
}

/** session の cookie では超え、認可の一時状態の cookie では収まる長さ。 */
const oversizedSession = "a".repeat(4085);

const pending = {
  ...session,
  role: null,
  attempt: "attempt-1",
  returnUrl: "/mypage",
  registration: "eligible",
};

function prepareRegistration() {
  cookieStore.get.mockImplementation((name: string) =>
    name === "auth_registration" ? { value: "browser-reference" } : { value: "sealed" },
  );
  resolver.restore.mockResolvedValue({
    ...record,
    session: pending,
    registrationReference: "browser-reference",
  });
  resolver.seal.mockResolvedValue("active-cookie");
}

function beginLocal(stage: "running" | "federation" = "running") {
  localSignIn.mockReturnValue({}); // sample:line
  const browser = attempts.createBrowserAttempt();
  if (browser === null) throw new Error("参照を作成できませんでした");
  const binding = attempts.beginBrowserAttempt(browser, stage);
  if (binding === null) throw new Error("試行を開始できませんでした");
  cookieStore.get.mockImplementation((name: string) => ({
    value: name === "auth_browser" ? browser : "sealed",
  }));
  return binding;
}

describe("identifyPerson", () => {
  const signInAs = (over: object = {}) => {
    cookieStore.get.mockReturnValue({ value: "sealed" });
    resolver.restore.mockResolvedValue({ ...record, ...over });
  };
  const issuedBy = (issuer: string) => ({
    idToken: new UnsecuredJWT({}).setIssuer(issuer).encode(),
  });
  const referenceFor = async (over: object) => {
    signInAs(over);
    const person = await identifyPerson();
    if (person.kind !== "identified") throw new Error(`照合値がありません: ${person.kind}`);

    return person.reference;
  };

  // ----- 正常系 -----
  it("同じ発行者の同じ人は、トークンが新しくなっても同じ照合値にする", async () => {
    const first = await referenceFor(issuedBy("https://idp.example.test"));
    const again = await referenceFor({
      ...issuedBy("https://idp.example.test"),
      accessToken: "renewed",
    });

    expect(again).toBe(first);
    expect(first).toMatch(/^[\w-]{22}$/);
  });

  it("識別子が同じでも、発行者が違えば別の照合値にする", async () => {
    expect(await referenceFor(issuedBy("https://a.example.test"))).not.toBe(
      await referenceFor(issuedBy("https://b.example.test")),
    );
  });

  it("発行者が同じでも、識別子が違えば別の照合値にする", async () => {
    const issued = issuedBy("https://idp.example.test");

    expect(await referenceFor(issued)).not.toBe(
      await referenceFor({ ...issued, session: { ...session, userId: "user-2" } }),
    );
  });

  it("封の秘密が違えば、別の照合値にする", async () => {
    const issued = issuedBy("https://idp.example.test");
    const before = await referenceFor(issued);
    sessionSecret.mockReturnValue("another-secret");

    expect(await referenceFor(issued)).not.toBe(before);
  });

  // sample:begin
  it("ID Token を JWT で持たないログインも、記録の発行者で照合値を作る", async () => {
    const binding = beginLocal();
    attempts.advanceSessionBinding(binding, "running", "active");
    const ownedBy = async (issuer: string) => {
      resolver.restore.mockResolvedValue({
        ...record,
        source: "owned",
        issuer,
        idToken: "",
        binding,
      });

      return identifyPerson();
    };
    const first = await ownedBy("https://owned.example.test");

    expect(first).toMatchObject({ kind: "identified" });
    expect(await ownedBy("https://owned.example.test")).toEqual(first);
    expect(await ownedBy("https://other.example.test")).not.toEqual(first);
  });
  // sample:end

  it("IdP を通さない検証用のログインも、人を言い切れる", async () => {
    signInAs({ idToken: "test-id-token:user-1" });

    expect(await identifyPerson()).toMatchObject({ kind: "identified" });
  });

  // ----- 異常系 -----
  it("cookie が無ければ、ログインしていないとする", async () => {
    expect(await identifyPerson()).toEqual({ kind: "signed-out" });
  });

  it("登録の途中の身元は、ログインしていないとする", async () => {
    signInAs({ session: { ...session, role: null } });

    expect(await identifyPerson()).toEqual({ kind: "signed-out" });
  });

  it.each([
    ["JWT として読めない", "id-token"],
    ["発行者を持たない", new UnsecuredJWT({}).encode()],
    ["発行者が空の", new UnsecuredJWT({}).setIssuer("").encode()],
  ])("%s ID Token では、誰かを言い切らない", async (_, idToken) => {
    signInAs({ idToken });

    expect(await identifyPerson()).toEqual({ kind: "unidentified" });
  });
});

describe("identifyRegistrant", () => {
  const issued = (issuer: string) => ({
    idToken: new UnsecuredJWT({}).setIssuer(issuer).encode(),
  });
  const register = async (over: object) => {
    prepareRegistration();
    const registering = await resolver.restore("sealed");
    resolver.restore.mockResolvedValue({ ...registering, ...over });

    return registering;
  };

  // ----- 正常系 -----
  it("登録の途中の人を、登録を終えた後と同じ照合値で表す", async () => {
    await register(issued("https://idp.example.test"));

    const registrant = await identifyRegistrant();

    expect(registrant).toMatchObject({ kind: "identified" });
    expect(await identifyPerson()).toEqual({ kind: "signed-out" });
    resolver.restore.mockResolvedValue({ ...record, ...issued("https://idp.example.test") });
    expect(await identifyPerson()).toEqual(registrant);
  });

  it("試行が替わっても、同じ人なら同じ照合値にする", async () => {
    const registering = await register(issued("https://idp.example.test"));
    const first = await identifyRegistrant();
    resolver.restore.mockResolvedValue({
      ...registering,
      ...issued("https://idp.example.test"),
      session: { ...registering.session, attempt: "attempt-2" },
    });

    expect(await identifyRegistrant()).toEqual(first);
  });

  it("発行者が違えば、別の照合値にする", async () => {
    await register(issued("https://a.example.test"));
    const first = await identifyRegistrant();
    await register(issued("https://b.example.test"));

    expect(await identifyRegistrant()).not.toEqual(first);
  });

  // ----- 異常系 -----
  it("通常のログインと、ログインしていない状態は signed-out にする", async () => {
    resolver.restore.mockResolvedValue({ ...record, ...issued("https://idp.example.test") });
    cookieStore.get.mockReturnValue({ value: "sealed" });
    expect(await identifyRegistrant()).toEqual({ kind: "signed-out" });

    resolver.restore.mockResolvedValue(null);
    expect(await identifyRegistrant()).toEqual({ kind: "signed-out" });
  });

  it("発行者を読めなければ、誰かを言い切らない", async () => {
    await register({ idToken: "unreadable" });

    expect(await identifyRegistrant()).toEqual({ kind: "unidentified" });
  });
});

describe("readCurrentViewer", () => {
  const ISSUED = {
    idToken: new UnsecuredJWT({}).setIssuer("https://idp.example.test").encode(),
  };
  const register = async () => {
    prepareRegistration();
    const registering = { ...(await resolver.restore("sealed")), ...ISSUED };
    resolver.restore.mockResolvedValue(registering);

    return registering;
  };

  // ----- 正常系 -----
  it.each([SESSION_ROLE.user, SESSION_ROLE.admin])(
    "ログイン中の人を、照合値と役割 %s で返す",
    async (role) => {
      cookieStore.get.mockReturnValue({ value: "sealed" });
      resolver.restore.mockResolvedValue({ ...record, ...ISSUED, session: { ...session, role } });

      const person = await identifyPerson();
      resolver.restore.mockClear();

      expect(person.kind).toBe("identified");
      expect(await readCurrentViewer()).toEqual({
        ...person,
        kind: "member",
        role,
        expiresAt: session.expiresAt,
      });
      expect(resolver.restore).toHaveBeenCalledOnce();
    },
  );

  it("登録の途中の人を、登録を終えた後と同じ照合値と、試行で返す", async () => {
    await register();

    const registrant = await identifyRegistrant();

    expect(registrant.kind).toBe("identified");
    expect(await readCurrentViewer()).toEqual({
      ...registrant,
      kind: "registering",
      attempt: pending.attempt,
      expiresAt: pending.expiresAt,
      isSettled: false, // sample:line
    });
  });

  // sample:begin
  it("登録が確定した直後に確定前の cookie で訊かれたら、確定済みの登録の人として返す", async () => {
    const binding = beginLocal();
    attempts.advanceSessionBinding(binding, "running", "pending");
    resolver.restore.mockResolvedValue({ ...record, ...ISSUED, session: pending, binding });
    const before = await readCurrentViewer();

    attempts.advanceSessionBinding(binding, "pending", "active");

    expect(before).toMatchObject({ kind: "registering", isSettled: false });
    expect(await readCurrentViewer()).toEqual({ ...before, isSettled: true });
    expect(await verifyRegistrationSession()).toBeNull();
  });
  // sample:end

  // ----- 異常系 -----
  it("cookie が無ければ、ログインしていない", async () => {
    expect(await readCurrentViewer()).toEqual({ kind: "signed-out" });
  });

  it("登録の参照が食い違う記録は、ログインしていない", async () => {
    await register();
    cookieStore.get.mockImplementation((name: string) => ({
      value: name === "auth_registration" ? "another-reference" : "sealed",
    }));

    expect(await readCurrentViewer()).toEqual({ kind: "signed-out" });
  });

  // sample:begin
  it("別の世代に替わった登録の記録は、ログインしていない", async () => {
    const binding = beginLocal();
    attempts.advanceSessionBinding(binding, "running", "active");
    resolver.restore.mockResolvedValue({
      ...record,
      ...ISSUED,
      session: pending,
      binding: { ...binding, generation: "earlier" },
    });

    expect(await readCurrentViewer()).toEqual({ kind: "signed-out" });
  });

  it("別のブラウザーに渡した登録の記録は、ログインしていない", async () => {
    const binding = beginLocal();
    attempts.advanceSessionBinding(binding, "running", "active");
    resolver.restore.mockResolvedValue({ ...record, ...ISSUED, session: pending, binding });
    cookieStore.get.mockImplementation((name: string) => ({
      value: name === "auth_browser" ? "another-browser" : "sealed",
    }));

    expect(await readCurrentViewer()).toEqual({ kind: "signed-out" });
  });

  it("世代を持たない登録の記録は、ログインしていない", async () => {
    beginLocal();
    resolver.restore.mockResolvedValue({ ...record, ...ISSUED, session: pending });

    expect(await readCurrentViewer()).toEqual({ kind: "signed-out" });
  });
  // sample:end

  it("発行者を読めなければ、誰かを言い切らない", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed" });
    resolver.restore.mockResolvedValue({ ...record, idToken: "unreadable" });

    expect(await readCurrentViewer()).toEqual({ kind: "unidentified" });
  });
});

describe("readDrawnPair", () => {
  it("入口が渡した組を返す", async () => {
    requestHeaders.value = new Headers({ "x-viewer-pair": "now.last" });

    expect(await readDrawnPair()).toBe("now.last");
  });

  it("同じ要求の中で印を替えていれば、替えた後の組を返す", async () => {
    requestHeaders.value = new Headers({ "x-viewer-pair": "before.before" });
    cookieStore.get.mockImplementation((name: string) =>
      name === "auth_turn" || name === "auth_last_turn" ? { name, value: "after" } : undefined,
    );

    expect(await readDrawnPair()).toBe("after.after");
  });

  it("どちらも無ければ、印の無い組を返す", async () => {
    expect(await readDrawnPair()).toBe(".");
  });
});

describe("readRequester", () => {
  // ----- 正常系 -----
  it("照合値と資格情報を、1 回読んだ同じ記録から取る", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed" });
    resolver.restore.mockResolvedValue({
      ...record,
      idToken: new UnsecuredJWT({}).setIssuer("https://idp.example.test").encode(),
      accessToken: "current",
    });

    const requester = await readRequester();

    expect(requester).toMatchObject({ kind: "identified", accessToken: "current" });
    expect(resolver.restore).toHaveBeenCalledOnce();
    expect(await identifyPerson()).toEqual({
      kind: "identified",
      reference: requester.kind === "identified" ? requester.reference : "",
    });
  });

  // ----- 異常系 -----
  it("cookie が無ければ、ログインしていないとする", async () => {
    expect(await readRequester()).toEqual({ kind: "signed-out" });
  });

  it("発行者を読めなければ、資格情報を渡さない", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed" });
    resolver.restore.mockResolvedValue({ ...record, idToken: "id-token" });

    expect(await readRequester()).toEqual({ kind: "unidentified" });
  });
});

describe("verifySession", () => {
  // ----- 正常系 -----
  it("cookie から復元した身元を返す", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed" });
    resolver.restore.mockResolvedValue(record);

    expect(await verifySession()).toEqual(session);
  });

  it("復元した記録を、client へ渡せないものとして登録する", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed" });
    resolver.restore.mockResolvedValue(record);

    await verifySession();

    expect(taintObjectReference).toHaveBeenCalledWith(expect.any(String), record);
  });

  // ----- 異常系 -----
  it("cookie が無ければ null にする", async () => {
    expect(await verifySession()).toBeNull();
  });

  it("復元できなければ null にする", async () => {
    cookieStore.get.mockReturnValue({ value: "broken" });

    expect(await verifySession()).toBeNull();
  });

  it("復元できなければ、client へ渡せないものとして登録しない", async () => {
    cookieStore.get.mockReturnValue({ value: "broken" });

    await verifySession();

    expect(taintObjectReference).not.toHaveBeenCalled();
  });
  it("従来の設定では世代管理付きの記録と所有ログインの記録を受理しない", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed" });
    resolver.restore.mockResolvedValueOnce({
      ...record,
      binding: { browser: "browser", generation: "generation" },
    });
    expect(await verifySession()).toBeNull();
    resolver.restore.mockResolvedValueOnce({ ...record, source: "owned" });
    expect(await verifySession()).toBeNull();
  });
});

describe("getAuthRedirectOrigin", () => {
  // ----- 正常系 -----
  it("設定した callback URL から公開オリジンだけを返す", () => {
    expect(getAuthRedirectOrigin()).toBe("http://localhost:3000");
  });
});

describe("getAccessToken", () => {
  // ----- 正常系 -----
  it("復元した Bearer を返す", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed" });
    resolver.restore.mockResolvedValue(record);

    expect(await getAccessToken()).toBe("access-token");
  });

  // ----- 異常系 -----
  it("未認証なら null にする", async () => {
    expect(await getAccessToken()).toBeNull();
  });

  // sample:begin
  it("有効な世代でも別ブラウザに紐付く Cookie からは Bearer を取り出さない", async () => {
    localSignIn.mockReturnValue({});
    const browser = attempts.createBrowserAttempt();
    if (browser === null) throw new Error("ブラウザ参照を発行できませんでした");
    const binding = attempts.beginBrowserAttempt(browser, "running");
    if (binding === null) throw new Error("試行を開始できませんでした");
    expect(attempts.advanceSessionBinding(binding, "running", "active")).toBe(true);
    resolver.restore.mockResolvedValue({ ...record, binding });
    cookieStore.get.mockReturnValue({ value: browser });

    expect(await getAccessToken()).toBe(record.accessToken);

    cookieStore.get.mockReturnValue({ value: "different-browser" });
    expect(await getAccessToken()).toBeNull();

    cookieStore.get.mockReturnValue({ value: browser });
    expect(attempts.resetBrowserAttempt(browser, binding.generation)).toBe(true);
    const replacement = attempts.beginBrowserAttempt(browser, "running");
    if (replacement === null) throw new Error("新しい試行を開始できませんでした");
    expect(attempts.advanceSessionBinding(replacement, "running", "active")).toBe(true);
    expect(await getAccessToken()).toBeNull();

    resolver.restore.mockResolvedValue({ ...record, binding: replacement });
    expect(await getAccessToken()).toBe(record.accessToken);
  });
  // sample:end
});

describe("storeSession", () => {
  // ----- 正常系 -----
  it("封緘した値を session の cookie へ載せる", async () => {
    resolver.seal.mockResolvedValue("sealed-value");

    await storeSession(record);

    expect(cookieStore.set).toHaveBeenCalledWith(
      "auth_session",
      "sealed-value",
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/" }),
    );
  });

  it("cookie の寿命を session の失効時刻に合わせる", async () => {
    resolver.seal.mockResolvedValue("sealed-value");

    await storeSession(record);

    const options = writesOf("auth_session")[0]?.[2];

    expect(options?.maxAge).toBeGreaterThan(3500);
    expect(options?.maxAge).toBeLessThanOrEqual(3600);
  });

  it.each(["http://localhost:3000", "https://app.example.test"])(
    "%s で、ブラウザから読める乱数を session より 1 秒長い寿命で書く",
    async (value) => {
      publicOrigin.value = value;
      cookieStore.get.mockReturnValue({ value: "r".repeat(43) });

      await storeSession(record);

      expectReplacedWithSession();
      expect(lastWrites().get("auth_turn")?.options.secure).toBe(value.startsWith("https:"));
    },
  );

  it("書くたびに、ブラウザから読める乱数を替える", async () => {
    await storeSession(record);
    await storeSession(record);

    const values = writesOf("auth_turn").map(([, value]) => value);
    expect(values).toHaveLength(2);
    expect(values[1]).not.toBe(values[0]);
  });

  it("session の cookie を、乱数の cookie より先に書く", async () => {
    await storeSession(record);

    expect(writtenOrder()).toEqual(["auth_session", "auth_turn", "auth_last_turn"]);
  });

  it.each(LIVES)(
    "残り $left ミリ秒なら、session は $session 秒、乱数は $turn 秒、長く残すほうは $last 秒にする",
    async ({ left, ...lives }) => {
      vi.useFakeTimers();
      const expiresAt = new Date(Date.now() + left);

      await storeSession({ ...record, session: { ...session, expiresAt } });

      expectLives(lives);
    },
  );

  it("同じ応答で破棄してから書いたときは、書いたときの乱数と寿命を残す", async () => {
    await clearSession();
    expectReplacedOnDiscard();
    const discarded = lastWrites().get("auth_turn");
    await storeSession(record);

    expectReplacedWithSession();
    expect(lastWrites().get("auth_turn")?.value).not.toBe(discarded?.value);
  });

  it("破棄してから書いた応答に、ブラウザから読める cookie を 1 つずつ載せる", async () => {
    const response = new NextResponse(null);
    cookieStore.set.mockImplementation((...args: Parameters<typeof response.cookies.set>) =>
      response.cookies.set(...args),
    );
    cookieStore.delete.mockImplementation((name: string) => response.cookies.delete(name));

    await clearSession();
    await storeSession(record);

    const written = lastWrites();
    const sent = response.headers.getSetCookie();
    expect(sent.map((line) => line.split("=")[0])).toEqual([
      "auth_registration",
      "auth_session",
      "auth_turn",
      "auth_last_turn",
    ]);
    expect(sent.filter((line) => line.startsWith("auth_session="))).toEqual([
      expect.stringMatching(/^auth_session=sealed-value;.*HttpOnly/),
    ]);
    for (const name of ["auth_turn", "auth_last_turn"]) {
      const [line, ...rest] = sent.filter((candidate) => candidate.startsWith(`${name}=`));

      expect(rest).toEqual([]);
      expect(line).toContain(`${name}=${written.get(name)?.value};`);
      expect(line).not.toContain("HttpOnly");
    }
  });

  describe("登録継続の参照がある場合", () => {
    beforeEach(prepareRegistration);
    it("別の登録用セッションで参照を更新し、通常セッションを発行する場合は参照を削除する", async () => {
      await storeSession({ ...record, session: { ...pending, registration: "eligible" } });
      await storeSession({
        ...record,
        session: { ...pending, registration: "eligible", userId: "user-2" },
      });

      const references = writesOf("auth_registration").map(([, reference]) => reference);
      expect(references).toHaveLength(2);
      expect(references[1]).not.toBe(references[0]);
      expectReplacedWithSession();

      cookieStore.set.mockClear();
      await storeSession(record);
      expect(cookieStore.delete).toHaveBeenCalledWith("auth_registration");
      expect(writesOf("auth_registration")).toEqual([]);
      expect(writesOf("auth_session")).toEqual([
        ["auth_session", "active-cookie", expect.objectContaining({ httpOnly: true })],
      ]);
      expectReplacedWithSession();
    });

    it("登録の参照と session の cookie を、乱数の cookie より先に書く", async () => {
      await storeSession({ ...record, session: { ...pending, registration: "eligible" } });

      expect(writtenOrder()).toEqual([
        "auth_registration",
        "auth_session",
        "auth_turn",
        "auth_last_turn",
      ]);
    });

    it("登録用セッションを発行するとき、封緘した記録とブラウザに同じ参照を置く", async () => {
      await storeSession({ ...record, session: { ...pending, registration: "eligible" } });

      const [cookie, reference, options] = cookieStore.set.mock.calls[0] ?? [];
      expect(cookie).toBe("auth_registration");
      expect(reference).toEqual(expect.any(String));
      expect(options).toMatchObject({
        httpOnly: true,
        secure: false,
        sameSite: "lax",
        maxAge: expect.any(Number),
      });
      expect(resolver.seal).toHaveBeenCalledWith(
        expect.objectContaining({ registrationReference: reference }),
      );
      expect(writesOf("auth_session")).toEqual([["auth_session", "active-cookie", options]]);
      expect(lastWrites().get("auth_turn")?.value).not.toBe(reference);
      expectReplacedWithSession();
    });
  });
  // ----- 異常系 -----
  it("失効済みの session なら寿命を 0 にする", async () => {
    resolver.seal.mockResolvedValue("sealed-value");

    await storeSession({ ...record, session: { ...session, expiresAt: new Date(0) } });

    expectLives({ session: 0, turn: 600, last: THIRTY_DAYS });
  });
  it.each([{ ...ENDING, left: 0 }, ENDING])(
    "残り $left ミリ秒なら、session は $session 秒、乱数は $turn 秒、長く残すほうは $last 秒にする",
    async ({ left, ...lives }) => {
      vi.useFakeTimers();
      const expiresAt = new Date(Date.now() + left);

      await storeSession({ ...record, session: { ...session, expiresAt } });

      expectLives(lives);
    },
  );
  it("封緘に失敗したら、cookie を 1 つも変えない", async () => {
    resolver.seal.mockRejectedValue(new Error("封緘できません"));

    await expect(storeSession(record)).rejects.toThrow("封緘できません");
    expectCookiesUntouched();
  });
  it("破棄した後に保存できない大きさで断っても、破棄したときの乱数を残す", async () => {
    await clearSession();
    const discarded = lastWrites();
    resolver.seal.mockResolvedValue(oversizedSession);

    await expect(storeSession(record)).rejects.toThrow(CookieTooLargeError);
    expect(lastWrites()).toEqual(discarded);
    expectReplacedOnDiscard();
  });
  it.each([
    { kind: "通常", target: record },
    {
      kind: "登録用",
      target: { ...record, session: { ...pending, registration: "eligible" as const } },
    },
  ])(
    "ブラウザが保存できない大きさの$kindセッションは、cookie を 1 つも変えずに断る",
    async ({ target }) => {
      cookieStore.get.mockReturnValue({ value: "browser-reference" });
      resolver.seal.mockResolvedValue(oversizedSession);

      await expect(storeSession(target)).rejects.toThrow(
        new CookieTooLargeError("auth_session", 4097),
      );
      expect(cookieStore.set).not.toHaveBeenCalled();
      expect(cookieStore.delete).not.toHaveBeenCalled();
    },
  );
  it.each([
    { kind: "登録継続の参照が残る", extra: { registrationReference: "reference" } },
    {
      kind: "試行と結び付いた",
      extra: { binding: { browser: "browser", generation: "generation" } },
    },
  ])("$kind記録を直接保存しない", async ({ extra }) => {
    await expect(storeSession({ ...record, ...extra })).rejects.toThrow(
      "ブラウザの認証試行を確定できませんでした",
    );
    expect(resolver.seal).not.toHaveBeenCalled();
    expectCookiesUntouched();
  });
  it("所有ログインの記録を直接保存しない", async () => {
    const { session: identity, accessToken } = record;

    await expect(
      storeSession({
        session: identity,
        accessToken,
        source: "owned",
        issuer: "https://api.example.test",
      }),
    ).rejects.toThrow("ブラウザの認証試行を確定できませんでした");
    expect(resolver.seal).not.toHaveBeenCalled();
    expectCookiesUntouched();
  });
  // sample:begin
  it("所有ログインを使う設定では、試行を通さずに保存しない", async () => {
    localSignIn.mockReturnValue({});

    await expect(storeSession(record)).rejects.toThrow("ブラウザの認証試行を確定できませんでした");
    expect(resolver.seal).not.toHaveBeenCalled();
    expectCookiesUntouched();
  });
  // sample:end
});

describe("signOut", () => {
  // ----- 正常系 -----
  it("session の cookie を破棄する", async () => {
    await signOut();

    expect(cookieStore.delete).toHaveBeenCalledWith("auth_session");
  });

  it("ブラウザから読める乱数を、10 分の寿命で新しい値に替える", async () => {
    await signOut();

    expectReplacedOnDiscard();
  });

  it("登録の参照と session の cookie を、乱数の cookie より先に書く", async () => {
    await signOut();

    expect(writtenOrder()).toEqual([
      "auth_registration",
      "auth_session",
      "auth_turn",
      "auth_last_turn",
    ]);
  });

  it("IdP の送り先を求める前に、session を破棄して乱数を替える", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed" });
    resolver.restore.mockResolvedValue(record);
    resolver.endSession.mockImplementation(async () => {
      expectReplacedOnDiscard();
      return null;
    });

    await signOut();

    expect(resolver.endSession).toHaveBeenCalledOnce();
    expectReplacedOnDiscard();
  });

  it("復元できた session の分だけ、IdP のログアウトへの送り先を返す", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed" });
    resolver.restore.mockResolvedValue(record);
    resolver.endSession.mockResolvedValue("https://idp.example.test/oidc/logout?id_token_hint=x");

    expect(await signOut()).toBe("https://idp.example.test/oidc/logout?id_token_hint=x");
    expect(resolver.endSession).toHaveBeenCalledWith(record);
  });

  it.each(["https://login.example.test/logout", "https://logout.example.test/logout"])(
    "issuer と別の origin でも、宣言してあれば送り先を返す (%s)",
    async (destination) => {
      idpOrigins.value = [
        "https://idp.example.test",
        "https://login.example.test",
        "https://logout.example.test",
      ];
      cookieStore.get.mockReturnValue({ value: "sealed" });
      resolver.restore.mockResolvedValue(record);
      resolver.endSession.mockResolvedValue(destination);

      expect(await signOut()).toBe(destination);
      expect(logger.warn).not.toHaveBeenCalled();
    },
  );

  it("終わらせる口を持たない IdP なら送り先を返さず、記録もしない", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed" });
    resolver.restore.mockResolvedValue(record);
    resolver.endSession.mockResolvedValue(null);

    expect(await signOut()).toBeNull();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  // ----- 異常系 -----
  it("未認証なら IdP へ送らず、送り先も返さない", async () => {
    expect(await signOut()).toBeNull();
    expect(resolver.endSession).not.toHaveBeenCalled();
  });

  it.each(["https://login.example.test", "http://localhost:3000"])(
    "宣言の無い origin なら送り先を返さず、足す origin だけを記録する (%s)",
    async (origin) => {
      cookieStore.get.mockReturnValue({ value: "sealed" });
      resolver.restore.mockResolvedValue(record);
      resolver.endSession.mockResolvedValue(`${origin}/logout?id_token_hint=x`);

      expect(await signOut()).toBeNull();
      expect(cookieStore.delete).toHaveBeenCalledWith("auth_session");
      expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
        "IdP のログアウト画面の origin が許可されていないため、IdP 側のログインが残ります。AUTH_IDP_ORIGINS に追加してください",
        { origin },
      );
    },
  );

  it("送り先を組み立てられなくても cookie は破棄済みにする", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed" });
    resolver.restore.mockResolvedValue(record);
    resolver.endSession.mockRejectedValue(new Error("IdP が応答しません"));

    await expect(signOut()).rejects.toThrow("IdP が応答しません");
    expect(cookieStore.delete).toHaveBeenCalledWith("auth_session");
    expectReplacedOnDiscard();
  });
  it("昇格済みの記録は現在の参照でだけ利用でき、ログアウト後は同じ記録を受理しない", async () => {
    let reference: string | undefined = "browser-reference";
    cookieStore.get.mockImplementation((name: string) =>
      name === "auth_registration"
        ? reference === undefined
          ? undefined
          : { value: reference }
        : { value: "sealed" },
    );
    cookieStore.delete.mockImplementation((name: string) => {
      if (name === "auth_registration") reference = undefined;
    });
    resolver.restore.mockResolvedValue({ ...record, registrationReference: reference });
    resolver.endSession.mockResolvedValue(null);

    await expect(getAccessToken()).resolves.toBe(record.accessToken);
    await signOut();
    expect(cookieStore.delete).toHaveBeenCalledWith("auth_registration");
    await expect(getAccessToken()).resolves.toBeNull();
    reference = "new-browser-reference";
    await expect(verifySession()).resolves.toBeNull();
  });

  // sample:begin
  it("ログアウト対象が旧世代なら現在の Cookie を破棄しない", async () => {
    beginLocal();
    await expect(signOut("previous")).resolves.toBeNull();
    expect(cookieStore.delete).not.toHaveBeenCalled();
    expect(cookieStore.set).not.toHaveBeenCalled();
    expect(resolver.endSession).not.toHaveBeenCalled();
  });
  // sample:end
});

describe("assertAuthorizationAllowed", () => {
  // ----- 正常系 -----
  it.each([
    ["issuer", "https://idp.example.test/authorize"],
    ["自分", "http://localhost:3000/dev/session"],
  ])("宣言が無くても、%s の origin にある認可画面を通す", (_label, url) => {
    expect(() => assertAuthorizationAllowed(url)).not.toThrow();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it.each(["https://login.example.test/authorize", "https://logout.example.test/authorize"])(
    "issuer と別の origin でも、宣言してあれば通す (%s)",
    (url) => {
      idpOrigins.value = [
        "https://idp.example.test",
        "https://login.example.test",
        "https://logout.example.test",
      ];

      expect(() => assertAuthorizationAllowed(url)).not.toThrow();
      expect(logger.error).not.toHaveBeenCalled();
    },
  );

  // ----- 異常系 -----
  it.each([
    ["ホストが違う", "https://login.example.test"],
    ["issuer とポートが違う", "https://idp.example.test:8443"],
    ["issuer と scheme が違う", "http://idp.example.test"],
    ["自分とポートが違う", "http://localhost:3001"],
  ])("%s認可画面を断り、足す origin だけを記録する", (_label, origin) => {
    expect(() => assertAuthorizationAllowed(`${origin}/authorize?state=x`)).toThrow(
      "認可画面の origin が許可されていません",
    );
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      "IdP の画面の origin が許可されていないため、ログインを始められません。AUTH_IDP_ORIGINS に追加してください",
      { origin },
    );
  });
});

describe("storeTransaction", () => {
  // ----- 正常系 -----
  it("封緘した一時状態を短い寿命の cookie へ載せる", async () => {
    await storeTransaction(transaction);

    expect(cookieStore.set).toHaveBeenCalledWith(
      "auth_tx",
      "sealed-transaction",
      expect.objectContaining({ httpOnly: true, maxAge: 600 }),
    );
  });

  it("cookie に一時状態を平文で置かない", async () => {
    await storeTransaction(transaction);

    expect(String(cookieStore.set.mock.calls[0]?.[1])).not.toContain(transaction.codeVerifier);
  });

  // ----- 異常系 -----
  it("大きさは一時状態の cookie の名前で数え、超えるなら cookie を変えずに断る", async () => {
    resolver.sealTransaction.mockResolvedValue("a".repeat(4089));
    await storeTransaction(transaction);
    expect(cookieStore.set).toHaveBeenCalledOnce();
    cookieStore.set.mockClear();

    resolver.sealTransaction.mockResolvedValue("a".repeat(4090));
    await expect(storeTransaction(transaction)).rejects.toThrow(
      new CookieTooLargeError("auth_tx", 4097),
    );
    expect(cookieStore.set).not.toHaveBeenCalled();
    expect(cookieStore.delete).not.toHaveBeenCalled();
  });
});

describe("takeTransaction", () => {
  // ----- 正常系 -----
  it("保存した一時状態を返す", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed-transaction" });

    expect(await takeTransaction()).toEqual(transaction);
  });

  it("取り出しと同時に破棄する", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed-transaction" });

    await takeTransaction();

    expect(cookieStore.delete).toHaveBeenCalledWith("auth_tx");
  });

  // ----- 異常系 -----
  it("cookie が無ければ null にする", async () => {
    expect(await takeTransaction()).toBeNull();
  });

  it("復元できない値でも cookie を破棄する", async () => {
    cookieStore.get.mockReturnValue({ value: "broken" });
    resolver.restoreTransaction.mockResolvedValue(null);

    expect(await takeTransaction()).toBeNull();
    expect(cookieStore.delete).toHaveBeenCalledWith("auth_tx");
  });
  it("従来の設定で世代付きの一時状態を受理しない", async () => {
    cookieStore.get.mockReturnValue({ value: "sealed" });
    resolver.restoreTransaction.mockResolvedValue({
      ...transaction,
      binding: { browser: "browser", generation: "generation" },
    });
    expect(await takeTransaction()).toBeNull();
  });
  // sample:begin
  it("応答が一致したときだけ一時状態を一度消費し、認証処理へ進める", async () => {
    const binding = beginLocal("federation");
    const saved = { ...transaction, binding };
    resolver.restoreTransaction.mockResolvedValue(saved);
    expect(await takeTransaction("different")).toBeNull();
    expect(cookieStore.delete).not.toHaveBeenCalled();
    expect(await takeTransaction(transaction.state)).toEqual(saved);
    expect(cookieStore.delete).toHaveBeenCalledExactlyOnceWith("auth_tx");
    expect(attempts.currentSessionBinding(binding, "running")).toBe(true);
    expect(await takeTransaction(transaction.state)).toBeNull();
    expect(cookieStore.delete).toHaveBeenCalledTimes(1);
  });
  it("一時状態を復元できない場合や同じブラウザに結び付かない場合は破棄しない", async () => {
    const binding = beginLocal("federation");
    resolver.restoreTransaction
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(transaction)
      .mockResolvedValueOnce({ ...transaction, binding: { ...binding, browser: "other" } });
    expect(await takeTransaction(transaction.state)).toBeNull();
    expect(await takeTransaction(transaction.state)).toBeNull();
    expect(await takeTransaction(transaction.state)).toBeNull();
    expect(cookieStore.delete).not.toHaveBeenCalled();
  });
  // sample:end
});

describe("verifyRegistrationSession", () => {
  beforeEach(prepareRegistration);
  it("登録専用の身元と資格情報を通常の認可へ渡さない", async () => {
    await expect(verifySession()).resolves.toBeNull();
    await expect(getAccessToken()).resolves.toBeNull();
    await expect(verifyRegistrationSession()).resolves.toEqual(pending);
  });

  it("参照が存在しない旧形式の登録用セッションは継続に使えない", async () => {
    resolver.restore.mockResolvedValue({ ...record, session: pending });

    await expect(verifyRegistrationSession()).resolves.toBeNull();
    await expect(activateRegistrationSession("attempt-1", SESSION_ROLE.user)).resolves.toBeNull();
    expect(cookieStore.set).not.toHaveBeenCalled();
  });
});
describe("getRegistrationAccessToken", () => {
  it("登録専用の身元にだけ登録用資格情報を返す", async () => {
    prepareRegistration();
    await expect(getRegistrationAccessToken()).resolves.toBe(record.accessToken);
    resolver.restore.mockResolvedValue(record);
    await expect(getRegistrationAccessToken()).resolves.toBeNull();
  });
});
describe("activateRegistrationSession", () => {
  beforeEach(prepareRegistration);
  it("フォームを開いた試みと一致するときだけ通常セッションへ切り替える", async () => {
    await expect(
      activateRegistrationSession("stale-attempt", SESSION_ROLE.admin),
    ).resolves.toBeNull();
    expectCookiesUntouched();

    await expect(activateRegistrationSession("attempt-1", SESSION_ROLE.admin)).resolves.toBe(
      "/mypage",
    );
    expect(resolver.seal).toHaveBeenCalledWith({
      ...record,
      session: { ...session, role: SESSION_ROLE.admin },
      registrationReference: "browser-reference",
    });
    expect(writesOf("auth_session")).toEqual([
      [
        "auth_session",
        "active-cookie",
        expect.objectContaining({ httpOnly: true, maxAge: expect.any(Number) }),
      ],
    ]);
    expectOnlySessionReplaced();
  });

  it("ブラウザから読める乱数を、session より 1 秒長い寿命で書く", async () => {
    await activateRegistrationSession("attempt-1", SESSION_ROLE.user);

    expectReplacedWithSession();
  });

  it("session の cookie を、乱数の cookie より先に書く", async () => {
    await activateRegistrationSession("attempt-1", SESSION_ROLE.user);

    expect(writtenOrder()).toEqual(["auth_session", "auth_turn", "auth_last_turn"]);
  });

  it.each([ENDING, ...LIVES])(
    "残り $left ミリ秒なら、session は $session 秒、乱数は $turn 秒、長く残すほうは $last 秒にする",
    async ({ left, ...lives }) => {
      vi.useFakeTimers();
      resolver.restore.mockResolvedValue({
        ...record,
        session: { ...pending, expiresAt: new Date(Date.now() + left) },
        registrationReference: "browser-reference",
      });

      await activateRegistrationSession("attempt-1", SESSION_ROLE.user);

      expectLives(lives);
    },
  );

  it("封緘に失敗したら、cookie を 1 つも変えない", async () => {
    resolver.seal.mockRejectedValue(new Error("封緘できません"));

    await expect(activateRegistrationSession("attempt-1", SESSION_ROLE.user)).rejects.toThrow(
      "封緘できません",
    );
    expectCookiesUntouched();
  });

  it("登録継続の封緘直後に参照が失効した場合は通常セッションを書かない", async () => {
    resolver.seal.mockImplementationOnce(async () => {
      cookieStore.get.mockReturnValue(undefined);
      return "active-cookie";
    });

    await expect(activateRegistrationSession("attempt-1", SESSION_ROLE.user)).resolves.toBeNull();
    expectCookiesUntouched();
  });

  it("ブラウザが保存できない大きさなら、登録用セッションを残して断る", async () => {
    resolver.seal.mockResolvedValue(oversizedSession);

    await expect(activateRegistrationSession("attempt-1", SESSION_ROLE.user)).rejects.toThrow(
      new CookieTooLargeError("auth_session", 4097),
    );
    expect(cookieStore.set).not.toHaveBeenCalled();
    expect(cookieStore.delete).not.toHaveBeenCalled();
  });
  // sample:begin
  it("世代と結び付いた登録用セッションでも、保存できない大きさなら試行を終わらせない", async () => {
    const binding = beginLocal();
    attempts.advanceSessionBinding(binding, "running", "pending");
    resolver.restore.mockResolvedValue({ ...record, session: pending, binding });
    resolver.seal.mockResolvedValue(oversizedSession);

    await expect(activateRegistrationSession(pending.attempt, SESSION_ROLE.user)).rejects.toThrow(
      new CookieTooLargeError("auth_session", 4097),
    );
    expect(attempts.currentSessionBinding(binding, "pending")).toBe(true);
    expect(cookieStore.set).not.toHaveBeenCalled();
    expect(cookieStore.delete).not.toHaveBeenCalled();
  });
  it.each([true, false])(
    "封緘後も同じ世代の場合だけ昇格して復帰先を返す（世代維持 %s）",
    async (current) => {
      const binding = beginLocal();
      attempts.advanceSessionBinding(binding, "running", "pending");
      resolver.restore.mockResolvedValue({ ...record, session: pending, binding });
      if (!current)
        resolver.seal.mockImplementationOnce(async () => {
          attempts.resetBrowserAttempt(binding.browser);
          return "sealed";
        });
      expect(await activateRegistrationSession(pending.attempt, SESSION_ROLE.user)).toBe(
        current ? pending.returnUrl : null,
      );
      if (current) {
        expectReplacedWithSession();
        expectOnlySessionReplaced();
        expect(lastWrites().get("auth_turn")?.value).not.toBe(
          attempts.readBrowserAttempt(binding.browser)?.formKey,
        );
      } else {
        expectCookiesUntouched();
      }
      expect(attempts.currentSessionBinding(binding, "active")).toBe(current);
    },
  );
  // sample:end
});

describe("clearSession", () => {
  it("通常の認証 Cookie と登録継続用の参照を破棄する", async () => {
    await clearSession();

    expect(cookieStore.delete.mock.calls).toEqual([["auth_registration"], ["auth_session"]]);
  });
  it.each(["http://localhost:3000", "https://app.example.test"])(
    "%s で、ブラウザから読める乱数を 10 分の寿命で新しい値に替える",
    async (value) => {
      publicOrigin.value = value;
      cookieStore.get.mockReturnValue({ value: "r".repeat(43) });

      await clearSession();

      expectReplacedOnDiscard();
    },
  );
  it("登録の参照と session の cookie を、乱数の cookie より先に書く", async () => {
    await clearSession();

    expect(writtenOrder()).toEqual([
      "auth_registration",
      "auth_session",
      "auth_turn",
      "auth_last_turn",
    ]);
  });
  it("破棄するたびに、ブラウザから読める乱数を替える", async () => {
    await clearSession();
    await clearSession();

    const values = writesOf("auth_turn").map(([, value]) => value);
    expect(values).toHaveLength(2);
    expect(values[1]).not.toBe(values[0]);
  });
});

describe("ownedSignInEnabled", () => {
  it("接続設定が無い場合は無効にする", () => {
    expect(ownedSignInEnabled()).toBe(false);
  });
  // sample:begin
  it("接続設定があれば有効にする", () => {
    localSignIn.mockReturnValue({});
    expect(ownedSignInEnabled()).toBe(true);
  });
  // sample:end
});

describe("matchesLocalAuthOrigin", () => {
  const origin = "http://localhost:3000";
  const url = `${origin}/login`;
  it("公開オリジンへの要求では書き込み時だけ送信元も照合する", () => {
    expect(matchesLocalAuthOrigin(new Request(url))).toBe(true);
    expect(matchesLocalAuthOrigin(new Request(url), true)).toBe(false);
    expect(matchesLocalAuthOrigin(new Request(url, { headers: { origin } }), true)).toBe(true);
    expect(
      matchesLocalAuthOrigin(new Request(url, { headers: { origin: "https://other.test" } }), true),
    ).toBe(false);
  });
  it("宛先のオリジンが異なる要求を受理しない", () => {
    expect(matchesLocalAuthOrigin(new Request("https://other.test/login"))).toBe(false);
  });
});

describe("readBrowserCookie", () => {
  it("ブラウザ参照の Cookie がある場合だけ値を返す", async () => {
    expect(await readBrowserCookie()).toBeUndefined();
    cookieStore.get.mockImplementation((name: string) =>
      name === "auth_browser" ? { value: "browser" } : undefined,
    );
    expect(await readBrowserCookie()).toBe("browser");
  });
});

describe("browserAttemptContext", () => {
  it("従来の設定ではブラウザ参照を読まない", async () => {
    expect(await browserAttemptContext()).toBeNull();
    expect(cookieStore.get).not.toHaveBeenCalled();
  });
  // sample:begin
  it("ブラウザに対応する試行と世代を返す", async () => {
    const binding = beginLocal();
    expect(await browserAttemptContext()).toMatchObject({
      generation: binding.generation,
      stage: "running",
    });
  });
  // sample:end
});

describe("prepareBrowserAttempt", () => {
  it("初回は参照を発行して以前のセッションを削除し、次回から参照を再利用する", async () => {
    const id = await prepareBrowserAttempt();
    expect(id).toEqual(expect.any(String));
    expect(writesOf("auth_browser")).toEqual([
      ["auth_browser", id, expect.objectContaining({ httpOnly: true, path: "/" })],
    ]);
    expect(cookieStore.delete).toHaveBeenCalledExactlyOnceWith("auth_session");
    cookieStore.get.mockReturnValue({ value: id });
    cookieStore.set.mockClear();
    expect(await prepareBrowserAttempt()).toBe(id);
    expect(cookieStore.set).not.toHaveBeenCalled();
    expect(cookieStore.delete).toHaveBeenCalledTimes(1);
  });
  it("以前のセッションを削除するとき、ブラウザから読める乱数を替える", async () => {
    await prepareBrowserAttempt();

    expectReplacedOnDiscard();
  });
  it("ログインの試行と session の cookie を、乱数の cookie より先に書く", async () => {
    await prepareBrowserAttempt();

    expect(writtenOrder()).toEqual(["auth_browser", "auth_session", "auth_turn", "auth_last_turn"]);
  });
  it("無効な参照を再発行したときも、以前のセッションを削除して乱数を替える", async () => {
    cookieStore.get.mockReturnValue({ value: "expired" });

    const id = await prepareBrowserAttempt();

    expect(lastWrites().get("auth_browser")?.value).toBe(id);
    expect(id).not.toBe("expired");
    expectReplacedOnDiscard();
  });
  it("無効な参照を再発行できなければ Cookie は変更しない", async () => {
    cookieStore.get.mockReturnValue({ value: "expired" });
    using create = vi.spyOn(attempts, "createBrowserAttempt").mockReturnValueOnce(null);
    expect(await prepareBrowserAttempt()).toBeNull();
    expect(create).toHaveBeenCalledOnce();
    expect(cookieStore.set).not.toHaveBeenCalled();
    expect(cookieStore.delete).not.toHaveBeenCalled();
  });
});

describe("beginDevelopmentSession", () => {
  it("従来の設定では試行を開始しない", async () => {
    expect(await beginDevelopmentSession()).toBeUndefined();
    expect(cookieStore.get).not.toHaveBeenCalled();
  });
  // sample:begin
  it("既存のブラウザ参照の世代を更新して開始する", async () => {
    const binding = beginLocal();
    const started = await beginDevelopmentSession();
    expect(started?.browser).toBe(binding.browser);
    expect(started?.generation).not.toBe(binding.generation);
    expect(await browserAttemptContext()).toMatchObject({
      stage: "running",
      generation: started?.generation,
    });
  });
  it("参照を発行できないときは開始を中断する", async () => {
    localSignIn.mockReturnValue({});
    using create = vi.spyOn(attempts, "createBrowserAttempt").mockReturnValueOnce(null);
    await expect(beginDevelopmentSession()).rejects.toThrow(
      "開発用の認証試行を開始できませんでした",
    );
    expect(create).toHaveBeenCalledOnce();
  });
  it("世代が変わって更新できない場合は開始しない", async () => {
    const binding = beginLocal();
    using reset = vi.spyOn(attempts, "resetBrowserAttempt").mockReturnValueOnce(false);
    await expect(beginDevelopmentSession()).rejects.toThrow(
      "開発用の認証試行を更新できませんでした",
    );
    expect(reset).toHaveBeenCalledWith(binding.browser, binding.generation);
  });
  it("待機期間中なら試行を開始できない", async () => {
    const binding = beginLocal();
    attempts.resetBrowserAttempt(binding.browser, binding.generation, Date.now() + 60_000);
    await expect(beginDevelopmentSession()).rejects.toThrow(
      "開発用の認証試行を開始できませんでした",
    );
  });
  // sample:end
});

describe("storeBoundSession", () => {
  it("ブラウザが一致しない場合は Cookie を発行しない", async () => {
    expect(
      await storeBoundSession(record, { browser: "other", generation: "generation" }, "running"),
    ).toBe(false);
    expectCookiesUntouched();
  });
  it("登録を待つ身元を現在の世代に関連付けて保存する", async () => {
    const binding = beginLocal();
    resolver.seal.mockResolvedValue("pending-cookie");
    const registration = { ...record, session: { ...pending, registration: "eligible" as const } };
    expect(await storeBoundSession(registration, binding, "running")).toBe(true);
    expect(resolver.seal).toHaveBeenCalledWith({ ...registration, binding });
    expect(writesOf("auth_session")).toEqual([
      [
        "auth_session",
        "pending-cookie",
        expect.objectContaining({ httpOnly: true, maxAge: expect.any(Number) }),
      ],
    ]);
    expectReplacedWithSession();
    expect(lastWrites().get("auth_turn")?.value).not.toBe(
      attempts.readBrowserAttempt(binding.browser)?.formKey,
    );
    expect(attempts.currentSessionBinding(binding, "pending")).toBe(true);
  });

  it("ブラウザから読める乱数を、session より 1 秒長い寿命で書く", async () => {
    await storeBoundSession(record, beginLocal(), "running");

    expectReplacedWithSession();
  });

  it("session の cookie を、乱数の cookie より先に書く", async () => {
    await storeBoundSession(record, beginLocal(), "running");

    expect(writtenOrder()).toEqual(["auth_session", "auth_turn", "auth_last_turn"]);
  });

  it.each([ENDING, ...LIVES])(
    "残り $left ミリ秒なら、session は $session 秒、乱数は $turn 秒、長く残すほうは $last 秒にする",
    async ({ left, ...lives }) => {
      vi.useFakeTimers();
      const expiresAt = new Date(Date.now() + left);

      await storeBoundSession(
        { ...record, session: { ...session, expiresAt } },
        beginLocal(),
        "running",
      );

      expectLives(lives);
    },
  );

  it("封緘の間に期限が過ぎたら、cookie を 1 つも変えない", async () => {
    vi.useFakeTimers();
    const binding = beginLocal();
    const expiresAt = new Date(Date.now() + 1000);
    resolver.seal.mockImplementation(async () => {
      vi.setSystemTime(expiresAt);
      return "sealed-value";
    });

    await expect(
      storeBoundSession({ ...record, session: { ...session, expiresAt } }, binding, "running"),
    ).resolves.toBe(false);
    expect(attempts.currentSessionBinding(binding, "running")).toBe(true);
    expectCookiesUntouched();
  });

  it("封緘に失敗したら、cookie を 1 つも変えない", async () => {
    resolver.seal.mockRejectedValue(new Error("封緘できません"));

    await expect(storeBoundSession(record, beginLocal(), "running")).rejects.toThrow(
      "封緘できません",
    );
    expectCookiesUntouched();
  });

  it("通常の身元を現在の世代に関連付け、終了した世代からの保存は拒む", async () => {
    const binding = beginLocal();
    resolver.seal.mockResolvedValue("session-cookie");

    await expect(storeBoundSession(record, binding, "running")).resolves.toBe(true);
    expect(attempts.currentSessionBinding(binding, "active")).toBe(true);
    expect(writesOf("auth_session")).toHaveLength(1);
    cookieStore.set.mockClear();

    await expect(storeBoundSession(record, binding, "running")).resolves.toBe(false);
    expectCookiesUntouched();
  });

  it("ブラウザが保存できない大きさなら、Cookie を発行せずに断る", async () => {
    const binding = beginLocal();
    resolver.seal.mockResolvedValue(oversizedSession);

    await expect(storeBoundSession(record, binding, "running")).rejects.toThrow(
      new CookieTooLargeError("auth_session", 4097),
    );
    expectCookiesUntouched();
    expect(attempts.currentSessionBinding(binding, "active")).toBe(false);
  });
});

describe("discardBrowserSession", () => {
  it("従来の設定ではセッションと登録継続の参照だけを破棄する", async () => {
    expect(await discardBrowserSession()).toBe(true);
    expect(cookieStore.delete.mock.calls).toEqual([["auth_registration"], ["auth_session"]]);
    expectReplacedOnDiscard();
  });
  // sample:begin
  it("登録の参照、認可要求、session の cookie を、乱数の cookie より先に書く", async () => {
    await discardBrowserSession(beginLocal().generation);

    expect(writtenOrder()).toEqual([
      "auth_registration",
      "auth_tx",
      "auth_session",
      "auth_turn",
      "auth_last_turn",
    ]);
  });
  it("世代が一致するときだけ試行を終了して認可要求も破棄する", async () => {
    const binding = beginLocal();
    expect(await discardBrowserSession("previous")).toBe(false);
    expect(cookieStore.delete).not.toHaveBeenCalled();
    expect(cookieStore.set).not.toHaveBeenCalled();
    expect(await discardBrowserSession(binding.generation)).toBe(true);
    expect(cookieStore.delete.mock.calls).toEqual([
      ["auth_registration"],
      ["auth_tx"],
      ["auth_session"],
    ]);
    expectReplacedOnDiscard();
    expect(attempts.currentSessionBinding(binding, "running")).toBe(false);
  });
  describe("保存できない大きさで断ったとき", () => {
    const oversized = "a".repeat(4090);
    const store = {
      running: (binding: attempts.SessionBinding) => storeBoundSession(record, binding, "running"),
      federation: (binding: attempts.SessionBinding) =>
        storeTransaction({ ...transaction, binding }),
    };

    it.each(["running", "federation"] as const)(
      "%s の試行を入力前へ戻し、すぐにログインし直せる",
      async (stage) => {
        const binding = beginLocal(stage);
        resolver.seal.mockResolvedValue(oversizedSession);
        resolver.sealTransaction.mockResolvedValue(oversized);

        await expect(store[stage](binding)).rejects.toThrow(CookieTooLargeError);
        expect(attempts.readBrowserAttempt(binding.browser)?.stage).toBe("idle");
        expect(attempts.beginBrowserAttempt(binding.browser, stage)).not.toBeNull();
        expect(cookieStore.set).not.toHaveBeenCalled();
        expect(cookieStore.delete).not.toHaveBeenCalled();
      },
    );

    it.each(["running", "federation"] as const)(
      "%s の間に別の試行が始まっていれば、そちらは変えない",
      async (stage) => {
        const binding = beginLocal(stage);
        const newer: (string | undefined)[] = [];
        const seal = async () => {
          newer.push(attempts.beginBrowserAttempt(binding.browser, stage)?.generation);
          return oversized;
        };
        resolver.seal.mockImplementation(seal);
        resolver.sealTransaction.mockImplementation(seal);

        await expect(store[stage](binding)).rejects.toThrow(CookieTooLargeError);
        expect(newer).toEqual([expect.any(String)]);
        expect(attempts.readBrowserAttempt(binding.browser)).toMatchObject({
          stage,
          generation: newer[0],
        });
        expect(cookieStore.set).not.toHaveBeenCalled();
        expect(cookieStore.delete).not.toHaveBeenCalled();
      },
    );
  });
  // sample:end
});
