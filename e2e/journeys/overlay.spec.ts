import type { Page } from "@playwright/test";

import { expect, test } from "../lib/test";
import { breakpointWidth, loadBreakpoints, VIEWPORT_HEIGHT } from "../lib/viewports";

/**
 * 被せた面と、画面の移動と、戻る操作。
 *
 * @remarks
 * 背面を塞ぐ overlay は、開くと履歴を 1 件だけ積み、閉じても戻しません。**この 1 件と、ルーターの
 * 画面の移動は、同じ履歴を使います。** 合わせ方が崩れると、押しても移らない導線や、何も起きない
 * 戻る操作ができます。
 *
 * **単体テストでは捕まりません。** 相手は実ブラウザーの履歴とルーターで、jsdom には居ません。
 *
 * 題材の画面を使いますが、**見ているのは題材ではなく overlay と履歴の関係**です。ジャーニーを
 * 自分の画面へ書き換えるときも、この観点は残してください（[README](../README.md)）。
 */

/** 被せる姿の入口が出る幅。脇に常設できる幅では、そもそもこの面が無い。 */
const NARROW_WIDTH = breakpointWidth(loadBreakpoints(), "md") - 1;

/** 脇のカートを常設できる幅。ここでは、カートの引き出しがまだ読み込まれない。 */
const WIDE_WIDTH = 1280;

/** 開く画面。どれも、自分で URL を書き換えない（理由は [README](../README.md#history)）。 */
type Screen = { readonly path: string; readonly title: string };

const ORIGIN: Screen = { path: "/about", title: "このサイトについて" };
const MYPAGE: Screen = { path: "/mypage", title: "マイページ" };
const COUPONS: Screen = { path: "/mypage/coupons", title: "クーポン" };

/**
 * 続きのある商品の一覧。
 *
 * @remarks
 * モックの応答は URL ごとに決まり、条件を付けない一覧は 1 ページで終わります。
 */
const LIST_SEARCH = "minPrice=400";
const LIST = `/products?${LIST_SEARCH}`;

/** 一覧の最初のページを、画面と同じ件数で読む URL。件数が違うと、モックの応答も変わる。 */
const FIRST_PAGE = `/api/products?${LIST_SEARCH}&first=24`;

test.use({ viewport: { width: NARROW_WIDTH, height: VIEWPORT_HEIGHT } });

test.beforeEach(async ({ signIn }) => {
  await signIn();
});

const menu = (page: Page) => page.getByRole("dialog", { name: "メニュー" });

/**
 * その画面が、URL だけでなく見た目でも出ていることを確かめる。
 *
 * @param page - ページ
 * @param screen - 出ているはずの画面
 */
async function expectScreen(page: Page, { path, title }: Screen): Promise<void> {
  await expect(page).toHaveURL(path);
  await expect(page.getByRole("heading", { level: 1 }).filter({ visible: true })).toHaveText(title);
}

/**
 * 導線を押さずに、ルーターで画面を移る。
 *
 * @param page - ページ
 * @param how - 移り方
 * @param path - 行き先
 */
async function navigate(page: Page, how: "push" | "replace", path: string): Promise<void> {
  // 最初の描画を終えるまで、ルーターは操作を受け取れない。終えると、履歴に自分の印を書く。
  await page.waitForFunction(() => window.history.state?.["__NA"] === true);
  await page.evaluate(
    ([method, to]) => {
      Reflect.get(window, "next").router[method](to);
    },
    [how, path] as const,
  );
}

/**
 * ルーターで画面を移り、着くまで待つ。
 *
 * @param page - ページ
 * @param screen - 行き先
 */
async function visit(page: Page, screen: Screen): Promise<void> {
  await navigate(page, "push", screen.path);
  await expectScreen(page, screen);
}

/**
 * ルーターが、描き直した画面を履歴に書くまで待つ。
 *
 * @param page - ページ
 * @param trigger - 描き直しを起こす操作
 */
