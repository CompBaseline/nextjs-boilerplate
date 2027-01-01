import { expect, test } from "@playwright/test";

import { CONSENT_BANNER_COPY } from "@/components/shell/consent-banner/consent-banner.definition";
import { MEASUREMENT_ID_COOKIE_NAME } from "@/model/consent";

/**
 * 同意を尋ねる面と、その裏で配られる計測 id。
 * `e2e/lib/test.ts` の test を使わない理由は [README](../README.md#consent-starts-already-chosen)。
 */

/**
 * 尋ねる面を出す画面。
 *
 * @remarks
 * 尋ねる面は root layout が置くので、どの画面でも出ます。ログインを選ぶのは、**題材に依らず、
 * バックエンドから何も取らない**画面だからです（[README](../README.md#specs-that-check-a-mechanism-point-at-a-screen-with-no-fetch-independent-of-the-sample)）。
 */
const ENTRY_PATH = "/login";

/** その名前の cookie が配られているか。 */
async function hasCookie(
  context: { cookies: () => Promise<{ name: string }[]> },
  name: string,
): Promise<boolean> {
  return (await context.cookies()).some((cookie) => cookie.name === name);
}

test("選び終えるまで尋ね続ける", async ({ page }) => {
  await page.goto(ENTRY_PATH);

  const asking = page.getByRole("dialog", { name: CONSENT_BANNER_COPY.title });

  await expect(asking).toBeVisible();

  await page.keyboard.press("Escape");

  await expect(asking, "Escape で閉じられると、選ばれないまま尋ねるのをやめてしまう").toBeVisible();
});

// sample:begin
test("導線の先の文書を読め、ほかの画面へ移ると再び尋ねる", async ({ page }) => {
  await page.goto(ENTRY_PATH);

  const asking = page.getByRole("dialog", { name: CONSENT_BANNER_COPY.title });

  await asking.getByRole("link", { name: CONSENT_BANNER_COPY.policy }).click();
  await expect(page).toHaveURL("/privacy");
  await expect(
    page.getByRole("heading", { level: 1, name: "プライバシーポリシー" }),
    "面が残ると、背面が aria-hidden になり見出しを役割で引けない",
  ).toBeVisible();
  await expect(asking).toBeHidden();

  await page.goBack();
  await expect(page).toHaveURL(ENTRY_PATH);
  await expect(asking).toBeVisible();
});

test("件数を伝える一覧が並んだ後に尋ねても、背面をまるごと隠す", async ({ page }) => {
  await page.goto("/products");

  const asking = page.getByRole("dialog", { name: CONSENT_BANNER_COPY.title });
  const count = page.getByText(/件を表示中/);

  await expect(count).toBeVisible();
  await asking.getByRole("link", { name: CONSENT_BANNER_COPY.policy }).click();
  await expect(page).toHaveURL("/privacy");
  await expect(asking).toBeHidden();
  await expect(
    count,
    "一覧が残っていないと、尋ねた後に並び、背面が隠れたように見える",
  ).toBeAttached();

  await page.goBack();
  await expect(count).toBeVisible();
  await expect(asking).toBeVisible();
  await expect(
    page.locator('[data-slot="app-root"]'),
    "本文に aria-live があると、背面を隠す印がこの要素に付かず、その中の要素へ分かれて付く",
  ).toHaveAttribute("aria-hidden", "true");
});
// sample:end

test("同意する前は計測 id を配らない", async ({ page }) => {
  await page.goto(ENTRY_PATH);

  await expect(page.getByRole("dialog", { name: CONSENT_BANNER_COPY.title })).toBeVisible();

  expect(await hasCookie(page.context(), MEASUREMENT_ID_COOKIE_NAME)).toBe(false);
});

test("同意すると尋ねるのをやめ、計測 id を配る", async ({ page }) => {
  await page.goto(ENTRY_PATH);
  await page.getByRole("button", { name: CONSENT_BANNER_COPY.accept }).click();

  await expect(page.getByRole("dialog", { name: CONSENT_BANNER_COPY.title })).toBeHidden();

  await page.reload();

  expect(await hasCookie(page.context(), MEASUREMENT_ID_COOKIE_NAME)).toBe(true);
});

test("必要なものだけを選ぶと、尋ねるのをやめたうえで計測 id を配らない", async ({ page }) => {
  await page.goto(ENTRY_PATH);
  await page.getByRole("button", { name: CONSENT_BANNER_COPY.reject }).click();

  await expect(page.getByRole("dialog", { name: CONSENT_BANNER_COPY.title })).toBeHidden();

  await page.reload();

  expect(await hasCookie(page.context(), MEASUREMENT_ID_COOKIE_NAME)).toBe(false);
});
