import {
  expect,
  forgetRecords,
  holdNextAction,
  noticeOf,
  openAnother,
  SCREENS,
  test,
  visibleButton,
  visibleText,
  watchShown,
} from "./test";

for (const screen of SCREENS) {
  const { noun, path, role, submit, resubmit, succeeded, confirmed } = screen;
  const unknown = `前の${noun}の結果を確認できていません。`;

  test.describe(noun, () => {
    test("続けて 2 回送ると、案内を挟まずに 1 件ずつ成立する", async ({
      page,
      context,
      backend,
      signInAs,
    }) => {
      await signInAs(role);

      for (const count of [1, 2]) {
        const untilShown = await watchShown(context);
        await page.goto(path);
        await submit(page);
        await expect(visibleText(page, succeeded)).toBeVisible();
        await untilShown();

        expect((await backend.report()).completed).toHaveLength(count);
      }

      const { sent } = await backend.report();
      expect(new Set(sent.map(({ key }) => key)).size).toBe(2);
    });

    for (const { answer, situation } of [
      { answer: "none", situation: "応答が届かない" },
      { answer: "cut", situation: "応答の本文が途中で切れる" },
    ] as const) {
      test(`${situation}まま画面を開き直し、ログインし直して確かめても、成立は 1 件のまま`, async ({
        page,
        backend,
        signInAs,
      }) => {
        await signInAs(role);
        await backend.plan({ answer });
        await page.goto(path);
        await submit(page);
        await expect(noticeOf(page, unknown)).toBeVisible({ timeout: 30_000 });
        const before = await backend.report();
        expect(before.completed).toHaveLength(1);

        await backend.plan({});
        await signInAs(role);
        await page.goto(path);
        await visibleButton(page, `前の${noun}の結果を確かめる`).click();
        await expect(visibleText(page, confirmed)).toBeVisible();

        const report = await backend.report();
        expect(report.completed).toHaveLength(1);
        expect(report.sent.length).toBeGreaterThan(before.sent.length);
        expect(new Set(report.sent.map((sent) => JSON.stringify(sent))).size).toBe(1);
      });
    }

    test("成立しないまま結果が分からなくなると、確かめたときに同じキーと内容で 1 件成立する", async ({
      page,
      backend,
      signInAs,
    }) => {
      await signInAs(role);
      await backend.plan({ refuse: 503 });
      await page.goto(path);
      await submit(page);
      await expect(noticeOf(page, unknown)).toBeVisible({ timeout: 30_000 });
      const before = await backend.report();
      expect(before.completed).toHaveLength(0);
      expect(before.sent.length).toBeGreaterThan(0);

      await backend.plan({});
      await page.goto(path);
      await visibleButton(page, `前の${noun}の結果を確かめる`).click();
      await expect(visibleText(page, confirmed)).toBeVisible();

      const report = await backend.report();
      expect(report.completed).toHaveLength(1);
      expect(report.sent.length).toBeGreaterThan(before.sent.length);
      expect(new Set(report.sent.map((sent) => JSON.stringify(sent))).size).toBe(1);
    });

    test("結果の分からないまま記録が消えたら、何度押し直しても送らず、読み込み直すと新しいキーで送れる", async ({
      page,
      context,
      backend,
      signInAs,
    }) => {
      await signInAs(role);
      await backend.plan({ refuse: 503 });
      await page.goto(path);
      await submit(page);
      await expect(noticeOf(page, unknown)).toBeVisible({ timeout: 30_000 });
      const before = await backend.report();

      await backend.plan({});
      await forgetRecords(context);
      const missing = noticeOf(page, "送信の記録を確かめられないため");
      for (const turn of ["1 回目", "2 回目"]) {
        await test.step(turn, async () => {
          const held = await holdNextAction(page);
          await resubmit(page);
          await held.arrived;
          await expect(missing).toHaveCount(0);
          await held.release();
          await expect(missing).toBeVisible();

          expect(await backend.report()).toEqual(before);
        });
      }

      page.on("dialog", (dialog) => void dialog.accept());
      const reloaded = page.waitForEvent("load");
      await visibleButton(page, "読み込み直す").click();
      await reloaded;
      await expect(missing).toHaveCount(0);
      await submit(page);
      await expect(visibleText(page, succeeded)).toBeVisible();

      const { completed } = await backend.report();
      expect(completed).toHaveLength(1);
      expect(before.sent.map(({ key }) => key)).not.toContain(completed[0]?.key);
    });

    test("送信の途中で画面を離れても、開き直して確かめれば 1 件のまま", async ({
      context,
      page,
      backend,
      signInAs,
    }) => {
      await signInAs(role);
      await backend.plan({ held: true });
      const left = await openAnother(context, screen);
      await submit(left);
      await expect.poll(async () => (await backend.report()).completed.length).toBe(1);
      await left.goto("/about");
      const before = await backend.report();

      await backend.plan({});
      await page.goto(path);
      await visibleButton(page, `前の${noun}の結果を確かめる`).click();
      await expect(visibleText(page, confirmed)).toBeVisible();

      const report = await backend.report();
      expect(report.completed).toHaveLength(1);
      expect(report.sent.length).toBeGreaterThan(before.sent.length);
      expect(new Set(report.sent.map((sent) => JSON.stringify(sent))).size).toBe(1);
    });

    test("結果の分からない操作を終わらせると、次は新しいキーで送る", async ({
      page,
      backend,
      signInAs,
    }) => {
      await signInAs(role);
      await backend.plan({ answer: "none" });
      await page.goto(path);
      await submit(page);
      await expect(noticeOf(page, unknown)).toBeVisible({ timeout: 30_000 });

      await backend.plan({});
      await page.goto(path);
      await visibleButton(page, "確かめたので、新しく始める").click();
      await expect(noticeOf(page, unknown)).toHaveCount(0);
      await submit(page);
      await expect(visibleText(page, succeeded)).toBeVisible();

      const { completed: done } = await backend.report();
      expect(new Set(done.map(({ key }) => key)).size).toBe(2);
    });
  });
}