async function untilRouterWrites(page: Page, trigger: () => Promise<void>): Promise<void> {
  await page.evaluate(() => {
    const { pushState, replaceState } = window.history;
    const treeKey = "__PRIVATE_NEXTJS_INTERNALS_TREE";
    const written = new Promise<void>((resolve) => {
      const watch =
        (original: typeof pushState): typeof pushState =>
        (state, ...rest) => {
          // 画面が URL だけを書き換えるときは、いまの state をそのまま渡す。ルーターは描き直すたびに
          // 木を作り直して渡し、面の名札も消す。
          const isRewritten = state?.[treeKey] !== window.history.state?.[treeKey];
          original.call(window.history, state, ...rest);
          if (state?.["__NA"] === true && state.overlayHistory === undefined && isRewritten) {
            Object.assign(window.history, { pushState, replaceState });
            resolve();
          }
        };

      Object.assign(window.history, {
        pushState: watch(pushState),
        replaceState: watch(replaceState),
      });
    });

    Reflect.set(window, "routerWritten", written);
  });
  await trigger();
  await page.evaluate(() => Reflect.get(window, "routerWritten"));
}

/**
 * いまの画面を取り直し、描き直した画面が履歴に書かれるまで待つ。
 *
 * @param page - ページ
 */
async function refresh(page: Page): Promise<void> {
  await untilRouterWrites(page, () =>
    page.evaluate(() => Reflect.get(window, "next").router.refresh()),
  );
}

/**
 * 戻る操作を 1 回だけ行う。
 *
 * @param page - ページ
 */
async function back(page: Page): Promise<void> {
  await page.evaluate(() => window.history.back());
}

/**
 * メニューを開き、履歴に 1 件を持つまで待つ。
 *
 * @param page - ページ
 */
async function openMenu(page: Page): Promise<void> {
  await page.getByRole("button", { name: "メニューを開く" }).filter({ visible: true }).click();
  await expect(menu(page)).toBeVisible();
  await expect.poll(() => stepOf(page)).toBe(1);
}

/**
 * メニューを開き、Escape で閉じる。
 *
 * @param page - ページ
 */
async function openAndCloseMenu(page: Page): Promise<void> {
  await openMenu(page);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
}

/**
 * いま居る履歴の 1 件が、面のために積んだものかを読む。
 *
 * @param page - ページ
 * @returns 積んだ 1 件なら 1 以上、その手前なら 0、どちらでもなければ null
 */
function stepOf(page: Page): Promise<number | null> {
  return page.evaluate(() => window.history.state?.overlayHistory?.step ?? null);
}

/**
 * 商品の一覧が URL に残した、読み足した件数を読む。
 *
 * @param page - ページ
 * @returns 件数。残していなければ 0
 */
function loadedCount(page: Page): number {
  return Number(new URL(page.url()).searchParams.get("first"));
}

const isNextPage = (url: URL) => url.pathname === "/api/products";

/** 止めた、一覧の続きの取得。 */
type HeldNextPage = { readonly isRequested: () => boolean; readonly release: () => void };

/**
 * 一覧の続きの取得を止める。一覧を開く前に呼ぶ。
 *
 * @param page - ページ
 * @returns 止めた取得
 */
async function holdNextPage(page: Page): Promise<HeldNextPage> {
  const gate = Promise.withResolvers<void>();
  let isRequested = false;
  await page.route(isNextPage, async (route) => {
    isRequested = true;
    await gate.promise;
    await route.continue();
  });

  return { isRequested: () => isRequested, release: gate.resolve };
}

/**
 * 商品の一覧の末尾まで送って続きを取りに行かせ、先頭へ戻ってから応答を通す。
 *
 * @param page - ページ
 * @param next - 止めた取得
 * @param prepare - 応答を通す前に行う操作
 * @returns 読み足した後の件数
 */
async function readMore(
  page: Page,
  next: HeldNextPage,
  prepare?: () => Promise<void>,
): Promise<number> {
  const before = loadedCount(page);
  const { nextCursor } = await (await page.request.get(FIRST_PAGE)).json();
  expect(nextCursor, "選んだ一覧に続きがありません。続きのある条件を選び直してください").toEqual(
    expect.any(String),
  );

  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(next.isRequested(), "続きがあるのに、末尾まで送っても取りに行きません").toBe(true);
  }).toPass();
  await page.evaluate(() => window.scrollTo(0, 0));
  await prepare?.();
  next.release();
  await expect.poll(() => loadedCount(page)).toBeGreaterThan(before);

  return loadedCount(page);
}

