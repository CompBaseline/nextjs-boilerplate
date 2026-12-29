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

/**
 * 閉じるのを断る面と、戻る操作と、画面の移動。
 *
 * @remarks
 * 送信中の確認は閉じるのを断るので、戻る操作を受けると、履歴を元の 1 件へ進めて戻します。その
 * わずかな間に画面の移動が重なっても、移動が消えず、面が残らないことを見ます。
 */

/** 開く画面。どれも、自分で URL を書き換えない。 */
type Destination = { readonly path: string; readonly title: string };

const CAMPAIGNS: Destination = { path: "/admin/campaigns", title: "キャンペーン一覧" };
const USERS: Destination = { path: "/admin/users", title: "利用者一覧" };
const BULK_ISSUE: Destination = { path: BULK_ISSUE_SCREEN.path, title: "クーポン一括発行" };

const confirmation = (page: Page) => page.getByRole("alertdialog").filter({ visible: true });

test.beforeEach(async ({ page, signInAs }) => {
  await signInAs(BULK_ISSUE_SCREEN.role);
  await page.addInitScript(() => {
    const record = { store: 0, router: 0, routerFirst: 0, pushed: 0, advanced: 0 };
    const received = new WeakSet<Event>();
    const wrapped = new WeakMap<object, EventListener>();
    const add = window.addEventListener;
    const remove = window.removeEventListener;

    Reflect.set(window, "overlayRecord", record);

    // ほかの受け手が通知を止めても動くよう、先に登録する。
    add.call(
      window,
      "popstate",
      () => {
        const run = Reflect.get(window, "onNextPopState");

        Reflect.set(window, "onNextPopState", undefined);
        run?.();
      },
      { capture: true },
    );

    window.addEventListener = function register(
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) {
      if (type !== "popstate" || typeof listener !== "function") {
        add.call(window, type, listener, options);
        return;
      }

      // 面の側は capture で、ルーターはそうでない形で登録する。
      const isStore = typeof options === "object" && options.capture === true;
      const run: EventListener = (event) => {
        if (isStore) {
          received.add(event);
          record.store += 1;
        } else {
          record.router += 1;
          if (!received.has(event)) record.routerFirst += 1;
        }
        listener.call(window, event);
      };

      wrapped.set(listener, run);
      add.call(window, type, run, options);
    };
    window.removeEventListener = function unregister(
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions,
    ) {
      remove.call(window, type, wrapped.get(listener) ?? listener, options);
    };

    const { pushState, go } = window.history;

    window.history.pushState = function push(...args) {
      record.pushed += 1;
      pushState.apply(this, args);
    };
    window.history.go = function travel(delta) {
      if (delta !== undefined && delta > 0) record.advanced += 1;
      go.call(this, delta);
    };
  });
});

/** 受け手ごとの通知の数と、履歴を動かした数。 */
type OverlayRecord = {
  readonly store: number;
  readonly router: number;
  /** ルーターが、面の側より先に受け取った通知の数。 */
  readonly routerFirst: number;
  readonly pushed: number;
  readonly advanced: number;
};

const recordOf = (page: Page) =>
  page.evaluate((): OverlayRecord => ({ ...Reflect.get(window, "overlayRecord") }));

const stepOf = (page: Page) =>
  page.evaluate(() => window.history.state?.overlayHistory?.step ?? null);

/**
 * その画面が、URL だけでなく見た目でも出ていることを確かめる。
 *
 * @param page - ページ
 * @param destination - 出ているはずの画面
 */
async function expectScreen(page: Page, { path, title }: Destination): Promise<void> {
  await expect(page).toHaveURL(path);
  await expect(page.getByRole("heading", { level: 1 }).filter({ visible: true })).toHaveText(title);
}

/**
 * キャンペーン一覧から一括発行へ移って送り、応答を止めて、確認が閉じるのを断る状態にする。
 *
 * @param page - ページ
 * @returns 止めた要求
 */
async function sendAndHold(page: Page): Promise<HeldSubmission> {
  await page.goto(CAMPAIGNS.path);
  await page
    .getByRole("navigation", { name: "管理メニュー" })
    .getByRole("link", { name: "クーポン一括発行", exact: true })
    .filter({ visible: true })
    .click();
  await expect(page).toHaveURL(BULK_ISSUE_SCREEN.path);

  const held = await holdSubmission(page, BULK_ISSUE_SCREEN);
  await BULK_ISSUE_SCREEN.submit(page);
  await held.reserve.arrived;
  await expect(visibleButton(page, "発行しています…")).toBeVisible();
  await expect.poll(() => stepOf(page)).toBe(1);

  return held;
}

/**
 * 止めていた 2 つの要求に応答を返す。応答が届くまで、画面の移動は待たされる。
 *
 * @param held - 止めた要求
 */
async function answer(held: HeldSubmission): Promise<void> {
  await held.reserve.release();
  await held.send.release();
}

