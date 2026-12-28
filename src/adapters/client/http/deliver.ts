import { failureOf } from "./failure";

/**
 * 同一オリジンの BFF へ、JSON の本文を 1 回だけ届ける。
 *
 * @remarks
 * 応答の本文は読みません。送った直後に画面を離れても届くよう、`keepalive` を付けます。
 *
 * @param path - 同一オリジンの絶対パス。クエリを含まない
 * @param body - JSON にできる本文
 * @throws 応答が `ok` でないとき `AppError`。通信そのものの失敗は、そのまま伝わる
 */
export async function deliver(path: string, body: unknown): Promise<void> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    keepalive: true,
  });

  if (!response.ok) {
    throw failureOf(response);
  }
}
