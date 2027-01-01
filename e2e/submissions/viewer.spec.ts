import type { Page, Request } from "@playwright/test";

import type { SessionRole } from "@/model/session";
import { SCREEN_VIEWER_HEADER, VIEWER_FIELD } from "@/model/viewer";

import { changeNotice, comeBack, FILLED_REGION, VIEWER_CHANGED } from "../lib/test";
import { HISTORY_PAGE_SIZE } from "./backend";
import {
  actConfirmed,
  expect,
  holdChecks,
  noticeOf,
  openConfirmed,
  pauseClock,
  test,
  visibleButton,
} from "./test";

const CHANGED = "ログインしている人が変わったため、送っていません。";
const CLIENT_SCRIPTS = "**/_next/static/chunks/**/*.js*";
const PRODUCT_ID = "0195f0c2-0000-7000-8000-000000000001";
const PRODUCT_PATH = `/products/${PRODUCT_ID}`;

const OTHER_PRODUCT_ID = "0195f0c2-0000-7000-8000-0000000000ff";

type WriteScreen = {
  readonly noun: string;
  readonly path: string;
  readonly role: SessionRole;
  readonly submit: (page: Page) => Promise<void>;
  /** ログインを入れ替える前に開いておく物があれば、開く。 */
  readonly open?: (page: Page) => Promise<void>;
  /** 送信が起こす書き込み。 */
  readonly write: RegExp;
  /** 断られても中身を外さず、理由だけを出すか。だれが見ても同じ中身の画面が使う。 */
  readonly keepsContent?: boolean;
};

const PROFILE_SCREEN: WriteScreen = {
  noun: "会員情報",
  path: "/mypage/edit",
  role: "user",
  submit: async (page) => {
    await page.getByRole("textbox", { name: "名字" }).fill("山田");
    await page.getByRole("textbox", { name: "名前" }).fill("太郎");
    await page.getByRole("textbox", { name: "丁目・番地" }).fill("前の人の入力");
    await visibleButton(page, "保存する").click();
  },
  write: /^PUT \/v1\/users\//,
};

const STEP = { name: /を 1 つ(?:増やす|減らす)$/, disabled: false };

const cartPanelOf = (page: Page) => page.getByRole("complementary", { name: "カート" });

const CART_SCREEN: WriteScreen = {
  noun: "カートの数量",
  path: "/cart",
  role: "user",
  submit: (page) => page.getByRole("button", STEP).filter({ visible: true }).first().click(),
  write: /^PUT \/v1\/carts\/me\/items\//,
};

const WRITE_SCREENS: readonly WriteScreen[] = [
  CART_SCREEN,
  {
    ...CART_SCREEN,
    noun: "外枠のカートの数量",
    path: "/products",
    open: async (page) => {
      const opener = page
        .getByRole("button", { name: /^カート \d+ 点を開く$/ })
        .filter({ visible: true });

      await expect(async () => {
        if (!(await cartPanelOf(page).isVisible())) await opener.click({ timeout: 1_000 });
        await expect(cartPanelOf(page)).toBeVisible({ timeout: 1_000 });
      }).toPass();
    },
    submit: (page) => cartPanelOf(page).getByRole("button", STEP).first().click(),
  },
  {
    noun: "商品一覧からの追加",
    path: "/products",
    role: "user",
    submit: (page) =>
      page
        .getByRole("main")
        .getByRole("button", { name: /カートに追加/, disabled: false })
        .first()
        .click(),
    write: /^PUT \/v1\/carts\/me\/items\//,
    keepsContent: true,
  },
  PROFILE_SCREEN,
  {
    noun: "問い合わせ",
    path: "/mypage/inquiry",
    role: "user",
    submit: async (page) => {
      await page.getByRole("textbox").filter({ visible: true }).last().fill("本文");
      await visibleButton(page, "送信").click();
    },
    write: /^POST \/v1\/inquiries\/me\/messages$/,
  },
  {
    noun: "発送",
    path: "/admin/shipments",
    role: "admin",
    submit: (page) => visibleButton(page, "発送する").first().click(),
    write: /^PATCH \/v1\/purchases\/[^/]+\/ship$/,
  },
];

/**
 * 商品一覧から追加し、いまの人を確かめている間は人ごとの中身だけが隠れ、押した商品の操作と失敗の理由が残ることを確かめる。
 *
 * @param page - 商品一覧を開いたページ
 * @param submit - 先頭の、押せる商品を追加する操作
 */