/**
 * 一覧を開き、続きの取得を面が開くまで止めて、積んだ 1 件の URL にだけ件数を書かせる。
 *
 * @param page - ページ
 * @returns 読み足した後の件数
 */
async function readMoreUnderMenu(page: Page): Promise<number> {
  const next = await holdNextPage(page);
  await page.goto(LIST);
  const count = await readMore(page, next, () => openMenu(page));
  expect(await stepOf(page)).toBe(1);

  return count;
}

test("被せた面の中の導線が、その画面へ移る", async ({ page }) => {
  await page.goto(ORIGIN.path);
  await openMenu(page);
  const opened = await page.evaluate(() => window.history.length);

  await page.getByRole("link", { name: MYPAGE.title }).click();

  await expectScreen(page, MYPAGE);
  await expect(menu(page)).toBeHidden();
  // 開いたときに積んだ 1 件を、移った先で置き換える。
  expect(await page.evaluate(() => window.history.length)).toBe(opened);
});

test("移ったあとの戻る操作が、面を開く前の画面へ帰る", async ({ page }) => {
  await page.goto(ORIGIN.path);
  await openMenu(page);
  await page.getByRole("link", { name: MYPAGE.title }).click();
  await expectScreen(page, MYPAGE);

  // 1 回で帰ること自体が判定である。面が積んだ 1 件が残っていると、ここが同じ URL の
  // 何も起きない 1 回になり、元の画面へは 2 回目でしか帰れない。
  await back(page);

  await expectScreen(page, ORIGIN);
});

for (const { label, hasNavigation } of [
  { label: "Navigation API のあるブラウザー", hasNavigation: true },
  { label: "Navigation API の無いブラウザー", hasNavigation: false },
]) {
  test.describe(label, () => {
    test.beforeEach(async ({ page }) => {
      if (hasNavigation) return;

      await page.addInitScript(() =>
        Object.defineProperty(window, "navigation", { configurable: true, value: undefined }),
      );
      await page.goto(ORIGIN.path);
      // 消せていないまま流すと、上の組と同じものを見て通ってしまう。
      expect(await page.evaluate(() => Reflect.get(window, "navigation") === undefined)).toBe(true);
    });

    test("開いて閉じた画面へ来直して開いても、戻る操作は面だけを閉じ、次の 1 回で前の画面へ着く", async ({
      page,
    }) => {
      await page.goto(ORIGIN.path);
      await visit(page, MYPAGE);
      await openAndCloseMenu(page);
      await visit(page, COUPONS);
      await visit(page, MYPAGE);
      await openMenu(page);

      await back(page);
      await expect(menu(page)).toBeHidden();
      await expectScreen(page, MYPAGE);

      await back(page);
      await expectScreen(page, COUPONS);
    });

    test("取り直しと往復をはさんで何度開閉しても、戻る 1 回で前の画面へ着く", async ({ page }) => {
      await page.goto(ORIGIN.path);
      await visit(page, MYPAGE);

      for (let round = 0; round < 2; round += 1) {
        await openAndCloseMenu(page);
        await refresh(page);
        await visit(page, COUPONS);
        await back(page);
        await expectScreen(page, MYPAGE);
      }
      await openAndCloseMenu(page);

      await back(page);
      await expectScreen(page, ORIGIN);
    });
  });
}

test("メニューでいま居る画面の導線を押すと、面が閉じて先頭に戻り、戻る 1 回で前の画面へ着く", async ({
  page,
}) => {
  await page.goto(ORIGIN.path);
  await visit(page, MYPAGE);
  await page.setViewportSize({ width: NARROW_WIDTH, height: 320 });
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  }).toPass();
  await openMenu(page);

  await untilRouterWrites(page, () => menu(page).getByRole("link", { name: MYPAGE.title }).click());

  await expect(menu(page)).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await back(page);
  await expectScreen(page, ORIGIN);
});

