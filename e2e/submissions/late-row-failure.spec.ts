import type { Page } from "@playwright/test";

import { breakpointWidth, loadBreakpoints, VIEWPORT_HEIGHT } from "../lib/viewports";
import { OPERATION } from "./backend";
import { expect, holdNextAction, noticeOf, openAnother, test, visibleButton } from "./test";

/** カートが引き出しで出て、メニューも畳まれる幅。 */
const NARROW_WIDTH = breakpointWidth(loadBreakpoints(), "md") - 1;

/** 脇に絞り込みを常設できる幅。 */
const WIDE_WIDTH = 1280;

/** 一覧が 2 ページに分かれる、キャンペーンの総件数。 */
const TWO_PAGES_OF_CAMPAIGNS = 40;

const confirmation = (page: Page) => page.getByRole("alertdialog").filter({ visible: true });

/**
 * ルーターで画面を移る。
 *
 * @param page - ページ
 * @param path - 行き先
 */
async function push(page: Page, path: string): Promise<void> {
  // 最初の描画を終えるまで、ルーターは操作を受け取れない。終えると、履歴に自分の印を書く。
  await page.waitForFunction(() => window.history.state?.["__NA"] === true);
  await page.evaluate((to) => Reflect.get(window, "next").router.push(to), path);
}

test.beforeEach(async ({ backend }) => {
  await backend.plan({ refuseWrites: 503 });
});

test("カートを空にする: 引き出しから送り、応答を待つ間に別の画面へ移って失敗すると、その画面で確認が開き、閉じるとカートの入口へ戻る", async ({
  page,
  backend,
  signInAs,
}) => {
  const drawer = page.getByRole("dialog", { name: "カート" });
  const entrance = page
    .getByRole("button", { name: /^カート .+を開く$/ })
    .filter({ visible: true });
  await signInAs("user");
  await page.setViewportSize({ width: NARROW_WIDTH, height: VIEWPORT_HEIGHT });
  await page.goto("/products");
  await expect(async () => {
    if (!(await drawer.isVisible())) await entrance.click();
    await expect(drawer).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await drawer.getByRole("button", { name: "カートを空にする" }).click();

  const held = await holdNextAction(page);
  await confirmation(page).getByRole("button", { name: "カートを空にする" }).click();
  await held.arrived;
  await push(page, "/mypage");
  await held.release();

  await expect(page.locator("h1").filter({ visible: true })).toHaveText("マイページ");
  const failure = confirmation(page)
    .getByRole("alert")
    .filter({ hasText: "結果を確認できませんでした" });
  await expect(failure).toBeVisible();
  await expect(failure.locator("xpath=..")).toBeFocused();
  await expect(page).toHaveURL("/mypage");
  await expect(drawer).toBeHidden();
  expect((await backend.report()).written).toEqual(
    expect.arrayContaining([expect.stringMatching(/^DELETE \/v1\/carts\/me/)]),
  );

  await confirmation(page).getByRole("button", { name: "キャンセル" }).click();
  await expect(confirmation(page)).toHaveCount(0);
  await expect(entrance).toBeFocused();
});

test("商品一覧: 応答を待つ間に条件を変えると、追加の失敗は一覧の上に出て、もう一度条件を変えると下がる", async ({
  page,
  signInAs,
}) => {
  const conditions = page
    .getByRole("complementary", { name: "絞り込み条件" })
    .getByRole("checkbox");
  await signInAs("user");
  await page.setViewportSize({ width: WIDE_WIDTH, height: VIEWPORT_HEIGHT });
  await page.goto("/products");

  const held = await holdNextAction(page);
  await page
    .getByRole("main")
    .getByRole("button", { name: "カートに追加", disabled: false })
    .first()
    .click();
  await held.arrived;
  await conditions.first().click();
  await held.release();

  const failure = noticeOf(page, / をカートに追加した結果を確認できませんでした/);
  await expect(page).toHaveURL(/categoryCodes=/);
  await expect(failure).toBeVisible();
  await expect(page.getByRole("list", { name: "商品の一覧" }).getByRole("alert")).toHaveCount(0);

  await conditions.first().click();
  await expect(page).not.toHaveURL(/categoryCodes=/);
  await expect(failure).toHaveCount(0);
});

test("カートに追加: 引き出しが開いた後に失敗すると、引き出しの中に理由が出て、閉じると押した商品の行に残る", async ({
  page,
  signInAs,
}) => {
  const drawer = page.getByRole("dialog", { name: "カート" });
  const failure = noticeOf(page, / をカートに追加した結果を確認できませんでした/);
  const button = page.getByRole("button", { name: "カートに追加", disabled: false });
  const row = page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ has: button, visible: true })
    .first();
  await signInAs("user");
  await page.setViewportSize({ width: NARROW_WIDTH, height: VIEWPORT_HEIGHT });
  await page.goto("/products");
  await expect(page.getByRole("button", { name: /^カート .+を開く$/ })).toHaveAttribute(
    "aria-haspopup",
    "dialog",
  );

  const held = await holdNextAction(page);
  await row.getByRole("button", { name: "カートに追加" }).click();
  await held.arrived;
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("alert")).toHaveCount(0);
  await held.release();

  await expect(drawer.getByRole("alert")).toBeInViewport();
  await expect(failure).toHaveCount(1);

  await drawer.getByRole("button", { name: "閉じる" }).click();
  await expect(drawer).toHaveCount(0);
  await expect(failure).toHaveCount(0);
  await expect(row.getByRole("alert")).toContainText("結果を確認できませんでした");
  await expect(noticeOf(page, "結果を確認できませんでした")).toHaveCount(1);
});

