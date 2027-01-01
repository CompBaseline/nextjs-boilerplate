import type { BrowserContext, Page } from "@playwright/test";

import {
  SCREEN_VIEWER_AS_HEADER,
  SCREEN_VIEWER_HEADER,
  SCREEN_VIEWER_VALID_FOR_HEADER,
} from "@/model/viewer";

import { changeNotice, comeBack, FILLED_REGION, REGION, VIEWER_CHANGED } from "../lib/test";
import {
  BULK_ISSUE_SCREEN,
  cookieOf,
  expect,
  holdChecks,
  holdSubmission,
  issue,
  noticeOf,
  openConfirmed,
  pauseClock,
  RESET_RETRIES,
  test,
  visibleButton,
  watchShown,
} from "./test";

const WHO_PATH = "/api/submissions/who";
const WHO = `**${WHO_PATH}`;
const SHOWN_PATH = "/api/submissions/shown";
const SIGNED_OUT = "ログインしていません。";
const UNCONFIRMED = "ログインしている人を確かめられませんでした。";
const PROFILE_PATH = "/mypage/edit";
const TYPED = "開いた人の書きかけ";
/** いま表に出ている画面の、中身を持つ区画。隠れているだけの区画も含み、裏に残った画面の区画は含まない。 */
const FRONT_FILLED_REGION = `main ${FILLED_REGION}:not([style*="display: none"], [style*="display: none"] *)`;

const addressField = (page: Page) => page.getByRole("textbox", { name: "丁目・番地" });

const adminLink = (page: Page) => page.locator(`header ${REGION} a[href="/admin/products"]`);

const cartOpener = (page: Page) => page.locator(`header ${REGION} button`);

const typedValues = (page: Page) =>
  page.evaluate(
    (typed) =>
      [...document.querySelectorAll("input, textarea")].filter(
        (field) =>
          (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
          field.value.includes(typed),
      ).length,
    TYPED,
  );

async function openTyped(page: Page): Promise<void> {
  await page.goto(PROFILE_PATH);
  await expect(page.locator(`main ${FILLED_REGION}`)).toHaveCount(1);
  await expect(async () => {
    await addressField(page).fill(TYPED);
    await comeBack(page);
    await expect(addressField(page)).toHaveValue(TYPED, { timeout: 1_000 });
  }).toPass();
}

const IN_VIEW = "test:in-view";

/**
 * 要素が見えた知らせを、試験から起こせるページを開く。ブラウザからの知らせは届かない。知らせた後に見張り始めた所へも届く。
 *
 * @param context - ブラウザの文脈
 * @param path - 開く画面
 * @returns 開いたページ
 */
async function openWatched(context: BrowserContext, path: string): Promise<Page> {
  const page = await context.newPage();
  await page.addInitScript((type) => {
    const told = new WeakSet<EventTarget>();
    document.addEventListener(type, ({ target }) => target !== null && told.add(target), true);

    window.IntersectionObserver = new Proxy(IntersectionObserver, {
      construct(
        Native,
        [notify, options]: [IntersectionObserverCallback, IntersectionObserverInit?],
      ) {
        const observer = new Native(() => undefined, options);
        const stops = new AbortController();
        observer.disconnect = () => stops.abort();
        observer.observe = (target) => {
          const rect = new DOMRectReadOnly(0, 0, 1, 1);
          const entry = {
            boundingClientRect: rect,
            intersectionRatio: 1,
            intersectionRect: rect,
            isIntersecting: true,
            rootBounds: null,
            target,
            time: 0,
          };
          const tell = () => {
            if (!stops.signal.aborted) notify([entry], observer);
          };
          target.addEventListener(type, tell, { signal: stops.signal });
          if (told.has(target)) queueMicrotask(tell);
        };

        return observer;
      },
    });
  }, IN_VIEW);
  await page.goto(path);

  return page;
}

/** その文を出している要素を見張っている所へ、見えたと知らせる。 */
async function bringIntoView(page: Page, text: string | RegExp): Promise<void> {
  await page.getByText(text).evaluateAll((elements, type) => {
    for (const element of elements) element.dispatchEvent(new Event(type));
  }, IN_VIEW);
}

for (const { how, keepsMark } of [
  { how: "ログインし直して", keepsMark: false },
  { how: "サーバーの側で", keepsMark: true },
]) {
  test(`${how}別の人に替わると、前の中身が画面から無くなり、案内を 1 つ出し、どちらの人としても書き込まない`, async ({
    page,
    backend,
    replaceSession,
    signInAs,
    subject,
  }) => {
    const other = `${subject}-other`;
    await signInAs("user");
    await openTyped(page);
    expect(await typedValues(page)).toBe(1);

    await (keepsMark ? replaceSession("user", other) : signInAs("user", other));
    await comeBack(page);

    await expect(changeNotice(page, VIEWER_CHANGED)).toHaveCount(1);
    await expect(page.locator(FILLED_REGION)).toHaveCount(0);
    expect(await typedValues(page)).toBe(0);
    await expect(visibleButton(page, "読み込み直す")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "プロフィール編集" })).toBeVisible();
    expect((await backend.report()).written).toEqual([]);
    expect((await backend.report(other)).written).toEqual([]);
  });
}

