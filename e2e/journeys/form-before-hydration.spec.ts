import type { Page, Response } from "@playwright/test";

import { expect, test } from "../lib/test";

const CART_PATH = "/cart";
const SHIPMENTS_PATH = "/admin/shipments?from=form";
// 同じ場所の CSS まで止めると、待機表示が中身へ替わらず、押すボタンが出ない。
const CLIENT_SCRIPTS = "**/_next/static/chunks/**/*.js*";
const FAILURE_TITLE = "数量を変更できませんでした";
const ENABLED_INCREASE = { name: /を 1 つ増やす$/, disabled: false };

/**
 * 画面がつながる前の状態で開き、つながる前に行う操作を走らせる。
 *
 * @param page - 対象のページ
 * @param path - 開く画面
 * @param run - つながる前に行う操作と確認。開いた画面の応答を受け取る
 */
async function openBeforeHydration(
  page: Page,
  path: string,
  run: (opened: Response | null) => Promise<void>,
): Promise<void> {
  let release = () => {};
  let heldCount = 0;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route(CLIENT_SCRIPTS, async (route) => {
    heldCount += 1;
    await released;
    await route.fallback();
  });

  try {
    const opened = await page.goto(path, { waitUntil: "commit" });

    await expect.poll(() => heldCount).toBeGreaterThan(0);
    await run(opened);
  } finally {
    release();
  }
}

/**
 * 数量を 1 つ増やす form を送り、画面全体が返ったことを確かめる。
 *
 * @param page - 対象のページ
 * @param changed - 書き換えて送る値。省いた値は、画面が持つ値のまま送る
 */
async function submitIncrease(
  page: Page,
  changed: { readonly productId?: string; readonly quantity?: string } = {},
): Promise<void> {
  const increase = page.getByRole("button", ENABLED_INCREASE);
  const form = page.locator("form").filter({ has: increase }).first();

  if (changed.productId !== undefined) {
    await form
      .locator('input[name="productId"]')
      .evaluate((input, value) => input.setAttribute("value", value), changed.productId);
  }

  if (changed.quantity !== undefined) {
    await form
      .locator(increase)
      .evaluate((button, value) => button.setAttribute("value", value), changed.quantity);
  }

  const [response] = await Promise.all([
    page.waitForResponse((candidate) => {
      const request = candidate.request();

      return request.method() === "POST" && request.isNavigationRequest();
    }),
    form.locator(increase).click(),
  ]);

  expect(response.status()).toBe(200);
  expect(await response.text()).toMatch(/^<!DOCTYPE html>/);
  await expect(page.getByRole("heading", { level: 1, name: "カート" })).toBeVisible();
  await expect(increase.first()).toBeVisible();
}

/**
 * client の JavaScript が要る操作に、画面が応えることを確かめる。
 *
 * @param page - 対象のページ
 */
async function expectsHydrated(page: Page): Promise<void> {
  const dialog = page.getByRole("alertdialog");

  await expect(async () => {
    if (!(await dialog.isVisible())) {
      await page.getByRole("button", { name: "カートを空にする" }).click();
    }

    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

test("画面がつながる前に送信しても、画面全体が返る", async ({ page }) => {
  await openBeforeHydration(page, CART_PATH, async (opened) => {
    expect(opened?.headers()["x-nextjs-postponed"]).toBe("1");
    await submitIncrease(page);
    await expect(page.getByText(FAILURE_TITLE)).toHaveCount(0);
  });

  await expectsHydrated(page);
});

test("画面がつながる前の送信が失敗したら、送った明細に理由が出る", async ({ page }) => {
  const reason = "操作を受け付けられませんでした。画面を読み込み直してください。";
  const lines = page.getByRole("listitem");
  const productLink = lines
    .filter({ has: page.getByRole("button", ENABLED_INCREASE) })
    .first()
    .getByRole("link");
  let submittedLine = lines;

  await openBeforeHydration(page, CART_PATH, async (opened) => {
    expect(opened?.headers()["x-nextjs-postponed"]).toBe("1");
    const href = await productLink.getAttribute("href");

    submittedLine = lines.filter({ has: page.locator(`a[href="${href}"]`) });
    await submitIncrease(page, { quantity: "absent" });
    await expect(submittedLine.getByText(FAILURE_TITLE)).toBeVisible();
    await expect(submittedLine.getByText(reason)).toBeVisible();
    await expect(page.getByText(FAILURE_TITLE)).toHaveCount(1);
  });

  await expectsHydrated(page);
  await page.getByRole("button", { name: "キャンセル" }).click();
  await expect(submittedLine.getByText(FAILURE_TITLE)).toBeVisible();
  await expect(submittedLine.getByText(reason)).toBeVisible();
  await expect(page.getByText(FAILURE_TITLE)).toHaveCount(1);
});

test("画面がつながる前に送った明細がもう無ければ、明細の外に理由が出る", async ({ page }) => {
  const reason = page.getByRole("alert").filter({ hasText: "対象が見つかりません。" });
  const inLines = page.getByRole("listitem").getByText(FAILURE_TITLE);

  await openBeforeHydration(page, CART_PATH, async (opened) => {
    expect(opened?.headers()["x-nextjs-postponed"]).toBe("1");
    await submitIncrease(page, { productId: "absent" });
    await expect(reason).toContainText(FAILURE_TITLE);
    await expect(inLines).toHaveCount(0);
  });

  await expectsHydrated(page);
  await page.getByRole("button", { name: "キャンセル" }).click();
  await expect(reason).toContainText(FAILURE_TITLE);
  await expect(inLines).toHaveCount(0);
});

test("ログインが切れた後、画面がつながる前に送信しても、ログイン画面が開く", async ({
  context,
  page,
  signIn,
}) => {
  await signIn("admin");

  await openBeforeHydration(page, SHIPMENTS_PATH, async () => {
    const ship = page.getByRole("button", { name: "発送する", exact: true }).first();

    await expect(ship).toBeVisible();
    await context.clearCookies({ name: "auth_session" });

    const [sentBack] = await Promise.all([
      page.waitForResponse((candidate) => {
        const request = candidate.request();

        return request.method() === "POST" && request.isNavigationRequest();
      }),
      ship.click(),
    ]);

    expect(sentBack.status()).toBe(303);
    await expect(page).toHaveURL(`/login?returnUrl=${encodeURIComponent(SHIPMENTS_PATH)}`);
    await expect(page.getByRole("heading", { level: 1, name: "ログイン" })).toBeVisible();
  });

  await page.waitForLoadState("load");
});
