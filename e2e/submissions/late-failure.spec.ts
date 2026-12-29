import type { Page } from "@playwright/test";

import {
  BULK_ISSUE_SCREEN,
  expect,
  type HeldSubmission,
  holdSubmission,
  test,
  visibleButton,
  visibleText,
} from "./test";

/** 確認の中に出る失敗の見出し。 */
const FAILURE_TITLE = "結果を確認できませんでした";

/** 管理のメニューが overlay になる幅。 */
const NARROW = { width: 900, height: 800 };

/** 一括発行の前に、同じ文書の中で通る画面。古い順。 */
const EARLIER_SCREENS = [
  { label: "利用者一覧", path: "/admin/users" },
  { label: "キャンペーン一覧", path: "/admin/campaigns" },
] as const;

/** 開いている確認。 */
const confirmation = (page: Page) => page.getByRole("alertdialog").filter({ visible: true });

/** 確認の中の、失敗の知らせ。 */
const failure = (page: Page) =>
  confirmation(page).getByRole("alert").filter({ hasText: FAILURE_TITLE });

/**
 * 脇の導線を押して、同じ文書の中で画面を移る。
 *
 * @param page - ページ
 * @param label - 導線の名前
 * @param path - 行き先
 */
async function follow(page: Page, label: string, path: string): Promise<void> {
  await page
    .getByRole("navigation", { name: "管理メニュー" })
    .getByRole("link", { name: label, exact: true })
    .filter({ visible: true })
    .click();
  await expect(page).toHaveURL(path);
}

/**
 * 履歴を、指定した数だけまとめて動く。
 *
 * @param page - ページ
 * @param distance - 動く数。負なら戻る
 * @param path - 着く画面
 */
async function travel(page: Page, distance: number, path: string): Promise<void> {
  await page.evaluate((steps) => window.history.go(steps), distance);
  await expect(page).toHaveURL(path);
}

/**
 * 画面を渡ってから一括発行を送り、応答を止めたまま、1 つ前の画面へ戻る。
 *
 * @param page - ページ
 * @returns 止めた要求
 */
async function leaveWhileSending(page: Page): Promise<HeldSubmission> {
  await page.goto("/admin/products");
  for (const { label, path } of EARLIER_SCREENS) await follow(page, label, path);
  await follow(page, "クーポン一括発行", BULK_ISSUE_SCREEN.path);

  const held = await holdSubmission(page, BULK_ISSUE_SCREEN);
  await BULK_ISSUE_SCREEN.submit(page);
  await held.reserve.arrived;
  await held.reserve.release();
  await held.send.arrived;
  await travel(page, -2, "/admin/campaigns");

  return held;
}

test.describe("送信中に画面を離れた後に届いた失敗", () => {
  test.beforeEach(async ({ backend, signInAs }) => {
    await signInAs(BULK_ISSUE_SCREEN.role);
    await backend.plan({ refuse: 503 });
  });

  test("離れた先の画面に、確認は残らない", async ({ page }) => {
    const held = await leaveWhileSending(page);

    await expect(page.getByRole("heading", { level: 1, name: "キャンペーン一覧" })).toBeVisible();
    await expect(confirmation(page)).toHaveCount(0);

    await held.send.release();
    await expect(confirmation(page)).toHaveCount(0);
  });

  test("戻ると、確認が開いていて、失敗の文が見える", async ({ page }) => {
    const held = await leaveWhileSending(page);
    await held.send.release();
    await travel(page, 1, BULK_ISSUE_SCREEN.path);

    await expect(failure(page)).toBeVisible();
  });

  test("戻ると、focus が失敗の知らせにある", async ({ page }) => {
    const held = await leaveWhileSending(page);
    await held.send.release();
    await travel(page, 1, BULK_ISSUE_SCREEN.path);

    await expect(failure(page).locator("xpath=..")).toBeFocused();
  });

  test("戻って開いた確認から、同じ内容とキーで送り直せる", async ({ page, backend }) => {
    const held = await leaveWhileSending(page);
    await held.send.release();
    await travel(page, 1, BULK_ISSUE_SCREEN.path);
    await expect(failure(page)).toBeVisible();

    await backend.plan({});
    await confirmation(page).getByRole("button", { name: "全員へ発行する", exact: true }).click();
    await expect(visibleText(page, BULK_ISSUE_SCREEN.succeeded)).toBeVisible();

    const { completed, sent } = await backend.report();
    expect(completed).toHaveLength(1);
    expect(new Set(sent.map((submission) => JSON.stringify(submission))).size).toBe(1);
  });

  test("戻ってメニューを開いている間に届くと、戻る 1 回で確認だけが閉じる", async ({ page }) => {
    const held = await leaveWhileSending(page);
    await travel(page, 1, BULK_ISSUE_SCREEN.path);
    await page.setViewportSize(NARROW);
    await visibleButton(page, "メニューを開く").click();
    const menu = page.getByRole("dialog", { name: "メニュー" });
    await expect(menu).toBeVisible();

    await held.send.release();
    await expect(failure(page)).toBeVisible();

    await page.evaluate(() => window.history.back());
    await expect(confirmation(page)).toHaveCount(0);
    await expect(menu).toBeVisible();
    await expect(page).toHaveURL(BULK_ISSUE_SCREEN.path);
  });

  test("3 つ目の画面まで離れてから戻ると、確認は開かない", async ({ page }) => {
    const held = await leaveWhileSending(page);
    await travel(page, -1, "/admin/users");
    await travel(page, -1, "/admin/products");
    await held.send.release();
    await travel(page, 3, BULK_ISSUE_SCREEN.path);

    await expect(visibleButton(page, "内容を確認する")).toBeVisible();
    await expect(confirmation(page)).toHaveCount(0);
  });
});
