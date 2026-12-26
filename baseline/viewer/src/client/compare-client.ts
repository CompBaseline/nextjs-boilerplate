import type { Comparison } from "../../../lib/comparison";

/** 比較のサーバーの呼び出し。失敗は、画面に出せる文面の Error で投げる。 */
export type CompareClient = {
  /** PR を開き、比較の結果を返す。 */
  readonly open: (pullRequest: number) => Promise<Comparison>;
  /** 比較に出てくる画像を取る。同じ比較の中では、同じ画像を取り直さない。 */
  readonly image: (key: string, sha: string) => Promise<Blob>;
};

/**
 * 比較のサーバーの呼び出しを作る。
 *
 * @param token - この起動のトークン
 * @returns 呼び出し
 */
export function createCompareClient(token: string): CompareClient {
  // ヘッダーの名前は、scripts/vrt-compare/access.ts の TOKEN_HEADER と同じにする。
  const headers = { "x-vrt-compare-token": token };
  let held: { readonly key: string; readonly blobs: Map<string, Promise<Blob>> } | null = null;

  return {
    open: async (pullRequest) => {
      const response = await call("/api/comparison", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ pullRequest }),
      });

      return response.json();
    },
    image: (key, sha) => {
      if (held?.key !== key) held = { key, blobs: new Map() };
      const { blobs } = held;
      const known = blobs.get(sha);
      if (known !== undefined) return known;

      const loading = call(`/api/image?${new URLSearchParams({ key, sha })}`, { headers }).then(
        (response) => response.blob(),
      );
      blobs.set(sha, loading);
      loading.catch(() => blobs.delete(sha));

      return loading;
    },
  };
}

/**
 * サーバーを呼び、断られたら、その理由を投げる。
 *
 * @param path - 呼び出す位置
 * @param init - 要求の内容
 * @returns 成功した応答
 * @throws 届かないとき。サーバーが断ったとき
 */
async function call(path: string, init: RequestInit): Promise<Response> {
  const response = await fetch(path, init).catch(() => {
    throw new Error("サーバーに届きません。make vrt-compare が動いているか確かめてください。");
  });
  if (response.ok) return response;

  const failure: unknown = await response.json().catch(() => null);
  const message =
    failure !== null && typeof failure === "object" && "message" in failure
      ? String(failure.message)
      : `サーバーが ${response.status} を返しました。`;
  throw new Error(message);
}