async function expectAdditionKept(
  page: Page,
  submit: (page: Page) => Promise<void>,
): Promise<void> {
  const enabled = { name: /カートに追加/, disabled: false };
  const productId = await page
    .locator("main form")
    .filter({ has: page.getByRole("button", enabled) })
    .first()
    .locator('input[name="productId"]')
    .inputValue();
  const form = page.locator(`main form:has(input[name="productId"][value="${productId}"])`);
  const addition = form.getByRole("button", enabled);
  const reason = form.getByRole("alert").filter({ hasText: CHANGED, visible: true });
  // 追加するとカートが開き、名前の終わりが「閉じる」に変わる。
  const cartToggle = page
    .getByRole("button", { name: /^カート \d+ 点を(?:開く|閉じる)$/ })
    .filter({ visible: true });
  await expect(cartToggle).toHaveCount(1);
  const checks = await holdChecks(page);
  await pauseClock(page);

  try {
    await submit(page);
    await expect.poll(checks.count).toBeGreaterThan(0);
    await expect(cartToggle).toHaveCount(0);
    await expect(addition).toBeVisible();
    await expect(reason).toBeVisible();
    await checks.release();
    await expect(changeNotice(page, VIEWER_CHANGED)).toBeVisible();
  } finally {
    await checks.release();
    await page.clock.resume();
  }

  await expect(noticeOf(page, CHANGED)).toBeVisible();
  await expect(reason).toBeVisible();
  await expect(addition).toBeVisible();
}

/** 人ごとの中身が画面から無くなり、人が替わったと案内していることを確かめる。 */
async function expectContentRemoved(page: Page): Promise<void> {
  await expect(changeNotice(page, VIEWER_CHANGED)).toBeVisible();
  await expect(page.locator(FILLED_REGION)).toHaveCount(0);
}

for (const { noun, path, role, open, submit, write, keepsContent = false } of WRITE_SCREENS) {
  test(`${noun}: 別の人がログインした後の古い画面からは書き込まず、同じ人がログインし直せば書き込む`, async ({
    page,
    backend,
    replaceSession,
    signInAs,
    subject,
  }) => {
    const other = `${subject}-other`;
    const writesOf = async (as: string) => {
      const { sent, written } = await backend.report(as);

      return [...sent.map(({ operation }) => `POST ${operation}`), ...written].filter((each) =>
        write.test(each),
      );
    };
    await signInAs(role);
    await openConfirmed(page, path, open);

    await replaceSession(role, other);
    if (keepsContent) await expectAdditionKept(page, submit);
    else {
      await submit(page);
      await expectContentRemoved(page);
    }
    expect(await writesOf(other)).toEqual([]);
    expect(await writesOf(subject)).toEqual([]);

    await signInAs(role);
    if (!keepsContent) await openConfirmed(page, path, open);
    await submit(page);
    await expect.poll(() => writesOf(subject)).toHaveLength(1);
    expect(await writesOf(other)).toEqual([]);
  });
}

const ROW_OPERATIONS = [
  { title: "数量を変更できませんでした", button: STEP },
  { title: "数量を合わせられませんでした", button: { name: /を在庫の 1 個に合わせる$/ } },
  { title: "削除できませんでした", button: { name: /を削除する$/ } },
];

