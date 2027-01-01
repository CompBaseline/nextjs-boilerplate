import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";

import { COUPONS_PATH } from "./backend";
import {
  BULK_ISSUE_SCREEN,
  CLAIM_SCREEN,
  expect,
  holdSubmission,
  ISSUE_SCREEN,
  issue,
  noticeOf,
  ORDER_SCREEN,
  openAnother,
  openConfirmed,
  RESET_RETRIES,
  SCREENS,
  test,
  visibleButton,
  visibleText,
  watchShown,
} from "./test";

const { path, role, submit, succeeded } = ORDER_SCREEN;
const UNKNOWN = "前の注文の結果を確認できていません。";
const COMPLETED = "前の注文は成立しています。";
const CONFIRM = "前の注文の結果を確かめる";
const REFUSED = getDefaultErrorMeta(ErrorKind.PERMISSION_DENIED).message;

for (const { change, firstLine } of [
  { change: "単価", firstLine: { unitPrice: "1.23" } },
  { change: "数量", firstLine: { quantity: 9 } },
]) {
  test(`カートの${change}が変わった後に確かめても、送らない`, async ({
    page,
    backend,
    signInAs,
  }) => {
    await signInAs(role);
    await backend.plan({ refuse: 503 });
    await page.goto(path);
    await submit(page);
    await expect(noticeOf(page, UNKNOWN)).toBeVisible({ timeout: 30_000 });
    const before = (await backend.report()).sent.length;

    await backend.plan({ firstLine });
    await page.goto(path);
    await visibleButton(page, CONFIRM).click();
    await expect(
      noticeOf(page, "カートの内容が変わったため、ここからは確かめられません。"),
    ).toBeVisible();

    expect((await backend.report()).sent).toHaveLength(before);
  });
}

test("結果の分からない注文は、確かめて断られても残り、同じキーで成立する", async ({
  page,
  backend,
  signInAs,
}) => {
  await signInAs(role);
  await backend.plan({ refuse: 503 });
  await page.goto(path);
  await submit(page);
  await expect(noticeOf(page, UNKNOWN)).toBeVisible({ timeout: 30_000 });

  await backend.plan({ refuse: 403 });
  const before = (await backend.report()).sent.length;
  await visibleButton(page, CONFIRM).click();
  await expect(noticeOf(page, REFUSED)).toBeVisible();
  await expect(visibleButton(page, CONFIRM)).toBeEnabled();
  expect((await backend.report()).sent).toHaveLength(before + 1);
  await backend.plan({});
  await page.goto(path);
  await visibleButton(page, CONFIRM).click();
  await expect(visibleText(page, succeeded)).toBeVisible();

  const report = await backend.report();
  expect(report.completed).toHaveLength(1);
  expect(new Set(report.sent.map(({ key }) => key)).size).toBe(1);
});

test("結果の分からない一括発行は、開き直しても条件を出し、確かめると同じ内容を同じキーで送る", async ({
  page,
  backend,
  signInAs,
}) => {
  const category = "食品";
  await signInAs(BULK_ISSUE_SCREEN.role);
  await backend.plan({ refuse: 503 });
  await page.goto(BULK_ISSUE_SCREEN.path);
  await issue(page, "全員へ発行する", category);
  const unknown = noticeOf(page, "前の一括発行の結果を確認できていません。");
  await expect(unknown).toBeVisible({ timeout: 30_000 });
  const before = (await backend.report()).sent.length;
  expect(before).toBeGreaterThan(0);

  await backend.plan({});
  await page.goto(BULK_ISSUE_SCREEN.path);
  await expect(unknown).toContainText("前の一括発行の条件");
  await expect(unknown).toContainText(`カテゴリ：${category}`);
  await visibleButton(page, "前の一括発行の結果を確かめる").click();
  await expect(visibleText(page, BULK_ISSUE_SCREEN.confirmed)).toBeVisible();

  const { completed, sent } = await backend.report();
  expect(completed).toHaveLength(1);
  expect(sent.length).toBeGreaterThan(before);
  expect(new Set(sent.map(({ key }) => key)).size).toBe(1);
  expect(new Set(sent.map(({ body }) => body)).size).toBe(1);
  expect(JSON.parse(completed[0]?.body ?? "")).toEqual({
    discount: { kind: "flat", value: "5.00" },
    scope: { kind: "category", targetId: "0195f0c2-2000-7000-9000-000000000002" },
    expiresAt: "2030-12-31T14:00:00.000Z",
  });
});

