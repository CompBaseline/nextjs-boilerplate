import { connect, createServer } from "node:net";

const PROBE_TIMEOUT = 1_000;

/** この機械の中だけに届く宛先。ポートが空いているかは、この両方で確かめる。 */
export const LOOPBACK = ["127.0.0.1", "::1"] as const; // DevSkim: ignore DS162092

/**
 * ポートが空いているかを確かめ、塞がっていれば止める。
 *
 * @remarks
 * 待ち受けられるかだけでなく、繋がるかも見る。別のアドレス族を掴んでいる相手の隣では待ち受けに
 * 成功し、`localhost` で開いたブラウザーは相手の側へ届くためである。
 *
 * @param port - 使おうとしているポート
 * @param knob - 空いている番号を渡す変数。文面に出す
 * @param host - 待ち受ける宛先
 * @defaultValue host は `127.0.0.1`
 * @throws ループバックか `host` で何かが応答するとき。`host` で待ち受けられないとき
 */
export async function assertPortFree(
  port: number,
  knob: string,
  host: string = LOOPBACK[0],
): Promise<void> {
  for (const target of new Set([...LOOPBACK, host])) {
    if (await answers(target, port)) {
      throw new Error(
        `ポート ${port} で ${target} が応答します。空いている番号を ${knob} で渡してください。`,
      );
    }
  }

  await new Promise<void>((resolve, reject) => {
    const probe = createServer();

    probe.once("error", () => {
      reject(
        new Error(
          `${host} のポート ${port} で待ち受けられません。空いている番号を ${knob} で渡してください。`,
        ),
      );
    });
    probe.once("listening", () => {
      probe.close(() => resolve());
    });
    probe.listen(port, host);
  });
}

/**
 * その宛先で何かが応答するか。届かなければ空きとして読む。
 *
 * @param host - 繋ぐ宛先
 * @param port - 繋ぐポート
 * @returns 繋がれば true
 */
function answers(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    /**
     * 接続を閉じて、答えを確定する。
     *
     * @param result - 応答があったか
     */
    const settle = (result: boolean): void => {
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(PROBE_TIMEOUT, () => settle(false));
    socket.once("connect", () => settle(true));
    socket.once("error", () => settle(false));
  });
}
