import "server-only";

import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import type { LocalSignInConfig } from "@/config/auth/auth.schema";
import { createServiceCredential } from "../auth/service-credential";

const RESPONSE_LIMIT = 64 * 1024;
/**
 * 専用の信頼先で、認証開始と追加入力だけを中継する。
 * @param config - ローカル専用接続の設定
 * @returns 共通クライアントに渡す TLS 接続。応答から別の宛先へ追従しない。CA の読み込みに失敗したら、次の要求で読み直す
 */
export function createSignInTransport(config: LocalSignInConfig): typeof fetch {
  const serviceCredential = createServiceCredential(config.keyFile);
  let certificate: Promise<Buffer> | undefined;

  return async (input, init) => {
    if (typeof input !== "string" || init?.method !== "POST" || typeof init.body !== "string") {
      throw new Error("認証要求の形式が不正です");
    }
    const url = new URL(input);
    if (
      url.origin !== config.origin ||
      url.search !== "" ||
      url.hash !== "" ||
      url.username !== "" ||
      url.password !== "" ||
      (url.pathname !== "/v1/sign-ins" && url.pathname !== "/v1/sign-ins/challenges")
    ) {
      throw new Error("認証の接続先が不正です");
    }
    const payload = init.body;
    certificate ??= readFile(config.caFile).catch((cause: unknown) => {
      certificate = undefined;

      throw cause;
    });
    const [ca, credential] = await Promise.all([certificate, serviceCredential()]);

    return new Promise<Response>((resolve, reject) => {
      const upstream = request(
        url,
        {
          method: "POST",
          signal: init.signal ?? undefined,
          ca,
          // 古いプロトコルでの接続を防ぐ最低バージョン。下限の指定方法を変えるときに除外を外す。
          minVersion: "TLSv1.2", // DevSkim: ignore DS440001
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
            "X-Bff-Credential": credential,
          },
        },
        (incoming) => {
          const status = incoming.statusCode ?? 502;
          if (status < 200 || status > 599) {
            reject(new Error("認証の応答の status が範囲外です"));
            incoming.destroy();
            return;
          }
          const headers = new Headers();
          for (const [name, value] of Object.entries(incoming.headers)) {
            if (typeof value === "string") headers.set(name, value);
          }
          const succeeded = status < 300 && status !== 204 && status !== 205;
          // 本文を待たずに応答を返す。待つ間に時間切れになると、受けた status まで失われる。
          resolve(new Response(succeeded ? readableBody(incoming) : null, { status, headers }));
          if (!succeeded) incoming.destroy();
        },
      );
      upstream.on("error", reject);
      // 101 を受けると、応答も失敗も届かず、接続が閉じたことだけが届く。
      upstream.on("close", () => reject(new Error("認証の応答がありません")));
      upstream.end(payload);
    });
  };
}

/**
 * 成功の応答の本文を、上限まで流す。上限を超えたときと途中で切れたときは、読む側を失敗させる。
 *
 * @param incoming - 認証先の応答
 * @returns 応答の本文
 */
function readableBody(incoming: IncomingMessage): ReadableStream<Uint8Array<ArrayBuffer>> {
  let size = 0;

  return new ReadableStream({
    start(controller) {
      incoming.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > RESPONSE_LIMIT) {
          controller.error(new Error("認証の応答が上限を超えました"));
          incoming.destroy();
          return;
        }
        controller.enqueue(new Uint8Array(chunk));
      });
      incoming.on("error", (error) => controller.error(error));
      incoming.on("end", () => {
        if (!incoming.destroyed) controller.close();
      });
    },
    cancel() {
      incoming.destroy();
    },
  });
}
