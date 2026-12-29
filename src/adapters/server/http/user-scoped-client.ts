import "server-only";

import { getApiConfig } from "@/config/api/api.server";
import { getHttpConfig } from "@/config/http/http.server";
import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

import { getAccessToken, getRegistrationAccessToken } from "../auth/session";
import { authorizeViewer } from "../auth/viewer";
import {
  createHttpClient,
  type UserScopedHttpClient,
  type UserScopedRequestSpec,
  type ViewerBoundHttpClient,
  type ViewerReadSpec,
  type ViewerWriteSpec,
  type WriteMethod,
} from "./request";

let client: ViewerBoundHttpClient | undefined;
type RegistrationRequest<T> = UserScopedRequestSpec<T> & { allowAnonymous?: never } & (
    | { path: "/v1/users/me/registration-status" | "/v1/users/me/roles"; method?: "GET" }
    | { path: "/v1/users"; method: "POST" }
  );
/** 読み取りの要求が持てない指定。 */
type ReadOnly = {
  method?: never;
  body?: never;
  form?: never;
  multipart?: never;
  idempotent?: never;
};
/** 読み取りの要求。method も本文も持てない。 */
type ReadRequest<T> = UserScopedRequestSpec<T> & ReadOnly & { viewer?: never };
/** 画面を開いた人として読む要求。 */
type ViewerReadRequest<T> = Omit<ViewerReadSpec<T>, "method"> & ReadOnly;
// sample:begin
/** ログインの前に作ったカートを引き継ぐ要求。 */
type CarryOverRequest<T> = UserScopedRequestSpec<T> & {
  path: "/v1/carts/me/merge";
  method: "POST";
  allowAnonymous?: never;
  viewer?: never;
};
// sample:end

const WRITE_METHODS: ReadonlySet<string> = new Set<WriteMethod>(["POST", "PUT", "PATCH", "DELETE"]);

let registrationClient: UserScopedHttpClient | undefined;

/**
 * 主体に紐づくものを運ぶ口が共有する接続先。
 *
 * @remarks
 * 1 つに寄せる理由（retry budget と circuit breaker の状態）は [adapters](../../README.md) の
 * "`use cache` is what persists across requests" が持ちます。読み取りと書き込みで口を分けても、状態は
 * 分けません。
 *
 * @returns 口が共有する client
 */
function sharedClient(): ViewerBoundHttpClient {
  client ??= createHttpClient({
    scope: "user-scoped",
    baseUrl: getApiConfig().baseUrl,
    maxUrlBytes: getHttpConfig().maxUrlBytes,
    getBearerToken: getAccessToken,
    authorizeWrite: authorizeViewer,
  });

  return client;
}

const reader = {
  request: <T>(spec: ReadRequest<T> | ViewerReadRequest<T>): Promise<T> =>
    sharedClient().request<T>({ ...spec, method: "GET" }),
};

const viewerWriter = {
  request: async <T>(spec: ViewerWriteSpec<T>): Promise<T> => {
    const { method, viewer }: { method?: string; viewer?: unknown } = spec;

    if (viewer === undefined || method === undefined || !WRITE_METHODS.has(method)) {
      throw createAppError(ErrorKind.INTERNAL, {
        cause: new Error(`画面を開いた人か、書き込みの method がありません: ${spec.path}`),
      });
    }

    return sharedClient().request<T>(spec);
  },
};

// sample:begin
const carryOver = {
  request: <T>(spec: CarryOverRequest<T>): Promise<T> =>
    sharedClient().request<T>({ ...spec, path: "/v1/carts/me/merge", method: "POST" }),
};
// sample:end

/**
 * 主体に紐づくものを読む口。
 *
 * @remarks
 * 書き込みには {@link getViewerWriteClient} を使います。`viewer` を渡すと、画面を開いた人といまの人を
 * 比べ、その人の資格情報で読みます。違えば送らずに投げます。
 *
 * **資格情報が取れなくても送ってよい要求には、呼ぶ側が `allowAnonymous` を立てます。** 立ててよいのは
 * 契約が認証を任意と宣言した operation だけで、判断の仕方は同じ README の
 * "The connection point decides whether credentials are attached; the request decides whether
 * sending is allowed" が持ちます。
 *
 * @returns 読み取りだけを送れる client
 */
export function getUserScopedClient(): {
  readonly request: <T>(spec: ReadRequest<T> | ViewerReadRequest<T>) => Promise<T>;
} {
  return reader;
}

/**
 * 画面を開いた人として書き込む口。
 *
 * @remarks
 * 画面を開いた人（`viewer`）といまの人を、送る前に比べます。違えば送らずに投げます。
 *
 * @returns 書き込みだけを送れる client
 */
export function getViewerWriteClient(): {
  readonly request: <T>(spec: ViewerWriteSpec<T>) => Promise<T>;
} {
  return viewerWriter;
}

// sample:begin
/**
 * ログインした直後に、ログインの前に作ったカートを引き継ぐ口。
 *
 * @remarks
 * 引き継ぎは画面からの操作ではなく、画面を開いた人がいません。
 *
 * @returns 引き継ぎだけを送れる client
 */
export function getCarryOverClient(): {
  readonly request: <T>(spec: CarryOverRequest<T>) => Promise<T>;
} {
  return carryOver;
}
// sample:end

/**
 * 登録前の資格情報を登録用 API に限って送るクライアントを返す。
 * @returns リクエストごとに登録用 Bearer を解決するクライアント
 */
export function getRegistrationClient(): {
  readonly request: <T>(spec: RegistrationRequest<T>) => Promise<T>;
} {
  registrationClient ??= createHttpClient({
    scope: "user-scoped",
    baseUrl: getApiConfig().baseUrl,
    maxUrlBytes: getHttpConfig().maxUrlBytes,
    getBearerToken: getRegistrationAccessToken,
  });
  return registrationClient;
}
