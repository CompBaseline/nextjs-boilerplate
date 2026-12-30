import type { Page } from "@playwright/test";

import {
  BULK_ISSUE_SCREEN,
  CAMPAIGN_NEW_PATH,
  defineCampaign,
  expect,
  type HeldSubmission,
  holdNextAction,
  holdSubmission,
  ISSUE_SCREEN,
  test,
  visibleButton,
  visibleText,
} from "./test";

/** 確認の中に出る失敗の見出し。 */
const FAILURE_TITLE = "結果を確認できませんでした";

/** 待たされていない移動なら、終わっているはずの時間（ミリ秒）。 */
const SETTLE_TIME = 1000;

/** 待つ間に画面が替わるようになったときに出す、直す所の案内。 */
const LIMIT_GONE =
  "応答を待つ間も画面が替わるようになりました。この試験を消し、late-failure.spec.ts と overlay.spec.ts で応答を返してから行き先を見ている所を、止めたまま見る形へ戻してください。";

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

/**
 * 止めていた送信の応答を返し、離れた先の画面が、確認を残さずに出るのを待つ。
 *
 * @param page - ページ
 * @param held - 止めた要求
 */
async function settleAway(page: Page, held: HeldSubmission): Promise<void> {
  await held.send.release();
  await expect(page.getByRole("heading", { level: 1, name: "キャンペーン一覧" })).toBeVisible();
  await expect(confirmation(page)).toHaveCount(0);
}

test.describe("送信中に画面を離れた後に届いた失敗", () => {
  test.beforeEach(async ({ backend, signInAs }) => {
    await signInAs(BULK_ISSUE_SCREEN.role);
    await backend.plan({ refuse: 503 });
  });

  test("応答を待つ間は URL だけが先に替わり、画面と確認が残る（落ちたら、React か Next.js の制限が無くなった印）", async ({
    page,
  }) => {
    await leaveWhileSending(page);
    // 行き先は手元に残っているので、待たされなければ、この間に出る。
    await page.waitForTimeout(SETTLE_TIME);

    await expect(page).toHaveURL("/admin/campaigns");
    await expect(page.locator("h1").filter({ visible: true }), LIMIT_GONE).toHaveText(
      "クーポン一括発行",
    );
    await expect(confirmation(page), LIMIT_GONE).toBeVisible();
  });

  test("応答が届くと、離れた先の画面が出て、確認は残らない", async ({ page }) => {
    await settleAway(page, await leaveWhileSending(page));
  });

  test("戻ると、確認が開いていて、失敗の文が見える", async ({ page }) => {
    await settleAway(page, await leaveWhileSending(page));
    await travel(page, 1, BULK_ISSUE_SCREEN.path);

    await expect(failure(page)).toBeVisible();
  });

  test("戻ると、focus が失敗の知らせにある", async ({ page }) => {
    await settleAway(page, await leaveWhileSending(page));
    await travel(page, 1, BULK_ISSUE_SCREEN.path);

    await expect(failure(page).locator("xpath=..")).toBeFocused();
  });

  test("戻って開いた確認から、同じ内容とキーで送り直せる", async ({ page, backend }) => {
    await settleAway(page, await leaveWhileSending(page));
    await travel(page, 1, BULK_ISSUE_SCREEN.path);
    await expect(failure(page)).toBeVisible();

    const before = await backend.report();
    await backend.plan({});
    await confirmation(page).getByRole("button", { name: "全員へ発行する", exact: true }).click();
    await expect(visibleText(page, BULK_ISSUE_SCREEN.succeeded)).toBeVisible();

    const { completed, sent } = await backend.report();
    expect(completed).toHaveLength(1);
    expect(sent).toHaveLength(before.sent.length + 1);
    expect(new Set(sent.map((submission) => JSON.stringify(submission))).size).toBe(1);
  });

  test("応答が届く前に戻ってくると、確認に失敗が出て、戻る 1 回で確認だけが閉じる", async ({
    page,
  }) => {
    const held = await leaveWhileSending(page);
    await travel(page, 1, BULK_ISSUE_SCREEN.path);
    await held.send.release();
    await expect(failure(page)).toBeVisible();

    await page.evaluate(() => window.history.back());
    await expect(confirmation(page)).toHaveCount(0);
    await expect(page).toHaveURL(BULK_ISSUE_SCREEN.path);
    await expect(visibleButton(page, "内容を確認する")).toBeVisible();
  });

  test("3 つ目の画面まで離れてから戻ると、確認は開かず、記録の案内が出る", async ({ page }) => {
    await settleAway(page, await leaveWhileSending(page));
    await travel(page, -1, "/admin/users");
    await expect(page.getByRole("heading", { level: 1, name: "利用者一覧" })).toBeVisible();
    await travel(page, -1, "/admin/products");
    await expect(page.getByRole("heading", { level: 1, name: "商品一覧管理" })).toBeVisible();
    await travel(page, 3, BULK_ISSUE_SCREEN.path);

    await expect(visibleText(page, /^前の一括発行の結果を確認できていません。$/)).toBeVisible();
    await expect(confirmation(page)).toHaveCount(0);
  });
});

