import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { PARSED_ENVIRONMENT } from "@/config/environment.fixture";
import { findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { serveJson, serveWrite } from "../../../../vitest.setup.msw";

const { getAccessToken, getRegistrationAccessToken, getEnvironment } = vi.hoisted(() => ({
  getAccessToken: vi.fn(async (): Promise<string | null> => null),
  getRegistrationAccessToken: vi.fn(async (): Promise<string | null> => null),
  getEnvironment: vi.fn(() => PARSED_ENVIRONMENT),
}));

vi.mock("@/config/environment", () => ({ getEnvironment }));
vi.mock("../auth/session", async () => ({
  ...(await import("../auth/session.fixture")).signedInAs(getAccessToken),
  getRegistrationAccessToken,
}));

import { OTHER_PERSON, SCREEN_PERSON } from "@/model/viewer.fixture";
import type { UserScopedHttpClient } from "./request";
import {
  getCarryOverClient, // sample:line
  getRegistrationClient,
  getUserScopedClient,
  getViewerWriteClient,
} from "./user-scoped-client";

const PING_URL = `${PARSED_ENVIRONMENT.APP_API_BASE_URL}/v1/ping`;

const schema = z.object({ ok: z.boolean() });

beforeEach(() => {
  getAccessToken.mockResolvedValue(null);
});

describe("getUserScopedClient", () => {
  // ----- 正常系 -----
  it("呼び出しをまたいで同じ client を返す", () => {
    expect(getUserScopedClient()).toBe(getUserScopedClient());
  });

  it("設定の接続先へ送る", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const requests = serveJson(PING_URL, { ok: true });

    await getUserScopedClient().request({ path: "/v1/ping", schema });

    expect(requests[0]?.url).toBe(PING_URL);
  });

  it("session の資格情報を要求のたびに解決して Bearer として載せる", async () => {
    const requests = serveJson(PING_URL, { ok: true });

    getAccessToken.mockResolvedValue("first-token");
    await getUserScopedClient().request({ path: "/v1/ping", schema });
    getAccessToken.mockResolvedValue("second-token");
    await getUserScopedClient().request({ path: "/v1/ping", schema });

    expect(requests[0]?.headers.get("authorization")).toBe("Bearer first-token");
    expect(requests[1]?.headers.get("authorization")).toBe("Bearer second-token");
  });

  it("画面を開いた人を渡した読み取りは、照合した人の資格情報で送る", async () => {
    getAccessToken.mockResolvedValueOnce("checked-token").mockResolvedValue("later-token");
    const requests = serveJson(PING_URL, { ok: true });

    await getUserScopedClient().request({ path: "/v1/ping", schema, viewer: SCREEN_PERSON });

    expect(requests[0]?.headers.get("authorization")).toBe("Bearer checked-token");
  });

  // ----- 異常系 -----
  it("画面を開いた人と別の人なら、読み取りも送らない", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const requests = serveJson(PING_URL, { ok: true });

    await expect(
      getUserScopedClient().request({ path: "/v1/ping", schema, viewer: OTHER_PERSON }),
    ).rejects.toSatisfy((error: unknown) => findAppError(error)?.kind === ErrorKind.VIEWER_CHANGED);
    expect(requests).toHaveLength(0);
  });

  it("資格情報が無く、任意とも宣言していない要求は送らずに未認証で落とす", async () => {
    const requests = serveJson(PING_URL, { ok: true });

    await expect(getUserScopedClient().request({ path: "/v1/ping", schema })).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.UNAUTHENTICATED,
    );
    expect(requests).toHaveLength(0);
  });

  it("型を外して書き込みを渡されても、読み取りとして送る", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const reads = serveJson(PING_URL, { ok: true });
    const writes = serveWrite("post", PING_URL, { ok: true });
    const spec = { path: "/v1/ping", schema, method: "POST" as const };

    // @ts-expect-error -- 読み取りの口は method を受け取らない
    await getUserScopedClient().request(spec);

    expect(writes).toHaveLength(0);
    expect(reads).toHaveLength(1);
  });

  it("型では、本文も method も受け取らない", () => {
    const read = { path: "/v1/ping", schema };
    const withBody = { ...read, body: {} };
    const withMethod = { ...read, method: "GET" as const };
    const accept = (spec: Parameters<ReturnType<typeof getUserScopedClient>["request"]>[0]) => spec;

    expect(accept(read)).toBe(read);
    // @ts-expect-error -- 本文を受け取らない
    expect(accept(withBody)).toBe(withBody);
    // @ts-expect-error -- method を受け取らない
    expect(accept(withMethod)).toBe(withMethod);
  });
});

