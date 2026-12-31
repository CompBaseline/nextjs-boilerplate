import { beforeEach, describe, expect, it, vi } from "vitest";
import { CookieTooLargeError } from "@/adapters/server/auth/session-cookie";
import {
  beginBrowserAttempt,
  createBrowserAttempt,
  readBrowserAttempt,
  resetBrowserAttempt,
} from "@/adapters/server/auth/sign-in-attempt";
import { GET } from "./route";

const browserAttemptContext = vi.hoisted(() => vi.fn());
const matchesLocalAuthOrigin = vi.hoisted(() => vi.fn());

// sample:begin
const relayOwnedSignIn = vi.hoisted(() => vi.fn());
vi.mock("@/adapters/server/auth/owned-sign-in", () => ({ relayOwnedSignIn }));
// sample:end

const logger = vi.hoisted(() => ({ warn: vi.fn() }));
const startAuthorization = vi.hoisted(() => vi.fn());
const storeTransaction = vi.hoisted(() => vi.fn());
const assertAuthorizationAllowed = vi.hoisted(() => vi.fn());
const ownedSignInEnabled = vi.hoisted(() => vi.fn());
const prepareBrowserAttempt = vi.hoisted(() => vi.fn());

vi.mock("@/adapters/server/auth/resolver", () => ({
  getSessionResolver: () => ({ startAuthorization }),
}));
vi.mock("@/adapters/server/auth/session", () => ({
  ownedSignInEnabled,
  prepareBrowserAttempt,
  browserAttemptContext,
  matchesLocalAuthOrigin,
  storeTransaction,
  assertAuthorizationAllowed,
}));

vi.mock("@/logging/logging.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/logging/logging.server")>()),
  getLogger: () => logger,
}));

const transaction = {
  state: "state-value",
  codeVerifier: "verifier-value",
  nonce: "nonce-value",
  returnUrl: "/settings",
};

beforeEach(() => {
  vi.resetAllMocks();
  browserAttemptContext.mockResolvedValue(null);
  matchesLocalAuthOrigin.mockReturnValue(true);
  ownedSignInEnabled.mockReturnValue(false);
  startAuthorization.mockResolvedValue({
    authorizationUrl: "https://idp.example.test/oidc/authorize?client_id=x",
    transaction,
  });
});

/** 所有ログインの画面を開いたブラウザと、その画面からの開始要求を用意する。 */
function openOwnedForm() {
  ownedSignInEnabled.mockReturnValue(true);
  const browser = createBrowserAttempt();
  if (browser === null) throw new Error("ブラウザ参照を発行できませんでした");
  prepareBrowserAttempt.mockResolvedValue(browser);

  return {
    browser,
    submit: () => {
      const form = new URL("http://localhost:3000/api/auth/login");
      form.searchParams.set("formKey", readBrowserAttempt(browser)?.formKey ?? "");
      return GET(new Request(form));
    },
  };
}