test("検索条件だけが変わる移動でも、開いている面を閉じる", async ({ page }) => {
  await page.goto(ORIGIN.path);
  await visit(page, MYPAGE);
  await openMenu(page);

  await navigate(page, "push", `${MYPAGE.path}?from=menu`);
  await expect(page).toHaveURL(`${MYPAGE.path}?from=menu`);
  await expect(menu(page)).toBeHidden();

  await back(page);
  await expectScreen(page, MYPAGE);
  await expect(menu(page)).toBeHidden();

  await back(page);
  await expectScreen(page, ORIGIN);
});

test("タブで最初に開いた画面では、閉じた後の戻る操作は 1 回だけ何も起こさず、画面は残る", async ({
  page,
  context,
  baseURL,
}) => {
  // 新しいタブは空の文書から始まり、それが履歴に残るブラウザーがある。別のタブに開かせると残らない。
  await page.goto(ORIGIN.path);
  const opened = context.waitForEvent("page");
  await page.evaluate((url) => {
    window.open(url);
  }, new URL(MYPAGE.path, baseURL).href);
  const first = await opened;
  await expectScreen(first, MYPAGE);
  expect(await first.evaluate(() => window.history.length)).toBe(1);
  await openAndCloseMenu(first);

  await back(first);

  await expect.poll(() => stepOf(first)).toBe(0);
  await expectScreen(first, MYPAGE);
});

test("移動の応答を待つ間に面を開いても、その画面へ着き、面は閉じる", async ({ page }) => {
  await page.goto(ORIGIN.path);
  // 移る元の導線が見えただけで先に取りに行くので、移る元を開く前から止める。
  const held = await holdScreen(page, COUPONS);
  await visit(page, MYPAGE);

  await navigate(page, "push", COUPONS.path);
  await held.arrived;
  await openMenu(page);
  await held.release();

  await expectScreen(page, COUPONS);
  await expect(menu(page)).toBeHidden();
  await back(page);
  await expectScreen(page, MYPAGE);
});

test("移動の応答を待つ間に一覧を読み足して URL が書き換わっても、その画面へ着く", async ({
  page,
}) => {
  await page.goto(ORIGIN.path);
  const held = await holdScreen(page, COUPONS);
  const next = await holdNextPage(page);
  await navigate(page, "push", LIST);
  await expect(page).toHaveURL(LIST);

  await navigate(page, "push", COUPONS.path);
  await held.arrived;
  const count = await readMore(page, next);
  await held.release();

  await expectScreen(page, COUPONS);
  await back(page);
  await expect.poll(() => loadedCount(page)).toBeGreaterThanOrEqual(count);
  expect(new URL(page.url()).pathname).toBe("/products");
});

test.describe("面を開いている間に読み足した件数", () => {
  test("戻る操作で面を閉じても、URL に残る", async ({ page }) => {
    const count = await readMoreUnderMenu(page);

    await back(page);

    await expect(menu(page)).toBeHidden();
    await expect.poll(() => stepOf(page)).toBe(0);
    expect(loadedCount(page)).toBeGreaterThanOrEqual(count);
  });

  test("面の導線で移り、移った先を読み込み直してから戻っても、URL に残る", async ({ page }) => {
    const count = await readMoreUnderMenu(page);
    await page.getByRole("link", { name: MYPAGE.title }).click();
    await expectScreen(page, MYPAGE);
    // 読み込み直さないと、隠れて残っていた一覧が自分で URL を書き直し、合わせなくても通る。
    // ルーターの印は読み込み直しても残る。先に外し、付け直されるのを、動き始めた合図にする。
    await page.evaluate(() => {
      const state = { ...window.history.state, __NA: undefined };
      History.prototype.replaceState.call(window.history, state, "");
    });
    await page.reload();
    await expectScreen(page, MYPAGE);
    await page.waitForFunction(() => window.history.state?.["__NA"] === true);
    // 戻った一覧がまた読み足すと、合わせなくても件数が届く。応答を返さずに止める。
    await page.route(isNextPage, () => {});

    await back(page);

    await expect.poll(() => new URL(page.url()).pathname).toBe("/products");
    await expect.poll(() => loadedCount(page)).toBeGreaterThanOrEqual(count);
  });

  test("書いた URL と同じ URL へルーターが移ったら、面が閉じる", async ({ page }) => {
    await readMoreUnderMenu(page);
    const { pathname, search } = new URL(page.url());

    await navigate(page, "push", `${pathname}${search}`);

    await expect(menu(page)).toBeHidden();
  });
});

