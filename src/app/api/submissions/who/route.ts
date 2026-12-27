import { identifyPerson } from "@/adapters/server/auth/session";

/**
 * いまログインしている人の照合値を返す。
 *
 * @remarks
 * 画面が、開いたときの人のままかを確かめるために使います。返すのは照合値だけです。
 *
 * @returns 照合値。ログインしていないか、誰かを言い切れなければ null
 */
export async function GET(): Promise<Response> {
  const signedIn = await identifyPerson();
  const person = signedIn.kind === "identified" ? signedIn.reference : null;

  return Response.json({ person }, { headers: { "Cache-Control": "no-store" } });
}