describe("getViewerWriteClient", () => {
  const write = { path: "/v1/ping", schema, method: "POST" as const };

  it("主体に紐づく汎用の client としては渡せない", () => {
    const accept = (_client: UserScopedHttpClient) => undefined;

    // @ts-expect-error -- 広い型に渡せると、画面を開いた人のない書き込みが通る
    expect(accept(getViewerWriteClient())).toBeUndefined();
  });

  // ----- 正常系 -----
  it("呼び出しをまたいで同じ client を返す", () => {
    expect(getViewerWriteClient()).toBe(getViewerWriteClient());
  });

  it("画面を開いた人のままなら、その人の資格情報で送る", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const requests = serveWrite("post", PING_URL, { ok: true });

    await getViewerWriteClient().request({ ...write, viewer: SCREEN_PERSON });

    expect(requests[0]?.headers.get("authorization")).toBe("Bearer access-token");
  });

  // ----- 異常系 -----
  it("別の人なら送らない", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const requests = serveWrite("post", PING_URL, { ok: true });

    await expect(
      getViewerWriteClient().request({ ...write, viewer: OTHER_PERSON }),
    ).rejects.toSatisfy((error: unknown) => findAppError(error)?.kind === ErrorKind.VIEWER_CHANGED);
    expect(requests).toHaveLength(0);
  });

  it("画面を開いた人を渡さない書き込みは、型を外しても送らない", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const requests = serveWrite("post", PING_URL, { ok: true });

    // @ts-expect-error -- 書き込みには、画面を開いた人が要る
    await expect(getViewerWriteClient().request(write)).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.INTERNAL,
    );
    expect(requests).toHaveLength(0);
  });

  it("型では、書き込みの method が無い指定も、GET の指定も受け取らない", () => {
    const withoutMethod = { path: "/v1/ping", schema, viewer: SCREEN_PERSON };
    const withGet = { ...withoutMethod, method: "GET" as const };
    const accept = (spec: Parameters<ReturnType<typeof getViewerWriteClient>["request"]>[0]) =>
      spec;

    // @ts-expect-error -- 書き込みの method が要る
    expect(accept(withoutMethod)).toBe(withoutMethod);
    // @ts-expect-error -- GET は書き込みではない
    expect(accept(withGet)).toBe(withGet);
  });

  it.each([{ method: "GET" as const }, {}])(
    "書き込みの method でない %j は、型を外しても送らない",
    async (method) => {
      getAccessToken.mockResolvedValue("access-token");
      const requests = serveJson(PING_URL, { ok: true });
      const spec = { path: "/v1/ping", schema, viewer: SCREEN_PERSON, ...method };

      // @ts-expect-error -- 書き込みの method が要る
      await expect(getViewerWriteClient().request(spec)).rejects.toSatisfy(
        (error: unknown) => findAppError(error)?.kind === ErrorKind.INTERNAL,
      );
      expect(requests).toHaveLength(0);
    },
  );
});

// sample:begin
describe("getCarryOverClient", () => {
  it("型を外して別の書き込みを渡されても、引き継ぎとして送る", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const writes = serveWrite("post", PING_URL, { ok: true });
    const merges = serveWrite("post", `${PARSED_ENVIRONMENT.APP_API_BASE_URL}/v1/carts/me/merge`, {
      ok: true,
    });
    const spec = { path: "/v1/ping", schema, method: "POST" as const };

    // @ts-expect-error -- 引き継ぎの口は、ほかの宛先を受け取らない
    await getCarryOverClient().request(spec);

    expect(writes).toHaveLength(0);
    expect(merges).toHaveLength(1);
  });

  it("主体に紐づく汎用の client としては渡せない", () => {
    const accept = (_client: UserScopedHttpClient) => undefined;

    // @ts-expect-error -- 広い型に渡せると、引き継ぎ以外の書き込みが通る
    expect(accept(getCarryOverClient())).toBeUndefined();
  });

  it("引き継ぎを、いまの資格情報で送る", async () => {
    getAccessToken.mockResolvedValue("access-token");
    const path = "/v1/carts/me/merge";
    const requests = serveWrite("post", `${PARSED_ENVIRONMENT.APP_API_BASE_URL}${path}`, {
      ok: true,
    });

    await getCarryOverClient().request({ path, method: "POST", schema });

    expect(requests[0]?.headers.get("authorization")).toBe("Bearer access-token");
  });
});
// sample:end

describe("getRegistrationClient", () => {
  const path = "/v1/users/me/registration-status";
  const base = PARSED_ENVIRONMENT.APP_API_BASE_URL;

  it("登録専用のクライアントを再利用する", () => {
    expect(getRegistrationClient()).toBe(getRegistrationClient());
    expect(getRegistrationClient()).not.toBe(getUserScopedClient());
  });

  it("照会と登録のたびに登録用の資格情報を取得する", async () => {
    const reads = serveJson(base + path, { ok: true });
    const writes = serveWrite("post", `${base}/v1/users`, { ok: true });
    getAccessToken.mockResolvedValue("regular");
    getRegistrationAccessToken.mockResolvedValueOnce("first").mockResolvedValueOnce("second");
    await getRegistrationClient().request({ path, schema });
    await getRegistrationClient().request({ method: "POST", path: "/v1/users", body: {}, schema });
    expect(reads[0]?.headers.get("authorization")).toBe("Bearer first");
    expect(writes[0]?.headers.get("authorization")).toBe("Bearer second");
  });

  it("登録用の資格情報がなければ通常の資格情報があっても送信しない", async () => {
    const requests = serveJson(base + path, { ok: true });
    getAccessToken.mockResolvedValue("regular");
    await expect(getRegistrationClient().request({ path, schema })).rejects.toSatisfy(
      (error: unknown) => findAppError(error)?.kind === ErrorKind.UNAUTHENTICATED,
    );
    expect(requests).toHaveLength(0);
  });
});