describe("GET", () => {
  // ----- 正常系 -----
  it("IdP の認可画面へ送る", async () => {
    const response = await GET(new Request("http://localhost:3000/api/auth/login"));

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://idp.example.test/oidc/authorize?client_id=x",
    );
  });

  it("現行フォームからだけ連携ログインを開始し、その世代を一時状態へ保存する", async () => {
    ownedSignInEnabled.mockReturnValue(true);
    const browser = createBrowserAttempt();
    if (browser === null) throw new Error("ブラウザ参照を発行できませんでした");
    prepareBrowserAttempt.mockResolvedValue(browser);
    const key = readBrowserAttempt(browser)?.formKey ?? "";
    const form = new URL("http://localhost:3000/api/auth/login");
    form.searchParams.set("formKey", key);

    const response = await GET(new Request(form));

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://idp.example.test/oidc/authorize?client_id=x",
    );
    expect(storeTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        binding: { browser, generation: readBrowserAttempt(browser)?.generation },
      }),
    );

    const staleResponse = await GET(new Request(form));
    expect(staleResponse.headers.get("location")).toBe("/login");
    expect(startAuthorization).toHaveBeenCalledOnce();
    expect(storeTransaction).toHaveBeenCalledOnce();
  });

  it("復帰先を認可要求へ渡す", async () => {
    await GET(new Request("http://localhost:3000/api/auth/login?returnUrl=%2Faccount"));

    expect(startAuthorization).toHaveBeenCalledWith("/account");
  });

  it("一時状態を保存してから送り出す", async () => {
    await GET(new Request("http://localhost:3000/api/auth/login"));

    expect(storeTransaction).toHaveBeenCalledWith({ ...transaction, hasReturnUrl: false });
  });

  it("復帰先が無ければルートへ戻す前提で組む", async () => {
    await GET(new Request("http://localhost:3000/api/auth/login"));

    expect(startAuthorization).toHaveBeenCalledWith("/");
  });

  it.each(["prepare=1", ""])("準備後は復帰先を付けてログインへ戻す (%s)", async (query) => {
    ownedSignInEnabled.mockReturnValue(true);
    prepareBrowserAttempt.mockResolvedValue("browser");
    const response = await GET(
      new Request(`http://localhost:3000/api/auth/login?returnUrl=%2Faccount&${query}`),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login?returnUrl=%2Faccount");
    expect(startAuthorization).not.toHaveBeenCalled();
  });

  it.each([
    ["/", "%2F"],
    ["空文字", ""],
    ["別の origin", "https%3A%2F%2Fexample.test"],
  ])(
    "復帰先に %s を指定した要求では、準備後のログインに / を付けて戻す",
    async (_label, supplied) => {
      ownedSignInEnabled.mockReturnValue(true);
      prepareBrowserAttempt.mockResolvedValue("browser");
      const response = await GET(
        new Request(`http://localhost:3000/api/auth/login?returnUrl=${supplied}&prepare=1`),
      );
      expect(response.headers.get("location")).toBe("/login?returnUrl=%2F");
    },
  );

  it("登録待ちなら認可を開始せず登録画面へ送る", async () => {
    ownedSignInEnabled.mockReturnValue(true);
    prepareBrowserAttempt.mockResolvedValue("browser");
    browserAttemptContext.mockResolvedValue({ stage: "pending" });
    const response = await GET(new Request("http://localhost:3000/api/auth/login"));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/onboarding");
    expect(startAuthorization).not.toHaveBeenCalled();
  });

  it("登録待ちでも、準備の要求なら試行を準備してログインへ戻す", async () => {
    ownedSignInEnabled.mockReturnValue(true);
    prepareBrowserAttempt.mockResolvedValue("browser");
    browserAttemptContext.mockResolvedValue({ stage: "pending" });
    const response = await GET(new Request("http://localhost:3000/api/auth/login?prepare=1"));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login");
    expect(prepareBrowserAttempt).toHaveBeenCalledOnce();
  });

  it("準備の値が 1 でなければ、登録待ちを登録画面へ送る", async () => {
    ownedSignInEnabled.mockReturnValue(true);
    prepareBrowserAttempt.mockResolvedValue("browser");
    browserAttemptContext.mockResolvedValue({ stage: "pending" });
    const response = await GET(new Request("http://localhost:3000/api/auth/login?prepare=0"));
    expect(response.headers.get("location")).toBe("/onboarding");
  });

  it.each(["/account", "/"])(
    "復帰先に %s を指定した要求では、指定があったことを一時状態に残す",
    async (returnUrl) => {
      const query = new URLSearchParams({ returnUrl });
      await GET(new Request(`http://localhost:3000/api/auth/login?${query}`));

      expect(storeTransaction).toHaveBeenCalledWith({ ...transaction, hasReturnUrl: true });
    },
  );

  // ----- 異常系 -----
  it.each([
    { origin: false, site: "same-origin" },
    { origin: true, site: "cross-site" },
  ])("送信元の一致が $origin でサイトが $site なら試行を準備しない", async ({ origin, site }) => {
    ownedSignInEnabled.mockReturnValue(true);
    matchesLocalAuthOrigin.mockReturnValue(origin);
    const response = await GET(
      new Request("http://localhost:3000/api/auth/login", { headers: { "sec-fetch-site": site } }),
    );
    expect(response.status).toBe(403);
    expect(prepareBrowserAttempt).not.toHaveBeenCalled();
  });

  it.each(["", "?prepare=1"])("試行を準備できなければ 503 を返す（条件「%s」）", async (query) => {
    ownedSignInEnabled.mockReturnValue(true);
    prepareBrowserAttempt.mockResolvedValue(null);
    const response = await GET(new Request(`http://localhost:3000/api/auth/login${query}`));
    expect(response.status).toBe(503);
    expect(startAuthorization).not.toHaveBeenCalled();
  });

  it("認可要求の準備中に世代が変われば一時状態を保存しない", async () => {
    ownedSignInEnabled.mockReturnValue(true);
    const browser = createBrowserAttempt();
    if (browser === null) throw new Error("ブラウザ参照を発行できませんでした");
    prepareBrowserAttempt.mockResolvedValue(browser);
    const form = new URL("http://localhost:3000/api/auth/login");
    form.searchParams.set("formKey", readBrowserAttempt(browser)?.formKey ?? "");
    startAuthorization.mockImplementationOnce(async () => {
      resetBrowserAttempt(browser);
      return { authorizationUrl: "https://idp.example.test/oidc/authorize", transaction };
    });
    const response = await GET(new Request(form));
    expect(startAuthorization).toHaveBeenCalledOnce();
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login");
    expect(storeTransaction).not.toHaveBeenCalled();
  });

  it("外部 URL の復帰先を落とす", async () => {
    await GET(
      new Request("http://localhost:3000/api/auth/login?returnUrl=https%3A%2F%2Fevil.example.test"),
    );

    expect(startAuthorization).toHaveBeenCalledWith("/");
  });

  it("IdP へ到達できなければ、理由と復帰先を付けてログインへ戻す", async () => {
    startAuthorization.mockRejectedValue(new Error("IdP へ到達できません"));

    const response = await GET(
      new Request("https://internal.example.test:3000/api/auth/login?returnUrl=%2Faccount"),
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login?returnUrl=%2Faccount&error=unavailable");
    expect(storeTransaction).not.toHaveBeenCalled();
  });

  it("許していない origin の認可画面へは送らず、一時状態も保存せずにログインへ戻す", async () => {
    assertAuthorizationAllowed.mockImplementation(() => {
      throw new Error("認可画面の origin が許可されていません");
    });

    const response = await GET(
      new Request("http://localhost:3000/api/auth/login?returnUrl=%2Faccount"),
    );

    expect(assertAuthorizationAllowed).toHaveBeenCalledWith(
      "https://idp.example.test/oidc/authorize?client_id=x",
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login?returnUrl=%2Faccount&error=unavailable");
    expect(storeTransaction).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: "認可画面の origin を許していない",
      step: assertAuthorizationAllowed,
      failure: new Error("認可画面の origin が許可されていません"),
      error: "unavailable",
    },
    {
      label: "一時状態が大きすぎて保存できない",
      step: storeTransaction,
      failure: new CookieTooLargeError("auth_tx", 4097),
      error: "not-saved",
    },
  ])("$labelときは試行を戻し、同じ画面からやり直せる", async ({ step, failure, error }) => {
    const { browser, submit } = openOwnedForm();
    step.mockImplementationOnce(() => {
      throw failure;
    });

    const refused = await submit();
    expect(refused.headers.get("location")).toBe(`/login?returnUrl=%2F&error=${error}`);
    expect(readBrowserAttempt(browser)?.stage).toBe("idle");

    const retried = await submit();
    expect(retried.headers.get("location")).toBe(
      "https://idp.example.test/oidc/authorize?client_id=x",
    );
    expect(storeTransaction).toHaveBeenLastCalledWith(
      expect.objectContaining({
        binding: { browser, generation: readBrowserAttempt(browser)?.generation },
      }),
    );
  });

  it("遅れて届いた失敗は、後から始めた試行を戻さない", async () => {
    const { browser, submit } = openOwnedForm();
    let later: ReturnType<typeof beginBrowserAttempt> = null;
    startAuthorization.mockImplementationOnce(async () => {
      resetBrowserAttempt(browser);
      later = beginBrowserAttempt(
        browser,
        "federation",
        readBrowserAttempt(browser)?.formKey ?? "",
      );
      throw new Error("IdP へ到達できません");
    });

    await submit();

    const { stage, generation } = readBrowserAttempt(browser) ?? {};
    expect(stage).toBe("federation");
    expect(later).toEqual({ browser, generation });
  });

  it("一時状態を保存できなくても、認可画面へは送らない", async () => {
    storeTransaction.mockRejectedValue(new Error("cookie を置けません"));

    const response = await GET(new Request("https://internal.example.test:3000/api/auth/login"));

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login?returnUrl=%2F&error=unavailable");
  });

  it("一時状態をブラウザが保存できなければ、大きさを記録し、復帰先を持ち回らずログインへ戻す", async () => {
    const tooLarge = new CookieTooLargeError("auth_tx", 4097);
    storeTransaction.mockRejectedValue(tooLarge);

    const response = await GET(
      new Request("https://internal.example.test:3000/api/auth/login?returnUrl=%2Faccount"),
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login?returnUrl=%2F&error=not-saved");
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith("ログインの状態を保存できませんでした", {
      cause: String(tooLarge),
    });
  });
});

// sample:begin
describe("POST", () => {
  it("所有ログインにリクエストを一度だけ渡し応答をそのまま返す", async () => {
    const { POST } = await import("./route");
    const request = new Request("http://localhost:3000/api/auth/login", { method: "POST" });
    const response = Response.redirect("http://localhost:3000/account", 303);
    relayOwnedSignIn.mockResolvedValue(response);

    await expect(POST(request)).resolves.toBe(response);
    expect(relayOwnedSignIn).toHaveBeenCalledOnce();
    expect(relayOwnedSignIn.mock.calls[0]?.[0]).toBe(request);
  });
});
// sample:end
