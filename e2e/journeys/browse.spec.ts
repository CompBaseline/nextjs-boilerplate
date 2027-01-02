import type { Page } from "@playwright/test";

import { SHOT_ENGINE } from "../lib/browsers";
import { expect, test } from "../lib/test";
import { breakpointWidth, loadBreakpoints, VIEWPORT_HEIGHT } from "../lib/viewports";

/**
 * 商品を探して 1 件へ辿り着くまで。
 *
 * @remarks
 * 画面をまたぐ遷移は story では代替できません。部品単体が緑でも、組み合わせた導線が繋がって
 * いない状態は作れます。
 */

test("トップから一覧へ入り、1 件の詳細まで辿り着く", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("ようこそ");

  await page.getByRole("navigation").getByRole("link", { name: "商品", exact: true }).click();
  await expect(page).toHaveURL("/products");

  const link = page.getByRole("list", { name: "商品の一覧" }).getByRole("link").first();
  // 遷移先は一覧が組み立てた href そのもの。名前で照合しないのは、モックが口ごとに独立して応答を
  // 組み立てるためで、一覧の 1 件と詳細の 1 件が同じ商品を指す保証は契約の側に無い。
  const href = await link.getAttribute("href");

  await link.click();

  await expect(page).toHaveURL(new RegExp(`${href}$`));
  await expect(page.getByRole("heading", { level: 1 })).not.toBeEmpty();
});

test("絞り込みの条件が URL に残り、開き直しても同じ一覧になる", async ({ page }) => {
  await page.goto(`/products?keyword=${encodeURIComponent("鞄")}`);

  await expect(page.getByRole("searchbox", { name: "商品名・説明で探す" })).toHaveValue("鞄");

  await page.reload();

  await expect(page.getByRole("searchbox", { name: "商品名・説明で探す" })).toHaveValue("鞄");
});

test("脇に絞り込みを常設できる幅では、選んだ時点で一覧へ効く", async ({ page }) => {
  await page.goto("/products");

  const sidebar = page.getByRole("complementary", { name: "絞り込み条件" });

  await sidebar.getByRole("checkbox").first().check();

  await expect(page).toHaveURL(/categoryCodes=/);
  await expect(sidebar.getByRole("checkbox").first()).toBeChecked();
});

test("脇に領域を持てない幅では、overlay で組んだ条件が確定で一覧へ載る", async ({ page }) => {
  // 脇の領域を常設しない `lg` 未満の幅でだけ overlay が出る。
  await page.setViewportSize({ width: 720, height: 900 });
  await page.goto("/products");

  await page.getByRole("button", { name: "絞り込み" }).click();

  const sheet = page.getByRole("dialog", { name: "絞り込み" });
  await sheet.getByRole("checkbox").first().check();

  // overlay の中では選んだだけでは効かない。効くのは確定したときだけ。
  await expect(page).not.toHaveURL(/categoryCodes=/);

  await sheet.getByRole("button", { name: /^この条件で見る/ }).click();

  await expect(page).toHaveURL(/categoryCodes=/);
  await expect(sheet).toBeHidden();

  // overlay が積んだ 1 件は確定の結果で差し替わる。積み増すと、この戻る操作が 1 度空振りしてから
  // 条件が外れる。
  await page.goBack();

  await expect(page).not.toHaveURL(/categoryCodes=/);
});

test("存在しない経路が 404 の面になる", async ({ page }) => {
  const response = await page.goto("/この経路は存在しない");

  expect(response?.status()).toBe(404);
});

