import type { OpenedComparison } from "../../../lib/comparison";
import type { ReviewComment } from "../../../lib/review-comment";

/** baseline-approve の判定と、その理由。 */
export type Verdict = { readonly approved: boolean; readonly message: string };

/** 比較のサーバーの呼び出し。失敗は、画面に出せる文面の Error で投げる。 */
export type CompareClient = {
  /** PR を開き、比較の結果を返す。 */
  readonly open: (pullRequest: number) => Promise<OpenedComparison>;
  /** 比較に出てくる画像を取る。同じ比較の中では、同じ画像を取り直さない。 */
  readonly image: (key: string, sha: string) => Promise<Blob>;
  /** コメントを投稿する。もう投稿したコメントは、送り直しても増えない。 */
  readonly comment: (key: string, comments: readonly ReviewComment[]) => Promise<void>;
  /** baseline-approve を付け、判定を返す。 */
  readonly approve: (key: string) => Promise<Verdict>;
  /** 画像を手放し、サーバーにも手放させる。届かなくても、失敗を伝えない。 */
  readonly release: () => void;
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

  /**
   * JSON の本文を送る。
   *
   * @param path - 呼び出す位置
   * @param body - 送る中身
   * @returns 成功した応答
   */
  const post = (path: string, body: unknown) =>
    call(path, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  return {
    open: async (pullRequest) => (await post("/api/comparison", { pullRequest })).json(),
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
    comment: async (key, comments) => {
      await post("/api/comments", { key, comments });
    },
    approve: async (key) => (await post("/api/approval", { key })).json(),
    release: () => {
      held = null;
      post("/api/release", {}).catch(() => undefined);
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