test("個別の発行: 送信中に離れた後に届いた失敗も、戻ると確認の中に見える", async ({
  page,
  backend,
  signInAs,
}) => {
  await signInAs(ISSUE_SCREEN.role);
  await backend.plan({ refuse: 503 });
  await page.goto("/admin/campaigns");
  await page.waitForFunction(() => window.history.state?.["__NA"] === true);
  await page.evaluate((path) => Reflect.get(window, "next").router.push(path), ISSUE_SCREEN.path);
  await expect(page).toHaveURL(ISSUE_SCREEN.path);

  const held = await holdSubmission(page, ISSUE_SCREEN);
  await ISSUE_SCREEN.submit(page);
  await held.reserve.arrived;
  await held.reserve.release();
  await held.send.arrived;
  await travel(page, -2, "/admin/campaigns");
  await settleAway(page, held);
  await travel(page, 1, ISSUE_SCREEN.path);

  await expect(failure(page)).toBeVisible();
});

/**
 * キャンペーンを定義し、応答を止めたまま一覧へ戻ってから、応答を返す。
 *
 * @param page - ページ
 */
async function defineAndLeave(page: Page): Promise<void> {
  await page.goto("/admin/campaigns");
  await page.getByRole("link", { name: "キャンペーンを作成" }).click();
  await expect(page).toHaveURL(CAMPAIGN_NEW_PATH);

  const send = await holdNextAction(page);
  await defineCampaign(page, "autumn-2030");
  await send.arrived;
  await travel(page, -2, "/admin/campaigns");
  await send.release();
  await expect(page.getByRole("heading", { level: 1, name: "キャンペーン一覧" })).toBeVisible();
  await expect(confirmation(page)).toHaveCount(0);
}

test("キャンペーンの定義: 送信中に離れた後に届いた失敗も、戻ると確認の中に見え、同じキーで送り直せる", async ({
  page,
  backend,
  signInAs,
}) => {
  await signInAs("admin");
  await backend.plan({ refuse: 503 });
  await defineAndLeave(page);
  const before = await backend.report();
  expect(before.sent.length).toBeGreaterThan(0);
  await travel(page, 1, CAMPAIGN_NEW_PATH);

  await expect(failure(page)).toBeVisible();
  await expect(failure(page).locator("xpath=..")).toBeFocused();
  expect((await backend.report()).sent).toHaveLength(before.sent.length);

  await backend.plan({});
  await confirmation(page).getByRole("button", { name: "定義する", exact: true }).click();
  await expect(page).toHaveURL("/admin/campaigns");

  const { completed, sent } = await backend.report();
  expect(completed).toHaveLength(1);
  expect(sent).toHaveLength(before.sent.length + 1);
  expect(new Set(sent.map((submission) => JSON.stringify(submission))).size).toBe(1);
});

test("キャンペーンの定義: 送信中に離れた後に断られても、戻ると確認の中に理由が見える", async ({
  page,
  backend,
  signInAs,
}) => {
  await signInAs("admin");
  await backend.plan({ refuse: 400 });
  await defineAndLeave(page);
  await travel(page, 1, CAMPAIGN_NEW_PATH);

  await expect(confirmation(page).getByRole("alert")).toContainText("定義できませんでした");
});

test("キャンペーンの定義: 送信中に離れた後に成立したら、行き先に留まり、戻ると一覧へ移る", async ({
  page,
  backend,
  signInAs,
}) => {
  await signInAs("admin");
  await defineAndLeave(page);
  expect((await backend.report()).completed).toHaveLength(1);
  await expect(page).toHaveURL("/admin/campaigns");

  const returned = page.waitForEvent("framenavigated", {
    predicate: (frame) => new URL(frame.url()).pathname === CAMPAIGN_NEW_PATH,
  });
  await page.evaluate(() => window.history.forward());
  await returned;

  await expect(page).toHaveURL("/admin/campaigns");
  await expect(page.getByRole("heading", { level: 1, name: "キャンペーン一覧" })).toBeVisible();
  await expect(confirmation(page)).toHaveCount(0);
  expect((await backend.report()).completed).toHaveLength(1);
});
