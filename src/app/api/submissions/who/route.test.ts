import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentViewer } from "@/adapters/server/auth/session";
import {
  SCREEN_VIEWER_AS_HEADER,
  SCREEN_VIEWER_ATTEMPT_HEADER,
  SCREEN_VIEWER_HEADER,
  SCREEN_VIEWER_VALID_FOR_HEADER,
} from "@/model/viewer";
import { OTHER_PERSON, SCREEN_PERSON } from "@/model/viewer.fixture";

const readCurrentViewer = vi.hoisted(() => vi.fn<() => Promise<CurrentViewer>>());
const guestReference = vi.hoisted(() => vi.fn<() => Promise<string | null>>()); // sample:line
vi.mock("@/adapters/server/auth/session", () => ({ readCurrentViewer }));
vi.mock("@/adapters/server/api/cart-session", () => ({ guestReference })); // sample:line

import { GET } from "./route";

const PERSON = SCREEN_PERSON.reference;
const ATTEMPT = "attempt-1";

const NOW = new Date("2030-01-01T00:00:00Z");
/** いまから指定した長さの後に切れる時刻。 */
const after = (ms: number) => new Date(NOW.getTime() + ms);
const expiresAt = after(60_000);

const MEMBER: CurrentViewer = { kind: "member", reference: PERSON, role: "user", expiresAt };
const ADMIN: CurrentViewer = { ...MEMBER, role: "admin" };
const REGISTERING: CurrentViewer = {
  kind: "registering",
  reference: PERSON,
  attempt: ATTEMPT,
  expiresAt,
  isSettled: false, // sample:line
};
const SIGNED_OUT: CurrentViewer = { kind: "signed-out" };