test("カートが引き出しで出る狭い幅で、一覧から数量を変えても、戻る 1 回で引き出しだけが閉じる", async ({
  page,
}) => {
  await page.setViewportSize({
    width: breakpointWidth(loadBreakpoints(), "md") - 1,
    height: VIEWPORT_HEIGHT,
  });
  await page.goto("/products");

  const drawer = page.getByRole("dialog", { name: "カート" });

  // 画面がつながる前に押した分は届かないことがある。遅れて開いたら、背面になったボタンは押さない。
  await expect(async () => {
    if (!(await drawer.isVisible())) {
      await page.getByRole("button", { name: /^カート .+を開く$/ }).click();
    }

    await expect(drawer).toBeVisible({ timeout: 2_000 });
  }).toPass();

  const increase = drawer.getByRole("button", { name: /を 1 つ増やす$/ }).first();

  const saved = page.waitForResponse(
    (response) => response.request().headers()["next-action"] !== undefined,
  );
  await increase.click();
  await saved;
  await expect(increase).not.toHaveAttribute("aria-disabled", "true");
  // 断られた送信では画面が更新されず、履歴も増えないので、何も確かめずに通ってしまう。
  await expect(drawer.getByRole("alert")).toHaveCount(0);
  await expect(drawer).toBeVisible();

  // 1 回で閉じること自体が判定である。数量の変更で履歴が増えると、ここは引き出しが開いたままになる。
  await page.goBack();

  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL("/products");
});