test("同じ人がログインし直しても、確かめる間だけ隠れ、書きかけが残り、そのまま送れる", async ({
  page,
  backend,
  signInAs,
}) => {
  await signInAs("user");
  await openTyped(page);
  await addressField(page).focus();
  const checks = await holdChecks(page);
  await pauseClock(page);

  try {
    await signInAs("user");
    await comeBack(page);
    await expect.poll(checks.count).toBeGreaterThan(0);
    await expect(addressField(page)).toBeHidden();
    // アプリは、答えを 5 秒待つ。その手前までは、書きかけを捨てない。
    await page.clock.runFor(4_000);
    expect(await typedValues(page)).toBe(1);
    await checks.release();
    await expect(addressField(page)).toBeVisible();
  } finally {
    await checks.release();
    await page.clock.resume();
  }

  await expect(addressField(page)).toHaveValue(TYPED);
  await expect(addressField(page)).toBeFocused();
  await expect(changeNotice(page, VIEWER_CHANGED)).toHaveCount(0);
  await page.getByRole("textbox", { name: "名字" }).fill("山田");
  await page.getByRole("textbox", { name: "名前" }).fill("太郎");
  await visibleButton(page, "保存する").click();
  await expect
    .poll(async () => (await backend.report()).written)
    .toEqual([expect.stringMatching(/^PUT \/v1\/users\//)]);
});

test("開いた確認のダイアログは、確かめる間だけ隠れ、同じ人なら開いたまま戻る", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await page.goto("/cart");
  const dialog = page.getByRole("alertdialog");
  await expect(async () => {
    if (!(await dialog.isVisible())) await visibleButton(page, "カートを空にする").first().click();
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass();
  const checks = await holdChecks(page);
  await pauseClock(page);

  try {
    await signInAs("user");
    await comeBack(page);
    await expect.poll(checks.count).toBeGreaterThan(0);
    await expect(dialog).toBeHidden();
    await checks.release();
    await expect(dialog).toBeVisible();
  } finally {
    await checks.release();
    await page.clock.resume();
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("別の人に替わると、開いた確認のダイアログも一緒に無くなる", async ({
  page,
  signInAs,
  subject,
}) => {
  await signInAs("user");
  await page.goto("/cart");
  const dialog = page.locator('[role="alertdialog"]');
  await expect(async () => {
    if (!(await dialog.isVisible())) await visibleButton(page, "カートを空にする").first().click();
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass();

  await signInAs("user", `${subject}-other`);
  await comeBack(page);

  await expect(changeNotice(page, VIEWER_CHANGED)).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test("ログアウトすると、中身が無くなり、ログインの画面への案内を出す", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await openTyped(page);

  await page.request.post("/api/auth/logout", { maxRedirects: 0 });
  await comeBack(page);

  await expect(changeNotice(page, SIGNED_OUT)).toHaveCount(1);
  await expect(page.locator(FILLED_REGION)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "ログインする" })).toHaveAttribute(
    "href",
    `/login?returnUrl=${encodeURIComponent(PROFILE_PATH)}`,
  );
});

test("登録の途中でログアウトすると、入力が無くなり、ログインの画面への案内を出す", async ({
  page,
  signInToRegister,
}) => {
  await signInToRegister();
  await page.goto("/onboarding");
  await expect(page.locator(`main ${FILLED_REGION}`)).toHaveCount(1);

  await page.request.post("/api/auth/logout", { maxRedirects: 0 });
  await comeBack(page);

  await expect(changeNotice(page, SIGNED_OUT)).toHaveCount(1);
  await expect(page.locator(FILLED_REGION)).toHaveCount(0);
});

/** 止めてから渡した答えに付ける印。 */
const HELD_HEADER = "x-test-held";

/**
 * 見ている人を確かめる通信を、アプリが打ち切っても続けさせる。
 *
 * @remarks
 * 打ち切られた通信の答えは、アプリに届かない。届いた古い答えに従わないことは、続けさせないと確かめられない。
 *
 * 画面の時計を差し替える前に呼ぶ。差し替えた後だと、数が進まない。
 *
 * @param page - 確かめる画面を開いたページ
 * @returns 止めてから渡した答えのうち、アプリに渡ってから 2 回描かれた数を読む関数。従わなかった答えも数える
 */
async function keepChecksAlive(page: Page): Promise<() => Promise<number>> {
  const handled = await page.evaluateHandle(
    ({ path, mark }) => {
      const record = { count: 0 };
      const send = window.fetch.bind(window);
      const onFrame = window.requestAnimationFrame.bind(window);
      window.fetch = async (input, init) => {
        const { pathname } = new URL(input instanceof Request ? input.url : input, location.href);
        if (pathname !== path) return send(input, init);

        const response = await send(input, { ...init, signal: null });
        if (!response.headers.has(mark)) return response;
        // 答えに従って描き直すなら、次に描くまでに済む。
        onFrame(() =>
          onFrame(() => {
            record.count += 1;
          }),
        );

        return response;
      };

      return record;
    },
    { path: WHO_PATH, mark: HELD_HEADER },
  );

  return () => handled.evaluate(({ count }) => count);
}

test("確かめている間にもう一度人が替わると、前の答えが後から届いても中身を戻さない", async ({
  page,
  signInAs,
  subject,
}) => {
  await signInAs("user");
  await openTyped(page);
  const countHandled = await keepChecksAlive(page);
  const answers: { readonly status: number; readonly deliver: () => Promise<void> }[] = [];
  let isHolding = true;
  await page.route(WHO, async (route) => {
    if (!isHolding) return route.fallback();
    const response = await route.fetch({ maxRetries: RESET_RETRIES });
    if (!isHolding) return route.fulfill({ response });
    const headers = { ...response.headers(), [HELD_HEADER]: "1" };
    answers.push({
      status: response.status(),
      deliver: () => route.fulfill({ response, headers }),
    });
  });
  const sameAnswers = () => answers.filter(({ status }) => status === 204);
  const otherAnswers = () => answers.filter(({ status }) => status === 412);
  await pauseClock(page);

  try {
    await signInAs("user");
    await comeBack(page);
    await expect.poll(() => sameAnswers().length).toBeGreaterThan(0);
    await signInAs("user", `${subject}-other`);
    await comeBack(page);
    await expect.poll(() => otherAnswers().length).toBeGreaterThan(0);
    await expect(addressField(page)).toBeHidden();
    expect(await typedValues(page)).toBe(1);
    const returned = await page.evaluateHandle((filled) => {
      const record = { isSeen: false };
      new MutationObserver(() => {
        const regions = [...document.querySelectorAll(filled)];
        if (regions.some((region) => getComputedStyle(region).visibility === "visible")) {
          record.isSeen = true;
        }
      }).observe(document.body, { attributes: true, childList: true, subtree: true });

      return record;
    }, FILLED_REGION);

    const former = sameAnswers();
    await Promise.all(former.map(({ deliver }) => deliver()));
    await expect.poll(countHandled).toBe(former.length);
    await expect(addressField(page)).toBeHidden();
    expect(await typedValues(page)).toBe(1);

    isHolding = false;
    const rest = answers.filter((answer) => !former.includes(answer));
    await Promise.all(rest.map(({ deliver }) => deliver()));
    await expect(changeNotice(page, VIEWER_CHANGED)).toBeVisible();
    await expect(page.locator(FILLED_REGION)).toHaveCount(0);

    await comeBack(page);
    await expect(page.locator(FILLED_REGION)).toHaveCount(0);
    expect(await returned.evaluate(({ isSeen }) => isSeen)).toBe(false);
  } finally {
    isHolding = false;
    await page.clock.resume();
  }
  expect(await typedValues(page)).toBe(0);
});

test("ログインの印が替わった後、答えが届かないままなら、中身を捨てて確かめられなかったと伝える", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await openTyped(page);
  const checks = await holdChecks(page);

  try {
    await signInAs("user");
    await comeBack(page);
    await expect.poll(checks.count).toBeGreaterThan(0);
    await expect(changeNotice(page, UNCONFIRMED)).toHaveCount(1);
    await expect(page.locator(FILLED_REGION)).toHaveCount(0);
  } finally {
    await checks.release();
  }
});

test("裏に残った画面の書きかけは、別の人に替わると無くなり、元の人が戻っても出ない", async ({
  page,
  signInAs,
  subject,
}) => {
  await signInAs("user");
  await openTyped(page);
  await page.locator('a[href="/products"]').filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/products$/);
  await expect(addressField(page)).toBeHidden();
  expect(await typedValues(page)).toBe(1);

  await signInAs("user", `${subject}-other`);
  await comeBack(page);
  await expect.poll(() => typedValues(page)).toBe(0);

  await signInAs("user");
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${PROFILE_PATH}$`));
  await comeBack(page);
  await expect(page.getByRole("heading", { level: 1, name: "プロフィール編集" })).toBeVisible();
  expect(await typedValues(page)).toBe(0);
});

test("外枠の管理への入口は、同じ人が管理者でなくなると消え、カートと画面の中身は残る", async ({
  page,
  signInAs,
}) => {
  await signInAs("admin");
  await openTyped(page);
  await expect(adminLink(page)).toHaveCount(1);
  await expect(cartOpener(page)).toHaveCount(1);

  await signInAs("user");
  await comeBack(page);

  await expect(adminLink(page)).toHaveCount(0);
  await expect(cartOpener(page)).toBeVisible();
  await expect(addressField(page)).toHaveValue(TYPED);
  await expect(page.locator(`main ${FILLED_REGION}`)).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 2, name: /^ログイン/ })).toHaveCount(0);
});

test("外枠のカートと管理への入口は、別の人に替わると無くなる", async ({
  page,
  signInAs,
  subject,
}) => {
  await signInAs("admin");
  await page.goto("/products");
  await expect(adminLink(page)).toHaveCount(1);
  await expect(cartOpener(page)).toHaveCount(1);

  await signInAs("admin", `${subject}-other`);
  await comeBack(page);

  await expect(changeNotice(page, VIEWER_CHANGED)).toHaveCount(1);
  await expect(page.locator(FILLED_REGION)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("ログインしていない人のカートは、ログインすると無くなる", async ({ page, signInAs }) => {
  await page.goto("/cart");
  await expect(page.locator(`main ${FILLED_REGION}`)).toHaveCount(1);

  await signInAs("user");
  await comeBack(page);

  await expect(changeNotice(page, VIEWER_CHANGED)).toHaveCount(1);
  await expect(page.locator(FILLED_REGION)).toHaveCount(0);
});

test("外枠と本文は別々に確かめ、違う人のものと答えが出た側だけを捨てる", async ({
  page,
  replaceSession,
  signInAs,
  subject,
}) => {
  const menu = page.locator(`aside ${REGION} nav[aria-label="管理メニュー"]`);
  const asked: string[] = [];
  await page.route(WHO, async (route) => {
    const headers = route.request().headers();
    const viewer = String(headers[SCREEN_VIEWER_HEADER]);
    if (!asked.includes(viewer)) asked.push(viewer);
    await route.fulfill({
      status: viewer === asked[0] ? 204 : 412,
      headers: {
        [SCREEN_VIEWER_AS_HEADER]: String(headers[SCREEN_VIEWER_AS_HEADER]),
        [SCREEN_VIEWER_VALID_FOR_HEADER]: "60000",
      },
    });
  });
  await signInAs("admin");
  await page.goto("/admin/campaigns");
  await expect(page.locator(`main ${FILLED_REGION}`)).toHaveCount(1);
  await comeBack(page);
  await expect.poll(() => asked.length).toBe(1);

  await replaceSession("admin", `${subject}-other`);
  await menu.locator('a[href="/admin/shipments"]').click();
  await expect(page).toHaveURL(/\/admin\/shipments$/);

  await expect.poll(() => asked.length).toBe(2);
  await expect(changeNotice(page, VIEWER_CHANGED)).toHaveCount(1);
  await expect(page.locator(FRONT_FILLED_REGION)).toHaveCount(0);
  await expect(menu).toBeVisible();

  const behind = page.locator(`main ${FILLED_REGION}`);
  await expect(behind).toHaveCount(1);
  await expect(behind).toBeHidden();
  await expect(behind.getByRole("link", { includeHidden: true })).not.toHaveCount(0);
  await expect(behind.getByRole("link")).toHaveCount(0);
  await expect(behind.getByRole("button")).toHaveCount(0);
});

test("管理の画面を移ったとき、見出しは、パンくずの分だけ後から下がらない", async ({
  page,
  signInAs,
}) => {
  const title = "クーポン一括発行";
  await signInAs("admin");
  await page.goto("/admin/campaigns");
  await expect(page.locator(`main ${FILLED_REGION}`)).toHaveCount(1);
  await page.evaluate((name) => {
    const tops = new Set<number>();
    const record = () => {
      for (const heading of document.querySelectorAll("main h1")) {
        const { top, height } = heading.getBoundingClientRect();
        if (heading.textContent === name && height > 0) tops.add(Math.round(top + window.scrollY));
      }
      document.documentElement.dataset["headingTops"] = [...tops].join();
      requestAnimationFrame(record);
    };
    record();
  }, title);

  await page.locator('aside a[href="/admin/coupons/bulk-issue"]').click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.locator(FRONT_FILLED_REGION)).toHaveCount(2);
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );

  await expect(page.locator("html")).toHaveAttribute("data-heading-tops", /^\d+$/);
});

for (const { when, isDiscardedFirst } of [
  { when: "中身を捨てた後に成立しても", isDiscardedFirst: true },
  { when: "隠れている間に成立し、見せる前に中身を捨てても", isDiscardedFirst: false },
]) {
  test(`一括発行: ${when}、本人が次に開くと知らせ、それより前に開いた画面からは送らない`, async ({
    backend,
    context,
    signInAs,
    subject,
  }) => {
    const { noun, role, submit, succeeded } = BULK_ISSUE_SCREEN;
    await signInAs(role);
    const old = await context.newPage();
    await old.addInitScript(() => {
      Object.defineProperty(window, "cookieStore", {
        configurable: true,
        value: new EventTarget(),
      });
    });
    await openConfirmed(old, BULK_ISSUE_SCREEN.path);
    const sender = await openWatched(context, BULK_ISSUE_SCREEN.path);
    const reported: string[] = [];
    sender.on("request", (request) => {
      if (new URL(request.url()).pathname === SHOWN_PATH) reported.push(request.method());
    });
    const held = await holdSubmission(sender, BULK_ISSUE_SCREEN);
    await submit(sender);
    await expect(sender.getByRole("alertdialog")).toHaveCount(1);
    await held.reserve.release();
    await held.send.arrived;
    const cookies = await cookieOf(context);
    const checks = await holdChecks(sender);
    await pauseClock(sender);

    await signInAs(role, `${subject}-other`);
    await comeBack(sender);
    await expect(sender.getByRole("alertdialog")).toHaveCount(0);
    await expect.poll(checks.count).toBeGreaterThan(0);
    await expect(sender.locator('[role="alertdialog"]')).toBeAttached();
    if (isDiscardedFirst) {
      await checks.release();
      await expect(sender.locator(FILLED_REGION)).toHaveCount(0);
      await held.send.release(cookies);
    } else {
      // 確認が開いている間、見出しは読み上げから外れている。戻れば、成立を描いた後の effect まで済んでいる。
      const heading = sender.getByRole("heading", { level: 1, name: "クーポン一括発行" });
      await expect(heading).toHaveCount(0);
      await held.send.release(cookies);
      expect(
        await sender
          .getByText(succeeded)
          .first()
          .evaluate((title) => getComputedStyle(title).visibility),
      ).toBe("hidden");
      await expect(heading).toHaveCount(1);
      await bringIntoView(sender, succeeded);
      await sender.clock.runFor(1_000);
      await checks.release();
      await expect(sender.locator(FILLED_REGION)).toHaveCount(0);
    }
    await expect(changeNotice(sender, VIEWER_CHANGED)).toHaveCount(1);
    await sender.clock.resume();
    await expect.poll(async () => (await backend.report()).completed.length).toBe(1);

    await signInAs(role);
    const untilShown = await watchShown(context);
    const reopened = await openWatched(context, BULK_ISSUE_SCREEN.path);
    const completed = `前の${noun}は成立しています。`;
    await expect(noticeOf(reopened, completed)).toBeVisible();
    await bringIntoView(reopened, completed);
    await untilShown();

    await comeBack(old);
    await submit(old);
    await expect(noticeOf(old, `別の画面で${noun}が成立しています`)).toBeVisible();
    expect((await backend.report()).sent).toHaveLength(1);
    expect(reported).toEqual([]);
  });
}

for (const { where, reopens } of [
  { where: "確認の中", reopens: false },
  { where: "開き直した画面", reopens: true },
]) {
  test(`一括発行: ログインの状態が変わると、${where}の案内も、人ごとの内容と一緒に隠れ、同じ人なら戻る`, async ({
    page,
    backend,
    signInAs,
    subject,
  }) => {
    const { path, role } = BULK_ISSUE_SCREEN;
    const other = `${subject}-other`;
    await signInAs(role);
    await backend.plan({ refuse: 503 });
    await page.goto(path);
    await issue(page, "全員へ発行する", "食品");
    const unknown = noticeOf(page, "前の一括発行の結果を確認できていません。");
    await expect(unknown).toBeVisible({ timeout: 30_000 });
    if (reopens) await page.goto(path);
    const dialog = page.locator('[role="alertdialog"]');
    const terms = (reopens ? page : dialog)
      .locator('[role="alert"] dd')
      .filter({ hasText: "カテゴリ：食品" });
    await expect(terms).toBeVisible();
    await expect(dialog).toHaveCount(reopens ? 0 : 1);
    const { sent } = await backend.report();
    const checks = await holdChecks(page);
    await pauseClock(page);

    try {
      await signInAs(role);
      await comeBack(page);
      await expect.poll(checks.count).toBeGreaterThan(0);
      await expect(terms).toBeHidden();
      await expect(terms).toHaveCount(1);
      await checks.release();
      await expect(terms).toBeVisible();
    } finally {
      await checks.release();
      await page.clock.resume();
    }

    await signInAs(role, other);
    await comeBack(page);

    await expect(changeNotice(page, VIEWER_CHANGED)).toHaveCount(1);
    await expect(page.getByText("カテゴリ：食品")).toHaveCount(0);
    expect((await backend.report()).sent).toEqual(sent);
    expect((await backend.report(other)).sent).toEqual([]);
  });
}