for (const screen of SCREENS) {
  test(`${screen.noun}: 別の人がログインした後の古い画面は、前の人の操作を送らない`, async ({
    page,
    context,
    backend,
    replaceSession,
    signInAs,
    subject,
  }) => {
    const unknown = `前の${screen.noun}の結果を確認できていません。`;
    const confirm = `前の${screen.noun}の結果を確かめる`;
    await signInAs(screen.role);
    await backend.plan({ refuse: 503 });
    await openConfirmed(page, screen.path, async () => {
      await screen.submit(page);
      await expect(noticeOf(page, unknown)).toBeVisible({ timeout: 30_000 });
    });
    const before = (await backend.report()).sent.length;
    expect(before).toBeGreaterThan(0);

    const other = `${subject}-other`;
    await replaceSession(screen.role, other);
    await visibleButton(page, confirm).click();
    await expect(noticeOf(page, "ログインしている人が変わ")).toBeVisible();
    expect((await backend.report()).sent).toHaveLength(before);
    expect((await backend.report(other)).sent).toHaveLength(0);

    const others = await openAnother(context, screen);
    await expect(others.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(noticeOf(others, unknown)).toHaveCount(0);
    expect((await backend.report(other)).sent).toHaveLength(0);

    await signInAs(screen.role);
    await page.goto(screen.path);
    await expect(noticeOf(page, unknown)).toBeVisible();
  });
}

test("見せた知らせが届かなければ成立を案内し、別の origin からの知らせでは記録を変えない", async ({
  page,
  context,
  backend,
  signInAs,
}) => {
  const notices: string[] = [];
  await page.route("**/api/submissions/shown", async (route) => {
    notices.push(route.request().postData() ?? "");
    await route.fulfill({ status: 204 });
  });
  await signInAs(role);
  await page.goto(path);
  await submit(page);
  await expect(visibleText(page, succeeded)).toBeVisible();
  await expect.poll(() => notices.length).toBe(1);

  const forged = await page.request.post("/api/submissions/shown", {
    headers: { "content-type": "application/json", origin: "https://other.example" },
    data: notices[0],
  });
  expect(forged.status()).toBe(403);

  await page.unroute("**/api/submissions/shown");
  const untilShown = await watchShown(context);
  await page.goto(path);
  await expect(noticeOf(page, COMPLETED)).toBeVisible();
  await untilShown();

  await page.goto(path);
  await expect(visibleButton(page, "注文を確定する")).toBeVisible();
  await expect(noticeOf(page, COMPLETED)).toHaveCount(0);
  expect((await backend.report()).completed).toHaveLength(1);
});

test("成立の見出しが途中までしか見えていなければ見せたことにせず、全部見えたときに記録する", async ({
  page,
  context,
  backend,
  signInAs,
}) => {
  const notices: string[] = [];
  await page.route("**/api/submissions/shown", async (route) => {
    notices.push(route.request().postData() ?? "");
    await route.continue();
  });
  const heading = visibleText(page, succeeded);
  await signInAs(role);
  await page.goto(path);
  const untilFirstShown = await watchShown(context);
  await submit(page);
  await untilFirstShown();
  const box = await heading.evaluate((element) => {
    const { top, height } = element.getBoundingClientRect();

    return { top: top + window.scrollY, height };
  });

  await page.goto(path);
  await page.setViewportSize({ width: 1280, height: Math.floor(box.top + box.height / 2) });
  await submit(page);
  await expect(heading).toBeInViewport({ ratio: 0.2 });
  await expect(heading).not.toBeInViewport({ ratio: 0.8 });
  await page.waitForTimeout(500);
  const untilSecondShown = await watchShown(context);
  expect(notices).toHaveLength(1);

  await page.setViewportSize({ width: 1280, height: 800 });
  await untilSecondShown();
  expect(notices).toHaveLength(2);

  await page.goto(path);
  await expect(visibleButton(page, "注文を確定する")).toBeVisible();
  await expect(noticeOf(page, COMPLETED)).toHaveCount(0);
  expect((await backend.report()).completed).toHaveLength(2);
});

for (const screen of SCREENS) {
  const { noun } = screen;

  test(`${noun}: 成立の記録だけが届いて本文が切れても、開き直すと成立を伝え、送り直さない`, async ({
    context,
    backend,
    signInAs,
  }) => {
    await signInAs(screen.role);
    const page = await openAnother(context, screen);
    const { promise: delivered, resolve: deliver } = Promise.withResolvers<void>();
    let calls = 0;
    await page.route(`**${screen.path}`, async (route) => {
      calls += route.request().method() === "POST" ? 1 : 0;
      if (route.request().method() !== "POST" || calls !== 2) return route.continue();
      const response = await route.fetch({ maxRetries: RESET_RETRIES });
      const body = await response.text();
      const {
        "content-encoding": _encoding,
        "content-length": _length,
        ...headers
      } = response.headers();

      await route.fulfill({
        status: response.status(),
        headers,
        body: body.slice(0, Math.floor(body.length / 2)),
      });
      deliver();
    });

    await screen.submit(page);
    await delivered;
    await expect(visibleButton(page, "再試行する")).toBeVisible();
    await expect(visibleText(page, screen.succeeded)).toHaveCount(0);

    const reopened = await openAnother(context, screen);
    await expect(noticeOf(reopened, `前の${noun}は成立しています。`)).toBeVisible();
    await expect(visibleButton(reopened, `前の${noun}の結果を確かめる`)).toHaveCount(0);

    const { sent, completed } = await backend.report();
    expect(sent).toHaveLength(1);
    expect(completed).toHaveLength(1);
  });
}

test("送信の応答が中継の失敗で失われても、再試行した画面が案内し、成立は 1 件のまま", async ({
  context,
  backend,
  signInAs,
}) => {
  await signInAs(role);
  const page = await openAnother(context, ORDER_SCREEN);
  let calls = 0;
  await page.route(`**${path}`, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    calls += 1;
    if (calls !== 2) return route.continue();
    await route.fetch({ maxRetries: RESET_RETRIES });

    return route.fulfill({ status: 502, contentType: "text/plain", body: "bad gateway" });
  });

  await submit(page);
  await visibleButton(page, "再試行").click();
  await expect(noticeOf(page, "前の注文")).toBeVisible();

  expect((await backend.report()).completed).toHaveLength(1);
});

