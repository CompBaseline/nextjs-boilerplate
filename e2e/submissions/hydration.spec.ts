import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";

import { CLAIM_SCREEN, expect, ORDER_SCREEN, test, visibleText } from "./test";

// 同じ場所の CSS まで止めると、待機表示が中身へ替わらず、押すボタンが出ない。
const CLIENT_SCRIPTS = "**/_next/static/chunks/**/*.js*";

for (const { noun, path, role, submit, succeeded } of [ORDER_SCREEN, CLAIM_SCREEN]) {
  test(`${noun}: 画面がつながる前に 2 度押しても、つながった後に、届いた画面のキーで 1 件だけ成立する`, async ({
    page,
    backend,
    signInAs,
  }) => {
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    let heldCount = 0;
    await page.route(CLIENT_SCRIPTS, async (route) => {
      heldCount += 1;
      await released;
      await route.fallback();
    });
    await signInAs(role);

    await page.goto(path, { waitUntil: "commit" });
    await expect.poll(() => heldCount).toBeGreaterThan(0);
    const key = await page.locator(`input[name="${IDEMPOTENCY_KEY_FIELD}"]`).first().inputValue();
    await submit(page);
    await submit(page);
    expect((await backend.report()).sent).toHaveLength(0);

    const acknowledged = page.waitForResponse("**/api/submissions/shown");
    release();
    await expect(visibleText(page, succeeded)).toBeVisible();
    await acknowledged;

    const { sent, completed } = await backend.report();
    expect(sent.map((submission) => submission.key)).toEqual([key]);
    expect(completed).toHaveLength(1);
  });
}