test("読み足して面を開閉した一覧へ戻ってきても、戻る 1 回で前の画面へ着く", async ({ page }) => {
  await page.goto(ORIGIN.path);
  const next = await holdNextPage(page);
  await navigate(page, "push", LIST);
  await expect(page).toHaveURL(LIST);
  await readMore(page, next);
  await openAndCloseMenu(page);
  await visit(page, COUPONS);
  // 取り直すと、残していた一覧も捨てられる。戻った先でルーターが取りに行き、履歴の state を作り直す。
  await refresh(page);
  await untilRouterWrites(page, () => back(page));
  await expect.poll(() => new URL(page.url()).pathname).toBe("/products");
  await expect(
    page.getByRole("heading", { level: 1, name: COUPONS.title }).filter({ visible: true }),
  ).toHaveCount(0);

  await back(page);

  await expectScreen(page, ORIGIN);
});

test("商品を読み足してからカートの数量を変えても、戻る 1 回で引き出しだけが閉じ、読み足した件数が残る", async ({
  page,
}) => {
  await page.goto(ORIGIN.path);
  const next = await holdNextPage(page);
  await navigate(page, "push", LIST);
  await expect(page).toHaveURL(LIST);
  const opened = await readMore(page, next);
  const drawer = page.getByRole("dialog", { name: "カート" });
  await page
    .getByRole("button", { name: /^カート .+を開く$/ })
    .filter({ visible: true })
    .click();
  await expect(drawer).toBeVisible();
  await expect.poll(() => stepOf(page)).toBe(1);

  const increase = drawer.getByRole("button", { name: /を 1 つ増やす$/ }).first();
  const saved = page.waitForResponse(
    (response) => response.request().headers()["next-action"] !== undefined,
  );
  await untilRouterWrites(page, async () => {
    await increase.click();
    await saved;
  });
  await expect(increase).not.toHaveAttribute("aria-disabled", "true");
  await expect(drawer.getByRole("alert")).toHaveCount(0);
  await expect(drawer).toBeVisible();
  const count = Math.max(opened, loadedCount(page));

  await back(page);
  await expect(drawer).toBeHidden();
  // 読み足しが続いていれば、件数は増えることがある。
  await expect.poll(() => loadedCount(page)).toBeGreaterThanOrEqual(count);

  await back(page);
  await expectScreen(page, ORIGIN);
});

