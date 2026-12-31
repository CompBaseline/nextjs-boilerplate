import type { APIResponse } from "@playwright/test";

import { ENGINES } from "../lib/browsers";
import {
  DEV_SESSION_PATH,
  TEST_SESSION_ISSUED_STATUS,
  TEST_SESSION_PATH,
} from "../lib/dev-session";
import { changeNotice, comeBack, expect, FILLED_REGION, test, VIEWER_CHANGED } from "../lib/test";

/**
 * 認証の前捌き。
 *
 * @remarks
 * 見るのは**保護されている経路の扱い**であって、その先に画面が在るかではありません。判定は
 * `src/proxy.ts` が接頭辞の宣言だけで行うため、画面を持たない接頭辞でも同じ経路を通ります。
 * 経路を選んだ理由は {@link PROTECTED_PATH} と {@link STATIC_PATH}。
 */

/** 保護されている接頭辞のうち、題材の画面が消えても宣言そのものは残る 1 つ。 */
const PROTECTED_PATH = "/account";

/**
 * 静的に配れる画面。
 *
 * @remarks
 * 動的な画面は framework が自分で `no-store` を付けるため、前捌きの付けたヘッダが配信まで
 * 残ったことの証拠になりません。**題材に依らない**画面であることも要ります（[README](../README.md)）。
 * 停止画面は止めていなくても URL で開け、取得を持たないので静的に配れる
 * （`src/app/maintenance/page.tsx`）。
 */
const STATIC_PATH = "/maintenance";

/** ログインとログアウトのたびに替わる乱数の cookie。 */
const TURN_COOKIES = ["auth_turn", "auth_last_turn"];

/**
 * 応答が載せた認証の cookie の名前を、載せた順に返す。
 *
 * @param response - ログインかログアウトの応答
 * @returns `auth_` で始まる cookie の名前
 */
function sentCookies(response: APIResponse): string[] {
  return response
    .headersArray()
    .filter(({ name }) => name.toLowerCase() === "set-cookie")
    .map(({ value }) => value.slice(0, value.indexOf("=")))
    .filter((name) => name.startsWith("auth_"));
}

test("未認証で保護された経路を開くと、復帰先を持ってログインへ送られる", async ({ page }) => {
  await page.goto(PROTECTED_PATH);

  await expect(page).toHaveURL(`/login?returnUrl=${encodeURIComponent(PROTECTED_PATH)}`);
  await expect(page.getByRole("button", { name: "ログインへ進む" })).toBeVisible();
});

test("session を持っていれば保護された経路で前捌きされない", async ({ page, signIn }) => {
  await signIn();

  await page.goto(PROTECTED_PATH);

  await expect(page).toHaveURL(PROTECTED_PATH);
});

test("session を持つ要求の応答は、静的な画面でも共有キャッシュへ載せない", async ({
  page,
  signIn,
}) => {
  await signIn();

  const response = await page.request.get(STATIC_PATH);

  expect(response.headers()["cache-control"]).toBe("private, no-store");
});

test("ログアウトすると保護された経路へ戻れなくなる", async ({ page, signIn }) => {
  await signIn();
  await page.goto(PROTECTED_PATH);

  // 転送を追わない。ログアウトは cookie を落として元の面へ戻す口であり、確かめたいのは戻り先では
  // なく「戻れなくなったこと」である。
  await page.request.post("/api/auth/logout", { maxRedirects: 0 });
  await page.goto(PROTECTED_PATH);

  await expect(page).toHaveURL(/\/login\?returnUrl=/);
});

// sample:begin
test("マイページからログアウトすると、開き直したときにログインへ送られる", async ({
  page,
  signIn,
}) => {
  await signIn("user");
  await page.goto("/mypage");

  await page.getByRole("button", { name: "ログアウトする" }).click();
  await expect(page).toHaveURL("/");

  await page.goto("/mypage");
  await expect(page).toHaveURL(`/login?returnUrl=${encodeURIComponent("/mypage")}`);
});
// sample:end

test("開いた画面のログインの内容は、別の人に替わると無くなり、案内を出す", async ({
  page,
  signIn,
}) => {
  await signIn();
  await page.goto(DEV_SESSION_PATH);
  await expect(page.locator(FILLED_REGION)).toHaveCount(1);

  const replaced = await page.request.post(TEST_SESSION_PATH, {
    data: { subject: "another-viewer" },
  });
  expect(replaced.status()).toBe(TEST_SESSION_ISSUED_STATUS);
  await comeBack(page);

  await expect(changeNotice(page, VIEWER_CHANGED)).toHaveCount(1);
  await expect(page.locator(FILLED_REGION)).toHaveCount(0);
});

test("再ログインとログアウトの応答は、session cookie を乱数の cookie より先に返す", async ({
  context,
  page,
  signIn,
}, testInfo) => {
  test.skip(testInfo.project.name !== ENGINES[0], "応答の並びは描画エンジンに依らない");
  await signIn();
  await page.request.post("/api/auth/logout", { maxRedirects: 0 });
  const kept = (await context.cookies()).map(({ name }) => name);
  expect(kept).toEqual(expect.arrayContaining(TURN_COOKIES));
  expect(kept).not.toContain("auth_session");

  const signedIn = await page.request.post(TEST_SESSION_PATH, { data: {} });
  const signedInNames = (await context.cookies()).map(({ name }) => name);
  const signedOut = await page.request.post("/api/auth/logout", { maxRedirects: 0 });
  const signedOutNames = (await context.cookies()).map(({ name }) => name);

  expect(signedIn.status()).toBe(TEST_SESSION_ISSUED_STATUS);
  expect(signedInNames).toContain("auth_session");
  expect(signedOut.status()).toBe(303);
  expect(signedOutNames).not.toContain("auth_session");
  expect(sentCookies(signedIn)).toEqual(["auth_session", ...TURN_COOKIES]);
  expect(sentCookies(signedOut)).toEqual(["auth_session", "auth_registration", ...TURN_COOKIES]);
});