/**
 * 断られた戻る操作が、元の 1 件へ進み直し終えるのを待つ。
 *
 * @param page - ページ
 * @param before - 戻る前の記録
 */
async function expectRefused(page: Page, before: OverlayRecord): Promise<void> {
  await expect.poll(async () => (await recordOf(page)).advanced - before.advanced).toBe(1);
  await expect.poll(() => stepOf(page)).toBe(1);
}

/**
 * 戻る操作を 1 回だけ行う。
 *
 * @param page - ページ
 */
async function back(page: Page): Promise<void> {
  await page.evaluate(() => window.history.back());
}

test("応答待ちに 2 回戻っても、そのたびに元の 1 件へ進み直し、確認が残って、1 回だけ成立する", async ({
  page,
  backend,
}) => {
  const held = await sendAndHold(page);
  const before = await recordOf(page);

  for (const times of [1, 2]) {
    await back(page);
    await expect.poll(async () => (await recordOf(page)).advanced - before.advanced).toBe(times);
    await expect.poll(() => stepOf(page)).toBe(1);
    await expect(confirmation(page)).toBeVisible();
    await expect(page).toHaveURL(BULK_ISSUE_SCREEN.path);
  }

  const after = await recordOf(page);
  expect(after.pushed).toBe(before.pushed);
  // 面の中の行き来をルーターへ渡すと、待っている移動が捨てられる。
  expect(after.router).toBe(before.router);
  expect(after.store).toBeGreaterThanOrEqual(before.store + 4);

  await answer(held);
  await expect(visibleText(page, BULK_ISSUE_SCREEN.succeeded)).toBeVisible();
  const { sent, completed } = await backend.report();
  expect(sent).toHaveLength(1);
  expect(completed).toEqual(sent);
});

test("組の外へ出る戻る操作は、面の側が先に受け取り、ルーターへも届く", async ({ page }) => {
  await page.goto(CAMPAIGNS.path);
  // 最初の描画を終えるまで、ルーターは操作を受け取れない。終えると、履歴に自分の印を書く。
  await page.waitForFunction(() => window.history.state?.["__NA"] === true);
  await page.evaluate((path) => Reflect.get(window, "next").router.push(path), USERS.path);
  await expectScreen(page, USERS);

  await back(page);
  await expectScreen(page, CAMPAIGNS);

  const { router, routerFirst } = await recordOf(page);
  expect(router).toBeGreaterThan(0);
  expect(routerFirst).toBe(0);
});

for (const how of ["push", "replace"] as const) {
  for (const { timing, delay } of [
    { timing: "戻った通知と同じ処理の中で", delay: null },
    { timing: "戻った直後に", delay: 0 },
  ]) {
    test(`元の 1 件へ進み直す間に、${timing} ${how} で移っても、その画面へ着き、確認は残らない`, async ({
      page,
    }) => {
      const held = await sendAndHold(page);
      const before = await recordOf(page);

      await page.evaluate(
        ([method, path, wait]) => {
          const move = () => {
            Reflect.get(window, "next").router[method](path);
            Reflect.set(window, "hasMoved", true);
          };

          Reflect.set(window, "onNextPopState", () => {
            if (wait === null) move();
            else setTimeout(move, wait);
          });
          window.history.back();
        },
        [how, USERS.path, delay] as const,
      );

      await page.waitForFunction(() => Reflect.get(window, "hasMoved") === true);
      await expectRefused(page, before);
      await answer(held);

      await expectScreen(page, USERS);
      await expect(confirmation(page)).toHaveCount(0);

      await back(page);
      await expectScreen(page, BULK_ISSUE);
      await expect(confirmation(page)).toHaveCount(0);

      await back(page);
      await expectScreen(page, CAMPAIGNS);
      expect((await recordOf(page)).routerFirst).toBe(0);
    });
  }

  test(`${how} の応答を待つ間に戻る操作を断っても、移動は消えず、その画面へ着く`, async ({
    page,
  }) => {
    const arrival = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    // 導線が見えただけで先に取りに行くので、開く前から止める。先読みは、移動の要求に数えない。
    await page.route(
      (url) => url.pathname === USERS.path,
      async (route) => {
        if (route.request().headers()["next-router-prefetch"] === undefined) arrival.resolve();
        await gate.promise;
        await route.continue();
      },
    );
    const held = await sendAndHold(page);
    const before = await recordOf(page);

    await page.evaluate(([method, path]) => Reflect.get(window, "next").router[method](path), [
      how,
      USERS.path,
    ] as const);
    await arrival.promise;
    await back(page);
    await expectRefused(page, before);
    await expect(page).toHaveURL(BULK_ISSUE_SCREEN.path);
    gate.resolve();
    await answer(held);

    await expectScreen(page, USERS);
    await expect(confirmation(page)).toHaveCount(0);
    expect((await recordOf(page)).routerFirst).toBe(0);
  });
}