test("画面が自分で URL に条件を書いた後に、横に並ぶ導線でいま居る画面を開き直しても、履歴は増えない", async ({
  page,
}) => {
  await page.setViewportSize({ width: WIDE_WIDTH, height: VIEWPORT_HEIGHT });
  await page.goto(ORIGIN.path);
  await visit(page, MYPAGE);
  await page.evaluate(() => {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?first=48`);
  });
  await expect(page).toHaveURL(`${MYPAGE.path}?first=48`);
  const length = await page.evaluate(() => window.history.length);

  await untilRouterWrites(page, () =>
    page
      .getByRole("navigation", { name: "主要な導線" })
      .getByRole("link", { name: MYPAGE.title })
      .click(),
  );

  await expect(page).toHaveURL(MYPAGE.path);
  expect(await page.evaluate(() => window.history.length)).toBe(length);
  await back(page);
  await expectScreen(page, ORIGIN);
});

test("購入履歴を読み足してから横に並ぶ導線で開き直すと、最初の件数に戻って先頭に着く", async ({
  page,
}) => {
  const entries = page.locator('main a[href^="/purchases/"]').filter({ visible: true });
  let gate = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname === "/api/purchases",
    async (route) => {
      await gate.promise;
      await route.continue();
    },
  );
  await page.setViewportSize({ width: WIDE_WIDTH, height: VIEWPORT_HEIGHT });
  await page.goto(ORIGIN.path);
  await navigate(page, "push", "/purchases");
  await expect(entries.first()).toBeVisible();
  const opened = await entries.count();
  gate.resolve();
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await entries.count()).toBeGreaterThan(opened);
  }).toPass();
  // 開き直した一覧が、続きをすぐ読み足すと、最初の件数に戻ったことを見られない。
  gate = Promise.withResolvers<void>();

  await page
    .getByRole("navigation", { name: "主要な導線" })
    .getByRole("link", { name: "購入履歴" })
    .click();

  await expect(entries).toHaveCount(opened);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  gate.resolve();
  await back(page);
  await expectScreen(page, ORIGIN);
});

test("読み足した購入履歴は、離れて戻る操作で戻ると残り、導線で開くと最初の件数から始まる", async ({
  page,
}) => {
  const entries = page.locator('main a[href^="/purchases/"]').filter({ visible: true });
  let gate = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname === "/api/purchases",
    async (route) => {
      await gate.promise;
      await route.continue();
    },
  );
  await page.setViewportSize({ width: WIDE_WIDTH, height: VIEWPORT_HEIGHT });
  await page.goto(ORIGIN.path);
  await navigate(page, "push", "/purchases");
  await expect(entries.first()).toBeVisible();
  const opened = await entries.count();
  gate.resolve();
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await entries.count()).toBeGreaterThan(opened);
  }).toPass();
  gate = Promise.withResolvers<void>();

  await visit(page, MYPAGE);
  await back(page);
  await expect.poll(() => entries.count()).toBeGreaterThan(opened);

  await visit(page, MYPAGE);
  await page
    .getByRole("navigation", { name: "主要な導線" })
    .getByRole("link", { name: "購入履歴" })
    .click();
  await expect(page).toHaveURL("/purchases");
  await expect(entries).toHaveCount(opened);
  gate.resolve();
});

test("件数の付いた URL で開いた商品の一覧を、横に並ぶ導線で開き直しても、履歴は増えない", async ({
  page,
}) => {
  await page.setViewportSize({ width: WIDE_WIDTH, height: VIEWPORT_HEIGHT });
  await page.goto(ORIGIN.path);
  await navigate(page, "push", "/products?first=48");
  await expect(page).toHaveURL("/products?first=48");
  await expect(page.locator('main a[href^="/products/"]').first()).toBeVisible();
  const length = await page.evaluate(() => window.history.length);

  await untilRouterWrites(page, () =>
    page
      .getByRole("navigation", { name: "主要な導線" })
      .getByRole("link", { name: "商品" })
      .click(),
  );

  await expect(page).toHaveURL("/products");
  expect(await page.evaluate(() => window.history.length)).toBe(length);
  await back(page);
  await expectScreen(page, ORIGIN);
});

test("いま居る画面を開き直しても、まだ送っていない入力は残る", async ({ page }) => {
  await page.setViewportSize({ width: WIDE_WIDTH, height: VIEWPORT_HEIGHT });
  await page.goto("/products");
  const keyword = page
    .getByRole("searchbox", { name: "商品名・説明で探す" })
    .filter({ visible: true });
  await keyword.fill("机");

  await untilRouterWrites(page, () =>
    page
      .getByRole("navigation", { name: "主要な導線" })
      .getByRole("link", { name: "商品" })
      .click(),
  );

  await expect(keyword).toHaveValue("机");
});

test("管理画面の一覧でいま居る画面の導線を押すと、面が閉じて先頭に戻る", async ({
  page,
  signIn,
}) => {
  await signIn("admin");
  await page.setViewportSize({ width: NARROW_WIDTH, height: 320 });
  await page.goto("/admin/users");
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  }).toPass();
  await openMenu(page);

  await untilRouterWrites(page, () => menu(page).getByRole("link", { name: "利用者一覧" }).click());

  await expect(menu(page)).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page).toHaveURL("/admin/users");
});

test("カートの引き出しから開いた「カートを空にする」の確認は、戻る 1 回で確認だけが閉じる", async ({
  page,
}) => {
  const drawer = page.getByRole("dialog", { name: "カート" });
  const confirmation = page.getByRole("alertdialog");
  await page.goto(MYPAGE.path);
  await page
    .getByRole("button", { name: /^カート .+を開く$/ })
    .filter({ visible: true })
    .click();
  await expect(drawer).toBeVisible();
  const clear = drawer.getByRole("button", { name: "カートを空にする" });
  await clear.click();
  await expect(confirmation).toBeVisible();

  await back(page);

  await expect(confirmation).toBeHidden();
  await expect(drawer).toBeVisible();
  await expect(clear).toBeFocused();
  await expect(page).toHaveURL(MYPAGE.path);
  await expect(page.locator("h1").filter({ visible: true })).toHaveText(MYPAGE.title);
});

test("カートの引き出しから開いた「カートを空にする」の確認の文を押しても、どちらも閉じない", async ({
  page,
}) => {
  // 確認が開いている間、引き出しは支援技術から隠れる。
  const drawer = page.getByRole("dialog", { name: "カート", includeHidden: true });
  const confirmation = page.getByRole("alertdialog");
  await page.goto(MYPAGE.path);
  await page
    .getByRole("button", { name: /^カート .+を開く$/ })
    .filter({ visible: true })
    .click();
  await drawer.getByRole("button", { name: "カートを空にする" }).click();
  await expect(confirmation).toBeVisible();

  await confirmation.getByText("入っている商品をすべて取り除きます。").click();

  await expect(confirmation).toHaveAttribute("data-state", "open");
  // 閉じる動きの間も見えているので、見えるかどうかでは分からない。
  await expect(drawer).toHaveAttribute("data-state", "open");
});

test("カートの引き出しでいま開いている商品の名前を押すと、引き出しが閉じて先頭に戻る", async ({
  page,
}) => {
  const drawer = page.getByRole("dialog", { name: "カート" });
  const product = drawer.locator('a[href^="/products/"]').first();
  const openDrawer = async () => {
    await page
      .getByRole("button", { name: /^カート .+を開く$/ })
      .filter({ visible: true })
      .click();
    await expect(drawer).toBeVisible();
    await expect.poll(() => stepOf(page)).toBe(1);
  };
  await page.setViewportSize({ width: NARROW_WIDTH, height: 480 });
  await page.goto(ORIGIN.path);
  await navigate(page, "push", LIST);
  await expect(page).toHaveURL(LIST);
  await openDrawer();
  const path = (await product.getAttribute("href")) as string;
  await product.click();
  await expect(page).toHaveURL(path);
  await expect(drawer).toBeHidden();
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  }).toPass();
  // 普段の閉じ方では、開く前の位置に戻る。
  await openDrawer();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await openDrawer();

  await untilRouterWrites(page, () => product.click());

  await expect(drawer).toBeHidden();
  // 位置を戻す処理は、次の描画の前に行われる。
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page).toHaveURL(path);
});

test("カートの引き出しを読み込む間に押してから移ると、読み終えても移った先で開かない", async ({
  page,
}) => {
  await page.setViewportSize({ width: WIDE_WIDTH, height: VIEWPORT_HEIGHT });
  await page.goto(MYPAGE.path);
  await expectScreen(page, MYPAGE);
  await page.waitForLoadState("networkidle");
  // 移る先が要る部品を読み終えておく。先読みが下で止まると、移る操作も終わらない。見出しは部品を
  // 待たずに出ることがあるので、部品が要る一覧まで待つ。
  await visit(page, COUPONS);
  await expect(page.getByRole("list", { name: "保有クーポンの一覧" })).toBeVisible();
  await visit(page, MYPAGE);

  const gate = Promise.withResolvers<void>();
  let isHolding = true;
  let heldCount = 0;
  await page.route("**/_next/static/chunks/**", async (route) => {
    if (isHolding) {
      heldCount += 1;
      await gate.promise;
    }
    await route.continue();
  });
  await page.setViewportSize({ width: NARROW_WIDTH, height: VIEWPORT_HEIGHT });
  // 止めた読み込みが無ければ、待つ間に押したことにならない。
  await expect.poll(() => heldCount).toBeGreaterThan(0);

  const entry = page.getByRole("button", { name: /^カート.*開く$/ }).filter({ visible: true });
  // 引き出しを読み終えた入口だけが、dialog を開くと名乗る。
  await expect(entry).not.toHaveAttribute("aria-haspopup", "dialog");
  await entry.click();
  await expect.poll(() => stepOf(page)).toBe(1);
  await expect(page.getByRole("dialog", { name: "カート" })).toHaveCount(0);
  // 移った先の画面が要る読み込みまでは止めない。
  isHolding = false;
  await visit(page, COUPONS);
  // 止めた数には、ほかの画面の先読みも入る。引き出しが読み終わっていないことは、ここで見る。
  await expect(entry).not.toHaveAttribute("aria-haspopup", "dialog");
  gate.resolve();

  await expect(
    page.getByRole("button", { name: /^カート.*開く$/ }).filter({ visible: true }),
  ).toHaveAttribute("aria-haspopup", "dialog");
  await expect(page.getByRole("dialog", { name: "カート" })).toBeHidden();
  await expectScreen(page, COUPONS);
});

/**
 * 文書に約束の無い、ルーターの動き。
 *
 * @remarks
 * 面と履歴の合わせ方は、この動きに頼っています。Next.js の版を上げてここが落ちたら、
 * `src/components/design-system/overlay/overlay-history-store.ts` を見直してください。
 */
test.describe("ルーターが履歴の state を書く動き", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const writes: string[] = [];

      Reflect.set(window, "routerWrites", writes);
      for (const method of ["pushState", "replaceState"] as const) {
        const original = window.history[method];

        window.history[method] = function record(state, ...rest) {
          if (state?.["__NA"] === true) {
            writes.push(state.overlayHistory === undefined ? "名札なし" : "名札あり");
          }
          original.call(this, state, ...rest);
        };
      }
    });
    await page.goto(ORIGIN.path);
    await visit(page, MYPAGE);
    await openAndCloseMenu(page);
    await page.evaluate(() => Reflect.get(window, "routerWrites").splice(0));
  });

  const writesOf = (page: Page) =>
    page.evaluate((): string[] => Reflect.get(window, "routerWrites"));

  for (const { name, move } of [
    { name: "push", move: (page: Page) => navigate(page, "push", COUPONS.path) },
    { name: "replace", move: (page: Page) => navigate(page, "replace", COUPONS.path) },
    { name: "refresh", move: refresh },
  ]) {
    test(`${name} は、面の名札を消した state を書く`, async ({ page }) => {
      await move(page);

      await expect.poll(() => writesOf(page)).toContain("名札なし");
    });
  }

  test("戻る操作と進む操作は、面の名札を残す", async ({ page }) => {
    await visit(page, COUPONS);

    await back(page);
    await expectScreen(page, MYPAGE);
    expect(await stepOf(page)).toBe(1);

    await back(page);
    await expectScreen(page, ORIGIN);
    await page.evaluate(() => window.history.forward());
    await expectScreen(page, MYPAGE);
    expect(await stepOf(page)).toBe(0);
  });
});

/**
 * その画面へ移る要求を、指示するまで止める。
 *
 * @param page - ページ
 * @param screen - 止める画面
 * @returns 要求が届くのを待つ約束と、進める関数
 */
async function holdScreen(
  page: Page,
  { path }: Screen,
): Promise<{ readonly arrived: Promise<void>; readonly release: () => Promise<void> }> {
  const arrival = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();

  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().headers()["next-router-prefetch"] === undefined) arrival.resolve();
      await gate.promise;
      await route.continue();
    },
  );

  return {
    arrived: arrival.promise,
    release: async () => {
      gate.resolve();
    },
  };
}