test("キャンペーンの停止: 応答を待つ間に別のページへ移ると、失敗は、どのキャンペーンかを添えて一覧の上に出る", async ({
  page,
  backend,
  signInAs,
}) => {
  await signInAs("admin");
  await backend.plan({ refuseWrites: 503, campaignTotal: TWO_PAGES_OF_CAMPAIGNS });
  await page.goto("/admin/campaigns");
  await visibleButton(page, "WELCOME の操作").click();
  await page.getByRole("menu").getByRole("menuitem", { name: "停止する" }).click();

  const held = await holdNextAction(page);
  await confirmation(page).getByRole("button", { name: "停止する" }).click();
  await held.arrived;
  await push(page, "/admin/campaigns?page=2");
  await held.release();

  await expect(page).toHaveURL("/admin/campaigns?page=2");
  await expect(noticeOf(page, "WELCOME の停止の結果を確認できませんでした")).toBeVisible();
  await expect(confirmation(page)).toHaveCount(0);
});

test("キャンペーンの停止: 応答を待つ間に越えたページ番号から最後のページへ移されても、失敗は一覧の上に出て、戻ると下がる", async ({
  page,
  backend,
  signInAs,
}) => {
  const failure = noticeOf(page, "WELCOME の停止の結果を確認できませんでした");
  await signInAs("admin");
  await backend.plan({ refuseWrites: 503, campaignTotal: TWO_PAGES_OF_CAMPAIGNS });
  await page.goto("/admin/campaigns");
  await visibleButton(page, "WELCOME の操作").click();
  await page.getByRole("menu").getByRole("menuitem", { name: "停止する" }).click();

  const held = await holdNextAction(page);
  await confirmation(page).getByRole("button", { name: "停止する" }).click();
  await held.arrived;
  await push(page, "/admin/campaigns?page=3");
  await held.release();

  await expect(page).toHaveURL("/admin/campaigns?page=2");
  await expect(visibleButton(page, "WELCOME の操作")).toBeVisible();
  await expect(failure).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL("/admin/campaigns");
  await expect(
    page.getByRole("link", { name: "1 ページ目", exact: true }).filter({ visible: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(failure).toHaveCount(0);
});

test("キャンペーンの停止: 応答と一緒に一覧が取り直され、いまのページが無くなっても、失敗は移った先の一覧の上に出る", async ({
  page,
  backend,
  signInAs,
}) => {
  await signInAs("admin");
  await backend.plan({ campaignTotal: TWO_PAGES_OF_CAMPAIGNS });
  await page.goto("/admin/campaigns?page=2");
  await visibleButton(page, "WELCOME の操作").click();
  await page.getByRole("menu").getByRole("menuitem", { name: "停止する" }).click();
  await backend.plan({ refuseWrites: 409 });
  await confirmation(page).getByRole("button", { name: "停止する" }).click();

  await expect(page).toHaveURL("/admin/campaigns");
  await expect(visibleButton(page, "WELCOME の操作")).toBeVisible();
  await expect(noticeOf(page, "WELCOME の配布を停止できませんでした")).toBeVisible();
});

test("発送: 応答を待つ間に別の画面へ移り、便が一覧から消えても、戻ると、その便の結果が残りの便の上に出る", async ({
  page,
  backend,
  signInAs,
}) => {
  const title = page.locator('[data-slot="card-title"]', { hasText: /^宛先/ });
  const cards = page.locator('[data-slot="card"]', { has: title }).filter({ visible: true });
  await signInAs("admin");
  await page.goto("/admin/shipments");
  const recipient = await cards.first().locator('[data-slot="card-title"] > span').innerText();
  const code = await cards.first().locator('input[name="purchaseCode"]').first().inputValue();
  const count = await cards.count();

  const held = await holdNextAction(page);
  await cards.first().getByRole("button", { name: "発送する", exact: true }).first().click();
  await held.arrived;
  await push(page, "/admin/users");
  await backend.plan({ refuseWrites: 503, hidesFirstGroup: true });
  await held.release();
  await expect(page.getByRole("heading", { level: 1, name: "利用者一覧" })).toBeVisible();
  await expect(page).toHaveURL("/admin/users");
  await push(page, "/admin/shipments");

  const departed = cards.filter({ hasText: recipient });
  await expect(departed.getByRole("alert")).toContainText(
    "この便の注文は、発送待ちの一覧にもうありません。発送済みの一覧にも無ければ、運用の担当へ確かめてください。",
  );
  await expect(departed).toHaveCount(1);
  await expect(departed.getByRole("button")).toHaveCount(0);
  await expect(page.getByText(code, { exact: true }).filter({ visible: true })).toHaveCount(0);
  await expect(cards).toHaveCount(count);
  await expect(page.locator('[data-slot="card"]').filter({ visible: true }).first()).toContainText(
    recipient,
  );
  expect((await backend.report()).written).toContain(`PATCH /v1/purchases/${code}/ship`);
});

test("キャンペーンの停止: 成立と一緒に取り直した一覧を読めなくても、結果は残り、再試行で一覧に戻る", async ({
  context,
  backend,
  signInAs,
}) => {
  await signInAs("admin");
  await backend.plan({});
  const page = await openAnother(context, { path: "/admin/campaigns" });
  const result = noticeOf(page, "WELCOME の配布を停止しました");
  const failure = noticeOf(page, "キャンペーンの一覧を表示できませんでした");
  const list = page.getByRole("region", { name: "キャンペーンの一覧" }).filter({ visible: true });
  await visibleButton(page, "WELCOME の操作").click();
  await page.getByRole("menu").getByRole("menuitem", { name: "停止する" }).click();
  await backend.plan({ unreadable: OPERATION.defineCampaign });
  await confirmation(page).getByRole("button", { name: "停止する" }).click();

  await expect(failure).toBeVisible({ timeout: 30_000 });
  await expect(result).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "キャンペーン一覧" })).toBeVisible();
  await expect(list).toHaveCount(0);
  await expect(confirmation(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "キャンペーン一覧" })).toBeFocused();

  await backend.plan({});
  await visibleButton(page, "再試行").click();
  await expect(list).toBeVisible();
  await expect(failure).toHaveCount(0);
  await expect(result).toBeVisible();
});