/** 立場を載せて訊く。渡さない値は載せない。 */
function ask(viewedAs?: string, viewer: string | undefined = PERSON, attempt?: string) {
  const headers = new Headers();
  if (viewer !== "") headers.set(SCREEN_VIEWER_HEADER, viewer);
  if (viewedAs !== undefined) headers.set(SCREEN_VIEWER_AS_HEADER, viewedAs);
  if (attempt !== undefined) headers.set(SCREEN_VIEWER_ATTEMPT_HEADER, attempt);

  return GET(new Request("http://localhost/", { headers }));
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  readCurrentViewer.mockReset().mockResolvedValue(MEMBER);
  guestReference.mockReset().mockResolvedValue(null); // sample:line
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET", () => {
  // ----- 本人として開いた画面 -----
  it.each<[string, CurrentViewer, number]>([
    ["同じ人なら 204", MEMBER, 204],
    ["同じ人が管理者でも 204", ADMIN, 204],
    ["同じ人が登録の途中なら 409", REGISTERING, 409],
    ["別の人なら 412", { ...MEMBER, reference: OTHER_PERSON.reference }, 412],
    ["別の人が登録の途中でも 412", { ...REGISTERING, reference: OTHER_PERSON.reference }, 412],
    ["誰かを言い切れなければ 412", { kind: "unidentified" }, 412],
    ["誰もログインしていなければ 401", SIGNED_OUT, 401],
  ])("%s を、本文を持たせずに返す", async (_, current, status) => {
    readCurrentViewer.mockResolvedValue(current);

    const response = await ask("person");

    expect(response.status).toBe(status);
    expect(await response.text()).toBe("");
    expect(response.headers.get(SCREEN_VIEWER_AS_HEADER)).toBe("person");
  });

  it("401 にだけ、認証方式を載せる", async () => {
    expect((await ask("person")).headers.has("WWW-Authenticate")).toBe(false);

    readCurrentViewer.mockResolvedValue(SIGNED_OUT);

    expect((await ask("person")).headers.get("WWW-Authenticate")).toBe('Cookie realm="session"');
  });

  it.each([
    ["届いていない", ""],
    ["読めない", "broken"],
    ["ログインしていない人の", "guest"],
  ])("%s照合値なら、誰もログインしていなくても 412 を返す", async (_, viewer) => {
    readCurrentViewer.mockResolvedValue(SIGNED_OUT);

    expect((await ask("person", viewer)).status).toBe(412);
  });

  // ----- 答えを使える間 -----
  it.each<[string, string, CurrentViewer]>([
    ["本人", "person", MEMBER],
    ["管理者", "admin", ADMIN],
    ["登録の途中の人", "registration", REGISTERING],
  ])(
    "%s への 204 には、ログインの残り時間から 1 秒を引いて載せる",
    async (_, viewedAs, current) => {
      readCurrentViewer.mockResolvedValue(current);

      const response = await ask(viewedAs, PERSON, ATTEMPT);

      expect(response.headers.get(SCREEN_VIEWER_VALID_FOR_HEADER)).toBe("59000");
    },
  );

  it.each([
    [1001, "1"],
    [1000, "0"],
    [999, "0"],
  ])("残りが %i ミリ秒なら、使える間を %s ミリ秒にする", async (remaining, validFor) => {
    readCurrentViewer.mockResolvedValue({ ...MEMBER, expiresAt: after(remaining) });

    const response = await ask("person");

    expect(response.headers.get(SCREEN_VIEWER_VALID_FOR_HEADER)).toBe(validFor);
  });

  it.each<[string, CurrentViewer]>([
    ["別の人", { ...MEMBER, reference: OTHER_PERSON.reference }],
    ["登録の途中", REGISTERING],
    ["ログアウトした後", SIGNED_OUT],
  ])("204 でなければ、残り時間を載せない: %s", async (_, current) => {
    readCurrentViewer.mockResolvedValue(current);

    expect((await ask("person")).headers.has(SCREEN_VIEWER_VALID_FOR_HEADER)).toBe(false);
  });

  // ----- 管理者として開いた画面 -----
  it.each<[string, CurrentViewer, number]>([
    ["同じ人がいまも管理者なら 204", ADMIN, 204],
    ["同じ人が管理者でなくなったら 403", MEMBER, 403],
    ["同じ人が登録の途中なら 409", REGISTERING, 409],
    ["別の管理者なら 412", { ...ADMIN, reference: OTHER_PERSON.reference }, 412],
    ["誰もログインしていなければ 401", SIGNED_OUT, 401],
  ])("%s を返す", async (_, current, status) => {
    readCurrentViewer.mockResolvedValue(current);

    const response = await ask("admin");

    expect(response.status).toBe(status);
    expect(response.headers.get(SCREEN_VIEWER_AS_HEADER)).toBe("admin");
  });

  // ----- 登録の画面 -----
  it.each<[string, CurrentViewer, number]>([
    ["同じ試行なら 204", REGISTERING, 204],
    ["同じ人の別の試行なら 403", { ...REGISTERING, attempt: "attempt-2" }, 403],
    ["登録を終えていれば 403", MEMBER, 403],
    ["同じ試行がサーバーの中だけで確定していれば 409", { ...REGISTERING, isSettled: true }, 409], // sample:line
    // sample:begin
    [
      "別の試行なら、サーバーの中だけで確定していても 403",
      { ...REGISTERING, attempt: "attempt-2", isSettled: true },
      403,
    ],
    // sample:end
    ["別の人なら 412", { ...REGISTERING, reference: OTHER_PERSON.reference }, 412],
    ["誰もログインしていなければ 401", SIGNED_OUT, 401],
  ])("登録: %s を返す", async (_, current, status) => {
    readCurrentViewer.mockResolvedValue(current);

    const response = await ask("registration", PERSON, ATTEMPT);

    expect(response.status).toBe(status);
    expect(response.headers.get(SCREEN_VIEWER_AS_HEADER)).toBe("registration");
  });

  it("登録: 試行が届いていなければ、終わったとは言わず 409 を返す", async () => {
    expect((await ask("registration")).status).toBe(409);
  });

  // sample:begin
  // ----- ログインしていない人として開いた画面 -----
  it.each<[string, string, string | null, CurrentViewer, number]>([
    ["同じカートなら 204", `guest.${PERSON}`, PERSON, SIGNED_OUT, 204],
    ["カートを持たないままなら 204", "guest", null, SIGNED_OUT, 204],
    ["カートを持たずに開いた画面なら 204", "guest", PERSON, SIGNED_OUT, 204],
    ["カートを持たずに開いた画面でも、誰かがログインしたら 412", "guest", PERSON, MEMBER, 412],
    ["別のカートなら 412", `guest.${PERSON}`, OTHER_PERSON.reference, SIGNED_OUT, 412],
    ["カートが無くなったら 412", `guest.${PERSON}`, null, SIGNED_OUT, 412],
    ["誰かがログインしたら 412", `guest.${PERSON}`, PERSON, MEMBER, 412],
    [
      "登録の途中の人でも、同じカートなら 204",
      `guest.${OTHER_PERSON.reference}`,
      OTHER_PERSON.reference,
      REGISTERING,
      204,
    ],
    [
      "登録の途中の人で、別のカートなら 412",
      `guest.${OTHER_PERSON.reference}`,
      PERSON,
      REGISTERING,
      412,
    ],
    ["登録の途中の人でも、カートを持たずに開いた画面なら 204", "guest", null, REGISTERING, 204],
    [
      "登録がサーバーの中で確定していれば 412",
      `guest.${PERSON}`,
      PERSON,
      { ...REGISTERING, isSettled: true },
      412,
    ],
    ["人の照合値なら 412", PERSON, PERSON, SIGNED_OUT, 412],
  ])("ゲスト: %s を返す", async (_, viewer, cart, current, status) => {
    guestReference.mockResolvedValue(cart);
    readCurrentViewer.mockResolvedValue(current);

    const response = await ask("guest", viewer);

    expect(response.status).toBe(status);
    expect(response.headers.get(SCREEN_VIEWER_AS_HEADER)).toBe("guest");
    expect(response.headers.has(SCREEN_VIEWER_VALID_FOR_HEADER)).toBe(false);
  });
  // sample:end

  // ----- 立場を載せない要求 -----
  it.each<[string, string | undefined, CurrentViewer, number]>([
    ["同じ人", undefined, MEMBER, 204],
    ["知らない立場でも、同じ人", "owner", MEMBER, 204],
    ["別の人", undefined, { ...MEMBER, reference: OTHER_PERSON.reference }, 412],
    ["登録の途中", undefined, REGISTERING, 412],
    ["誰もログインしていない", undefined, SIGNED_OUT, 412],
  ])("204 か 412 だけで答え、応じた立場を載せない: %s", async (_, viewedAs, current, status) => {
    readCurrentViewer.mockResolvedValue(current);

    const response = await ask(viewedAs);

    expect(response.status).toBe(status);
    expect(response.headers.has(SCREEN_VIEWER_AS_HEADER)).toBe(false);
  });
});
