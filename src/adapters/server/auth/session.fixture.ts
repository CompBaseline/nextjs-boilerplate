import { SCREEN_PERSON } from "@/model/viewer.fixture";

import type { Requester, SignedInPerson } from "./session";

/**
 * `session` の代わりに、いまログインしている人を返す関数の組を作る。
 *
 * @param getAccessToken - いまの資格情報を返す関数。null を返せばログインしていない
 * @returns 画面を開いた人とそのままログインしている人として振る舞う関数の組
 */
export function signedInAs(getAccessToken: () => Promise<string | null>) {
  /**
   * いまの資格情報の持ち主を、画面を開いた人として返す。
   *
   * @returns 送信する人。資格情報が無ければ、ログインしていない人
   */
  const readRequester = async (): Promise<Requester> => {
    const accessToken = await getAccessToken();

    return accessToken === null
      ? { kind: "signed-out" }
      : { kind: "identified", reference: SCREEN_PERSON.reference, accessToken };
  };

  return {
    getAccessToken,
    readRequester,
    identifyPerson: async (): Promise<SignedInPerson> => {
      const requester = await readRequester();

      return requester.kind === "identified"
        ? { kind: "identified", reference: requester.reference }
        : requester;
    },
  };
}
