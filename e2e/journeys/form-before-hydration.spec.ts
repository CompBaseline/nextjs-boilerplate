import { expect, test } from "../lib/test";

const CART_PATH = "/cart";
// 同じ場所の CSS まで止めると、待機表示が中身へ替わらず、押すボタンが出ない。
const CLIENT_SCRIPTS = "**/_next/static/chunks/**/*.js*";

test("画面がつながる前に送信しても、画面全体が返る", async ({ page }) => {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route(CLIENT_SCRIPTS, async (route) => {
    await released;
    await route.fallback();
  });

  await page.goto(CART_PATH, { waitUntil: "commit" });

  const increase = page
    .getByRole("button", { name: /を 1 つ増やす$/ })
    .and(page.locator(":enabled"));
  const [response] = await Promise.all([
    page.waitForResponse((candidate) => {
      const request = candidate.request();

      return request.method() === "POST" && request.isNavigationRequest();
    }),
    increase.first().click(),
  ]);

  expect(response.status()).toBe(200);
  expect(await response.text()).toMatch(/^<!DOCTYPE html>/);

  release();

  await expect(page.getByRole("heading", { level: 1, name: "カート" })).toBeVisible();
  await expect(increase.first()).toBeVisible();
});