for (const { row, productId, keepsRow } of [
  { row: "同じ商品がある", productId: PRODUCT_ID, keepsRow: true },
  { row: "同じ商品が無い", productId: OTHER_PRODUCT_ID, keepsRow: false },
]) {
  for (const { title, button } of ROW_OPERATIONS) {
    test(`画面の準備ができる前の操作でも、人が変わっていれば書き込まずに理由を出す（${title}、いまの人のカートに${row}）`, async ({
      page,
      backend,
      signInAs,
      subject,
    }) => {
      const { path, role } = CART_SCREEN;
      const other = `${subject}-other`;
      const { promise: released, resolve: release } = Promise.withResolvers<void>();
      const notice = page.getByRole("alert").filter({ hasText: CHANGED });
      const lines = page.getByRole("region", { name: "カートの明細" });
      const operated = lines
        .getByRole("listitem")
        .filter({ has: page.locator(`a[href="${PRODUCT_PATH}"]`) });
      const expectNotice = async () => {
        await expect(notice).toHaveText(new RegExp(title));
        await expect(lines.getByRole("alert")).toHaveCount(keepsRow ? 1 : 0);
        await expect(operated.getByRole("alert")).toHaveCount(keepsRow ? 1 : 0);
        if (keepsRow) return;

        const after = await lines.elementHandle();
        expect(
          await notice.evaluate(
            (shown, list) =>
              list !== null &&
              (shown.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
            after,
          ),
        ).toBe(true);
      };
      let heldCount = 0;
      await page.route(CLIENT_SCRIPTS, async (route) => {
        heldCount += 1;
        await released;
        await route.fallback();
      });
      await backend.plan({
        firstLine: {
          productId: PRODUCT_ID,
          quantity: 3,
          availableQuantity: 1,
          issues: ["insufficientStock"],
        },
      });
      await backend.plan({ firstLine: { productId } }, other);
      await signInAs(role);
      await page.goto(path, { waitUntil: "commit" });
      await expect.poll(() => heldCount).toBeGreaterThan(0);

      await signInAs(role, other);
      try {
        const [answered] = await Promise.all([
          page.waitForResponse((response) => {
            const request = response.request();

            return request.method() === "POST" && request.isNavigationRequest();
          }),
          operated.getByRole("button", button).click(),
        ]);

        expect(await answered.text()).toContain(CHANGED);
        await expectNotice();
      } finally {
        release();
      }

      const dialog = page.getByRole("alertdialog");
      await expect(async () => {
        if (!(await dialog.isVisible())) await visibleButton(page, "カートを空にする").click();
        await expect(dialog).toBeVisible({ timeout: 1_000 });
      }).toPass();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();

      await expectNotice();
      expect((await backend.report(other)).written).toEqual([]);
      expect((await backend.report()).written).toEqual([]);
    });
  }
}

test("会員情報: 画面の準備ができる前に送って断られた理由が、描き直した画面に出る。返す先は区画を描いた回で決まり、人の値で決めると出ない", async ({
  page,
  backend,
  signInAs,
  subject,
}) => {
  const { path, role, submit } = PROFILE_SCREEN;
  const other = `${subject}-other`;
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

  await signInAs(role, other);
  await actConfirmed(page, async () => {
    try {
      const [answered] = await Promise.all([
        page.waitForResponse((response) => {
          const request = response.request();

          return request.method() === "POST" && request.isNavigationRequest();
        }),
        submit(page),
      ]);

      expect(await answered.text()).toContain(CHANGED);
      await expect(noticeOf(page, CHANGED)).toBeVisible();
    } finally {
      release();
    }
  });
  const form = page.locator(`main ${FILLED_REGION} form`);
  const checks = await holdChecks(page);
  await pauseClock(page);
  try {
    await signInAs(role, other);
    await expect(async () => {
      await comeBack(page);
      await expect(form).toHaveCSS("visibility", "hidden", { timeout: 1_000 });
    }).toPass();
    await checks.release();
    await expect(form).toBeVisible();
  } finally {
    await checks.release();
    await page.clock.resume();
  }
  await expect(page.locator(FILLED_REGION).filter({ has: noticeOf(page, CHANGED) })).toBeVisible();
  await expect(changeNotice(page, VIEWER_CHANGED)).toHaveCount(0);
  expect((await backend.report(other)).written).toEqual([]);
  expect((await backend.report()).written).toEqual([]);
});

test("カートに戻す: 別の人がログインした後の古い画面からは書き込まず、同じ人がログインし直せば書き込む", async ({
  page,
  backend,
  replaceSession,
  signInAs,
  subject,
}) => {
  const other = `${subject}-other`;
  const restore = page.getByRole("button", { name: /カートに戻す/ }).filter({ visible: true });
  const restored = async (as?: string) =>
    (await backend.report(as)).written.filter((written) => CART_SCREEN.write.test(written));
  const countRemovals = async () =>
    (await backend.report()).written.filter((written) =>
      /^DELETE \/v1\/carts\/me\/items\//.test(written),
    ).length;
  const openRemoved = async () => {
    await backend.plan({ firstLine: { productId: OTHER_PRODUCT_ID } });
    await signInAs("user");
    await openConfirmed(page, CART_SCREEN.path);
    await backend.plan({});
    const before = await countRemovals();
    await actConfirmed(page, async () => {
      await page
        .getByRole("button", { name: /を削除する$/ })
        .first()
        .click();
      await expect(restore).toBeVisible();
      await expect.poll(countRemovals).toBe(before + 1);
    });
  };
  await openRemoved();

  await replaceSession("user", other);
  await restore.click();
  await expectContentRemoved(page);
  expect(await restored(other)).toEqual([]);
  expect(await restored()).toEqual([]);

  await openRemoved();
  await restore.click();
  await expect.poll(() => restored()).toHaveLength(1);
});

test("別の人として読み込み直した画面に、前の人の入力と値を残さず、その人として書き込む", async ({
  page,
  backend,
  replaceSession,
  signInAs,
  subject,
}) => {
  const { path, role, submit, write } = PROFILE_SCREEN;
  const other = `${subject}-other`;
  const viewer = page.locator(`main input[name="${VIEWER_FIELD}"]`).first();
  await signInAs(role);
  await openConfirmed(page, path);
  const before = await viewer.inputValue();

  await replaceSession(role, other);
  await submit(page);
  await expectContentRemoved(page);
  await page.reload();

  await expect(viewer).not.toHaveValue(before);
  await expect(page.getByRole("textbox", { name: "丁目・番地" })).not.toHaveValue("前の人の入力");

  await submit(page);
  await expect
    .poll(async () => (await backend.report(other)).written)
    .toEqual([expect.stringMatching(write)]);
  expect((await backend.report()).written).toEqual([]);
});

test("ログインの前に開いた商品の画面からは、ログインした人のカートに入る", async ({
  page,
  backend,
  signInAs,
}) => {
  await page.goto(PRODUCT_PATH);
  await signInAs("user");
  await visibleButton(page, "カートに追加").first().click();

  await expect
    .poll(async () => (await backend.report()).written)
    .toEqual([expect.stringMatching(/^PUT \/v1\/carts\/me\/items\//)]);
});

test("購入履歴の画面は、画面を開いた人のときだけ続きを足し、別の人なら中身を捨てて続きを取りに行かない", async ({
  page,
  backend,
  replaceSession,
  signInAs,
  subject,
}) => {
  const isContinuation = (request: Request) => new URL(request.url()).pathname === "/api/purchases";
  const statuses: number[] = [];
  let started = 0;
  page.on("request", (request) => {
    if (isContinuation(request)) started += 1;
  });
  page.on("response", (response) => {
    if (isContinuation(response.request())) statuses.push(response.status());
  });
  const orders = page.getByRole("main").locator('a[href^="/purchases/"]');
  const shownOrders = () =>
    orders.evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  const pageFrom = (start: number) =>
    Array.from({ length: HISTORY_PAGE_SIZE }, (_, index) => `/purchases/history-${start + index}`);
  const reachEnd = () =>
    page.evaluate(async () => {
      const nextFrame = () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve));
        });
      window.scrollTo({ top: 0, behavior: "instant" });
      await nextFrame();
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      await nextFrame();
    });
  await backend.plan({ endlessHistory: true });
  await signInAs("user");
  await openConfirmed(page, "/purchases");
  await expect(orders.first()).toBeVisible();
  const opened = await shownOrders();
  expect(opened).toEqual(pageFrom(0));
  await expect(async () => {
    await reachEnd();
    expect((await shownOrders()).slice(0, 2 * HISTORY_PAGE_SIZE)).toEqual([
      ...opened,
      ...pageFrom(HISTORY_PAGE_SIZE),
    ]);
  }).toPass();
  await expect(async () => {
    expect(statuses).toHaveLength(started);
    expect(await orders.count()).toBe((started + 1) * HISTORY_PAGE_SIZE);
  }).toPass();

  await replaceSession("user", `${subject}-other`);
  await expect(async () => {
    await reachEnd();
    expect(statuses.at(-1)).toBe(412);
  }).toPass();
  await expect(changeNotice(page, VIEWER_CHANGED)).toBeVisible();
  await expect(orders).toHaveCount(0);
  const asked = started;

  await reachEnd();
  expect(started).toBe(asked);
});

for (const { role, path, opens } of [
  {
    role: "user",
    path: PROFILE_SCREEN.path,
    opens: [
      ["GET", "/api/purchases"],
      ["POST", "/api/inquiries/me/stream-ticket"],
    ],
  },
  {
    role: "admin",
    path: "/admin/shipments",
    opens: [["POST", "/api/inquiries/feed/stream-ticket"]],
  },
] as const) {
  test(`続きの取得と購読の始まりは、画面を開いた人のときだけ応じる（${path}）`, async ({
    page,
    baseURL,
    signInAs,
    subject,
  }) => {
    await signInAs(role);
    await page.goto(path);
    const viewer = await page.locator(`main input[name="${VIEWER_FIELD}"]`).first().inputValue();
    const headers = { [SCREEN_VIEWER_HEADER]: viewer, origin: new URL(String(baseURL)).origin };
    const statuses = async () => {
      const answered: number[] = [];

      for (const [method, url] of opens) {
        answered.push((await page.request.fetch(url, { method, headers })).status());
      }

      return answered;
    };

    expect(await statuses()).toEqual(opens.map(() => 200));

    await signInAs(role, `${subject}-other`);
    expect(await statuses()).toEqual(opens.map(() => 412));
  });
}