test("一覧を読めないときも前の受け取りの案内は残り、再試行で一覧に戻る", async ({
  context,
  backend,
  signInAs,
}) => {
  const unknown = "前の受け取りの結果を確認できていません。";
  await signInAs(CLAIM_SCREEN.role);
  await backend.plan({ answer: "none" });
  const page = await openAnother(context, CLAIM_SCREEN);
  await CLAIM_SCREEN.submit(page);
  await expect(noticeOf(page, unknown)).toBeVisible({ timeout: 30_000 });

  await backend.plan({ unreadable: COUPONS_PATH });
  await page.goto(CLAIM_SCREEN.path);
  const retry = visibleButton(page, "再試行");
  await expect(retry).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "クーポン", exact: true })).toBeVisible();
  await expect(noticeOf(page, unknown)).toBeVisible();

  await backend.plan({});
  await retry.click();
  await expect(page.getByRole("textbox", { name: "キャンペーンコード" })).toBeVisible();
  await expect(noticeOf(page, unknown)).toBeVisible();
});

for (const { screen, send } of [
  { screen: ISSUE_SCREEN, send: "発行する" },
  { screen: BULK_ISSUE_SCREEN, send: "全員へ発行する" },
]) {
  test(`${screen.noun}: 前の${screen.noun}を確かめている間は送る操作を押せず、成立していれば確認が閉じる`, async ({
    page,
    backend,
    signInAs,
  }) => {
    const dialog = page.getByRole("alertdialog");
    const sending = dialog.getByRole("button", { name: send, exact: true });
    await signInAs(screen.role);
    await backend.plan({ refuse: 503 });
    await page.goto(screen.path);
    await screen.submit(page);
    const confirm = dialog.getByRole("button", { name: `前の${screen.noun}の結果を確かめる` });
    await expect(confirm).toBeVisible({ timeout: 30_000 });
    await expect(sending).toBeEnabled();

    await backend.plan({});
    const held = await holdSubmission(page, screen);
    await confirm.click();
    await held.reserve.arrived;
    await expect(sending).toBeDisabled();
    await held.reserve.release();
    await held.send.arrived;
    await expect(sending).toBeDisabled();

    await held.send.release();
    await expect(dialog).toBeHidden();
    await expect(visibleText(page, screen.confirmed)).toBeVisible();
    expect((await backend.report()).completed).toHaveLength(1);
  });
}