test("読み足しても終わりが見えたままの高い画面では、送らなくても、購入履歴を最後まで読む", async ({
  page,
  signIn,
}) => {
  const cursors: (string | null)[] = [];
  const codes: string[] = [];
  page.on("response", async (response) => {
    if (new URL(response.url()).pathname === "/api/purchases") {
      const { items, nextCursor } = await response.json();
      codes.push(...items.map((item: { code: string }) => item.code));
      cursors.push(nextCursor);
    }
  });
  await signIn();
  await page.setViewportSize({ width: 1280, height: 6000 });

  await page.goto("/purchases");

  await expect.poll(() => cursors.at(-1)).toBeNull();
  expect(cursors.length).toBeGreaterThan(1);
  await expect(page.locator(`main a[href="/purchases/${codes.at(-1)}"]`)).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

/** 問い合わせの会話が、枠に収まらない画面の大きさ。 */
const SHORT_VIEWPORT = { width: 1280, height: 520 };

const SCROLLED_UP_PX = 60;

/**
 * 問い合わせの会話の枠が、どこを映しているかを読む。
 *
 * @param page - 対象のページ
 * @returns いまの位置と、一番下の位置
 */
function readConversationPlace(page: Page): Promise<{ top: number; bottom: number }> {
  return page
    .getByRole("region", { name: "サポートとのやり取り" })
    .evaluate(({ clientHeight, scrollHeight, scrollTop }) => ({
      top: scrollTop,
      bottom: scrollHeight - clientHeight,
    }));
}

/**
 * 問い合わせの画面を、つながる前で止めて開く。
 *
 * @param page - 対象のページ
 * @param run - つながる前に行う操作と確認。終わると、画面がつながる
 */
async function openInquiryBeforeHydration(page: Page, run: () => Promise<void>): Promise<void> {
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  let heldCount = 0;
  // 同じ場所の CSS まで止めると、待機表示が中身へ替わらない。
  await page.route("**/_next/static/chunks/**/*.js*", async (route) => {
    heldCount += 1;
    await released;
    await route.fallback();
  });
  await page.setViewportSize(SHORT_VIEWPORT);

  try {
    await page.goto("/mypage/inquiry", { waitUntil: "commit" });
    await expect.poll(() => heldCount).toBeGreaterThan(0);
    await expect(page.getByRole("region", { name: "サポートとのやり取り" })).toBeVisible();
    await run();
  } finally {
    release();
  }
}

/**
 * 問い合わせの会話を、端ではない所まで上へ遡る。
 *
 * @param page - 対象のページ
 * @returns 遡った後の位置
 */
async function scrollConversationUp(page: Page): Promise<{ top: number; bottom: number }> {
  await expect
    .poll(async () => {
      const { top, bottom } = await readConversationPlace(page);

      return bottom > SCROLLED_UP_PX && bottom - top < 1;
    })
    .toBe(true);
  const opened = await readConversationPlace(page);

  await page.getByRole("region", { name: "サポートとのやり取り" }).hover();
  await page.mouse.wheel(0, -SCROLLED_UP_PX);
  await expect
    .poll(async () => Math.round(opened.top - (await readConversationPlace(page)).top))
    .toBe(SCROLLED_UP_PX);

  const reading = await readConversationPlace(page);
  // 端まで遡ると、動かなかったことと、端で止まったことを見分けられない。
  expect(reading.top).toBeGreaterThan(1);

  return reading;
}

/**
 * 2 回描かれるまで待つ。届いた変化による寸法の通知は、次に描くときに届く。
 *
 * @param page - 対象のページ
 */
function waitForPaint(page: Page): Promise<unknown> {
  return page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

test("問い合わせの会話は、画面がつながる前から一番下を映す", async ({ page, signIn }, testInfo) => {
  test.skip(testInfo.project.name !== SHOT_ENGINE, "最初の位置の指定を持つのは Chromium だけ");
  await signIn();

  await openInquiryBeforeHydration(page, async () => {
    const { top, bottom } = await readConversationPlace(page);
    expect(bottom).toBeGreaterThan(0);
    expect(bottom - top).toBeLessThan(1);
  });

  await page.waitForLoadState("load");
});

test("画面がつながる前に問い合わせの会話を上へ遡ったら、つながった後も、読んでいる所は動かない", async ({
  page,
  signIn,
}, testInfo) => {
  test.skip(testInfo.project.name !== SHOT_ENGINE, "最初の位置の指定を持つのは Chromium だけ");
  let reading = { top: 0, bottom: 0 };
  await signIn();

  await openInquiryBeforeHydration(page, async () => {
    reading = await scrollConversationUp(page);
  });

  await expect(page.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  await waitForPaint(page);
  expect(Math.abs((await readConversationPlace(page)).top - reading.top)).toBeLessThan(1);
});

test("問い合わせの会話を上へ遡った後に新着が届いても、読んでいる所は動かない", async ({
  page,
  signIn,
}, testInfo) => {
  test.skip(testInfo.project.name !== SHOT_ENGINE, "最初の位置の指定を持つのは Chromium だけ");
  const arrival = "遡った後に届いた新着";
  const conversation = page.getByRole("region", { name: "サポートとのやり取り" });
  const { promise: scrolled, resolve: letArrive } = Promise.withResolvers<void>();
  let isSubscribing = false;
  let event: string | null = null;

  // 購読は発券の口と同じ URL へ来させ、method で分ける。発券は POST、購読は GET で届く。
  await page.route("**/api/inquiries/me/stream-ticket*", async (route) => {
    const request = route.request();

    if (request.method() === "POST") {
      isSubscribing = true;
      await scrolled;
      await route.fulfill({
        json: {
          url: request.url(),
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        },
      });
      return;
    }

    // 応答は 1 回で閉じる。張り直しにも返すと、同じ新着が 2 度届いて、取り直しが始まる。
    if (event === null) return;
    const body = event;
    event = null;
    await route.fulfill({ contentType: "text/event-stream", body });
  });
  await signIn();
  await page.setViewportSize(SHORT_VIEWPORT);
  await page.goto("/mypage/inquiry");
  await expect.poll(() => isSubscribing).toBe(true);

  const reading = await scrollConversationUp(page);
  await expect(page.getByRole("button", { name: "最新へ移動" })).toBeVisible();

  const sequence = (await conversation.locator("[data-scroll-anchor]").count()) + 1;
  const now = new Date().toISOString();
  event = `data: ${JSON.stringify({
    eventId: "arrival",
    streamId: "inquiry",
    sequence: String(sequence),
    type: "inquiry.message.created.v1",
    occurredAt: now,
    schemaVersion: 1,
    payload: {
      messageId: "arrival",
      inquiryId: "0195f0c2-0000-7000-9000-000000000001",
      author: { kind: "operator" },
      body: arrival,
      sequence,
      createdAt: now,
    },
  })}\n\n`;
  letArrive();

  await expect(conversation.getByText(arrival)).toBeAttached();
  await waitForPaint(page);
  const arrived = await readConversationPlace(page);
  expect(arrived.bottom).toBeGreaterThan(reading.bottom);
  expect(Math.abs(arrived.top - reading.top)).toBeLessThan(1);
  await expect(page.getByRole("button", { name: "最新へ移動" })).toBeVisible();
});
