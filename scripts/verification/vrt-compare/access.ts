import { timingSafeEqual } from "node:crypto";
import { BlockList, isIPv6 } from "node:net";

const HOST_NAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i;

/** 起動のたびに発行するトークンを運ぶヘッダー。 */
export const TOKEN_HEADER = "x-vrt-compare-token";

/** 要求を受けるかを決める材料。 */
export type AccessPolicy = {
  /** この画面を開ける origin。 */
  readonly origins: readonly string[];
  /** この起動のトークン。 */
  readonly token: string;
};

/** 判定に使う、要求の項目。値は送られてきたままで、まだ信用しない。 */
export type AccessRequest = {
  readonly method: string | undefined;
  readonly host: string | undefined;
  readonly origin: string | undefined;
  readonly token: string | undefined;
};

const unspecified = new BlockList();
unspecified.addAddress("0.0.0.0");
unspecified.addAddress("::", "ipv6");

const loopback = new BlockList();
loopback.addSubnet("127.0.0.0", 8);
loopback.addAddress("::1", "ipv6");

/**
 * 待ち受ける宛先が、IP アドレスかホスト名の綴りであることを確かめる。
 *
 * @param host - 渡された宛先
 * @throws URL やポートの付いた綴りなど、宛先として読めないとき
 */
export function assertHostSpelling(host: string): void {
  if (!isIPv6(host) && !HOST_NAME.test(host)) {
    throw new Error(`待ち受ける宛先を読めません: ${host}`);
  }
}

/**
 * 1 つの口だけで待ち受ける宛先であることを確かめる。
 *
 * @param address - 名前を引いた後の IP アドレス
 * @throws すべての口で待ち受ける宛先のとき
 */
export function assertSingleAddress(address: string): void {
  if (unspecified.check(address, family(address))) {
    throw new Error(
      `${address} はすべての口で待ち受けます。使う口の IP アドレスかホスト名を VRT_COMPARE_HOST で渡してください。`,
    );
  }
}

/**
 * この機械の中だけに届く宛先か。
 *
 * @param address - IP アドレス
 * @returns ループバックなら true
 */
export function isLoopback(address: string): boolean {
  return loopback.check(address, family(address));
}

/**
 * 投稿できない起動なら、その理由を返す。
 *
 * @remarks
 * 端末から起動したときだけ投稿できるのは、エージェントが裏で起動した画面から、人の名前で投稿させないためである。
 *
 * @param address - 待ち受ける IP アドレス
 * @param write - 127.0.0.1 以外でも投稿すると指定したか
 * @param hasTerminal - 端末から起動したか
 * @returns 理由。投稿できるなら null
 */
export function readOnlyReasonFor(
  address: string,
  write: boolean,
  hasTerminal: boolean,
): string | null {
  if (!hasTerminal) {
    return "端末から起動していないため、投稿できません。端末で make vrt-compare を実行すると投稿できます。";
  }
  // 指定が無くても書き込みを許す、ただ 1 つの待ち受け先との比較。
  if (address === "127.0.0.1" || write) return null; // DevSkim: ignore DS162092

  // 伝える文に出す宛先で、接続はしない。
  return "127.0.0.1 以外で待ち受けているため、投稿できません。VRT_COMPARE_WRITE=1 を足して起動すると投稿できます。"; // DevSkim: ignore DS162092
}

/**
 * この画面を開ける origin を並べる。
 *
 * @param host - 渡された宛先
 * @param address - その名前を引いた IP アドレス
 * @param port - 待ち受けるポート
 * @returns origin の一覧。`localhost` を含むのは、ループバックで待ち受けるときだけ
 */
export function allowedOrigins(host: string, address: string, port: number): string[] {
  // 同じ機械を指す、もう 1 つの名前。
  const hosts = isLoopback(address) ? [host, address, "localhost"] : [host, address]; // DevSkim: ignore DS162092

  return [...new Set(hosts.map((name) => originOf(name, port)))];
}

/**
 * 宛先とポートから、ブラウザーが送るのと同じ綴りの origin を作る。
 *
 * @param host - IP アドレスかホスト名
 * @param port - ポート
 * @returns origin
 */
export function originOf(host: string, port: number): string {
  const name = isIPv6(host) ? `[${host}]` : host;

  // 手元のサーバーは証明書を持たず、http で配る。
  return new URL(`http://${name}:${port}`).origin; // DevSkim: ignore DS137138
}

/**
 * 要求の宛先が、待ち受けている宛先と一致するか。
 *
 * @remarks
 * 外のページが自分の名前の指す先をこの機械へ変えると、ブラウザーはそのページと同じ origin として
 * ここへ届ける。そのとき Host には外の名前が残るので、ここで断る。
 *
 * @param host - Host ヘッダーの値
 * @param policy - 判定の材料
 * @returns 一致すれば true
 */
export function isAllowedHost(host: string | undefined, policy: AccessPolicy): boolean {
  // 手元のサーバーは証明書を持たず、http で配る。
  return host !== undefined && policy.origins.includes(`http://${host.toLowerCase()}`); // DevSkim: ignore DS137138
}

/**
 * `/api/` への要求を受けるか。
 *
 * @remarks
 * GET で origin を見ないのは、同じ origin からの GET にはブラウザーが Origin を付けないためである。
 *
 * @param request - 要求の項目
 * @param policy - 判定の材料
 * @returns 受けてよければ true
 */
export function isAllowedCall(request: AccessRequest, policy: AccessPolicy): boolean {
  if (!isAllowedHost(request.host, policy)) return false;
  if (!sameToken(request.token, policy.token)) return false;
  if (request.method === "GET") return true;

  return request.origin !== undefined && policy.origins.includes(request.origin);
}

/**
 * トークンが一致するかを、中身によって時間の変わらない比べ方で確かめる。
 *
 * @param given - 送られてきた値
 * @param expected - この起動のトークン
 * @returns 一致すれば true
 */
function sameToken(given: string | undefined, expected: string): boolean {
  const left = Buffer.from(given ?? "");
  const right = Buffer.from(expected);

  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * IP アドレスの族を、`BlockList` が受け取る綴りで返す。
 *
 * @param address - IP アドレス
 * @returns アドレスの族
 */
function family(address: string): "ipv4" | "ipv6" {
  return isIPv6(address) ? "ipv6" : "ipv4";
}
