import type { BrowserContext, Page, Request, Route } from "@playwright/test";

import type { SessionRole } from "@/model/session";

import { changeNotice, comeBack, VIEWER_CHANGED } from "../lib/test";
import { expect, openAnother, RESET_RETRIES, test, visibleButton, visibleText } from "./test";

const HELD_PREFIX = "held-submission:";
const APPEARED_KEY = "appeared";
const SETTLED_FRAMES = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const INQUIRY_ID = "0195f0c2-0000-7000-9000-000000000001";
const BODY = "前に送った本文です。";
const CODE = "HELD-2030";
const EMAIL = "held@example.com";
const DELIVERED = "前の送信は届いていました";
const NAVIGATION_LIMIT_GONE =
  "答えを待つ間に画面が移った。React か Next.js の制限が無くなったので、離れた後に届く成立の扱いを見直す";
const UNKNOWN = "結果を確認できませんでした";
// 同じ場所の CSS まで止めると、待機表示が中身へ替わらず、押すボタンが出ない。
const CLIENT_SCRIPTS = "**/_next/static/chunks/**/*.js*";

type HeldScreen = {
  readonly noun: string;
  readonly path: string;
  /** 送れる人。`registrant` は、会員登録の途中の人。 */
  readonly sender: SessionRole | "registrant";
  /** 送る内容のうち、画面に出る値。 */
  readonly texts: readonly string[];
  readonly fill: (page: Page) => Promise<void>;
  readonly send: (page: Page) => Promise<void>;
  /** 送った内容が、画面に戻っていることを確かめる。 */
  readonly seesRestored: (page: Page) => Promise<void>;
  /** 成立した後の画面になったことを確かめる。 */
  readonly seesCompleted: (page: Page) => Promise<void>;
};

const MESSAGE_SCREEN: HeldScreen = {
  noun: "問い合わせ",
  path: "/mypage/inquiry",
  sender: "user",
  texts: [BODY],
  fill: (page) => messageField(page).fill(BODY),
  send: (page) => visibleButton(page, "送信").click(),
  seesRestored: (page) => expect(messageField(page)).toHaveValue(BODY),
  seesCompleted: (page) => expect(messageField(page)).toHaveValue(""),
};

const REPLY_SCREEN: HeldScreen = {
  noun: "問い合わせへの回答",
  path: `/admin/inquiries/${INQUIRY_ID}`,
  sender: "admin",
  texts: [BODY],
  fill: (page) => replyField(page).fill(BODY),
  send: (page) => visibleButton(page, "回答する").click(),
  seesRestored: (page) => expect(replyField(page)).toHaveValue(BODY),
  seesCompleted: (page) => expect(replyField(page)).toHaveValue(""),
};

const CAMPAIGN_SCREEN: HeldScreen = {
  noun: "キャンペーンの定義",
  path: "/admin/campaigns/new",
  sender: "admin",
  texts: [CODE, "4321"],
  fill: fillCampaign,
  send: async (page) => {
    await visibleButton(page, "内容を確認する").click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "定義する", exact: true })
      .click();
  },
  seesRestored: async (page) => {
    await expect(codeField(page)).toHaveValue(CODE);
    await expect(limitField(page)).toHaveValue("4321");
  },
  seesCompleted: (page) => expect(page).toHaveURL(/\/admin\/campaigns$/),
};

const REGISTER_SCREEN: HeldScreen = {
  noun: "会員登録",
  path: "/onboarding",
  sender: "registrant",
  texts: [EMAIL],
  fill: fillRegistration,
  send: (page) => visibleButton(page, "登録する").click(),
  seesRestored: (page) => expect(visibleText(page, new RegExp(EMAIL))).toBeVisible(),
  seesCompleted: (page) => expect(visibleButton(page, "ログインを続ける")).toBeVisible(),
};

const HELD_SCREENS = [MESSAGE_SCREEN, REPLY_SCREEN, CAMPAIGN_SCREEN, REGISTER_SCREEN] as const;

type Held = {
  /** その画面を使う人でログインし、新しいタブで画面を開く。 */
  readonly open: (screen: HeldScreen) => Promise<Page>;
  /** 内容を入れて送り、受け手で成立させてから、応答だけを失わせる。 */
  readonly loseAnswer: (page: Page, screen: HeldScreen) => Promise<void>;
};

const heldTest = test.extend<{ held: Held }>({
  held: async ({ context, signInAs, signInToRegister }, use) => {
    await use({
      open: async (screen) => {
        await (screen.sender === "registrant" ? signInToRegister() : signInAs(screen.sender));
        const page = await openAnother(context, screen);
        page.on("dialog", (dialog) => void dialog.accept());

        return page;
      },
      loseAnswer: async (page, screen) => {
        const untilLost = await interceptAction(page, screen, async (route) => {
          await route.fetch({ maxRetries: RESET_RETRIES });
          await route.abort();
        });
        await screen.fill(page);
        await screen.send(page);
        await untilLost();
        await seesUnknown(page);
      },
    });
  },
});

for (const screen of HELD_SCREENS) {
  heldTest(
    `${screen.noun}: 成立しないまま結果が分からなくなると、戻ったときに内容が戻り、押すと同じキーで 1 件成立する`,
    async ({ backend, held }) => {
      const page = await held.open(screen);
      await backend.plan({ refuse: 503 });
      await screen.fill(page);
      await screen.send(page);
      await seesUnknown(page);
      const before = await backend.report();
      expect(before.completed).toHaveLength(0);
      expect(before.sent.length).toBeGreaterThan(0);
      const stored = Object.entries(await heldItems(page));
      expect(stored).toHaveLength(1);
      for (const [heldKey, value] of stored) {
        const { at, round, seal, v, ...others }: Record<string, unknown> = JSON.parse(value);
        expect(others).toEqual({});
        expect([typeof at, typeof round, typeof v]).toEqual(["number", "number", "number"]);
        for (const text of [...screen.texts, ...before.sent.map(({ key }) => key)]) {
          expect(`${heldKey} ${seal}`).not.toContain(text);
        }
      }

      await backend.plan({});
      await page.goto("/about");
      await page.goBack();
      await screen.seesRestored(page);
      expect((await backend.report()).sent).toHaveLength(before.sent.length);

      await screen.send(page);
      await screen.seesCompleted(page);

      const { sent, completed } = await backend.report();
      expect(completed).toHaveLength(1);
      expect(sent).toHaveLength(before.sent.length + 1);
      expect(new Set(sent.map((each) => JSON.stringify(each))).size).toBe(1);
      await expect.poll(() => heldItems(page)).toEqual({});
    },
  );
}

for (const screen of [MESSAGE_SCREEN, REPLY_SCREEN, CAMPAIGN_SCREEN]) {
  heldTest(
    `${screen.noun}: 成立して応答だけを失うと、読み込み直して押しても、成立は 1 件のまま`,
    async ({ backend, held }) => {
      const page = await held.open(screen);
      await held.loseAnswer(page, screen);
      expect((await backend.report()).completed).toHaveLength(1);

      await page.reload();
      await screen.seesRestored(page);
      expect((await backend.report()).sent).toHaveLength(1);
      await screen.send(page);
      await screen.seesCompleted(page);

      const { sent, completed } = await backend.report();
      expect(completed).toHaveLength(1);
      expect(sent).toHaveLength(2);
      expect(new Set(sent.map((each) => JSON.stringify(each))).size).toBe(1);
      await expect.poll(() => heldItems(page)).toEqual({});
    },
  );
}

heldTest(
  "会員登録: 成立して応答だけを失うと、読み込み直したときに登録済みとして続きが出て、控えが消える",
  async ({ backend, held }) => {
    const page = await held.open(REGISTER_SCREEN);
    await held.loseAnswer(page, REGISTER_SCREEN);
    expect(Object.keys(await heldItems(page))).toHaveLength(1);

    await page.reload();
    await REGISTER_SCREEN.seesCompleted(page);
    await expect.poll(() => heldItems(page)).toEqual({});

    const { sent, completed } = await backend.report();
    expect(sent).toHaveLength(1);
    expect(completed).toHaveLength(1);
  },
);

heldTest(
  "別の人が同じタブで開いても、前の人の内容は一度も出ず、それぞれが自分の分を送れる",
  async ({ backend, held, signInAs, subject }) => {
    const other = `${subject}-other`;
    const page = await held.open(MESSAGE_SCREEN);
    await watchAppearance(page, MESSAGE_SCREEN.texts);
    await held.loseAnswer(page, MESSAGE_SCREEN);

    await page.goto("/about");
    await signInAs("user", other);
    await forgetAppearance(page);
    await page.goto(MESSAGE_SCREEN.path);
    await expect(messageField(page)).toBeEditable();
    await expect(messageField(page)).toHaveValue("");
    expect(await appearedAfterSettling(page)).toEqual([]);
    await messageField(page).fill("別の人の本文です。");
    await MESSAGE_SCREEN.send(page);
    await expect.poll(async () => (await backend.report(other)).completed.length).toBe(1);
    await expect.poll(async () => Object.keys(await heldItems(page)).length).toBe(1);

    await signInAs("user");
    await page.goto(MESSAGE_SCREEN.path);
    await MESSAGE_SCREEN.seesRestored(page);
    await MESSAGE_SCREEN.send(page);
    await MESSAGE_SCREEN.seesCompleted(page);

    const { sent, completed } = await backend.report();
    expect(completed).toHaveLength(1);
    expect(sent).toHaveLength(2);
    expect(new Set(sent.map((each) => JSON.stringify(each))).size).toBe(1);
  },
);

for (const { situation, isReplaced } of [
  { situation: "別の人に替わると、内容は一度も出ず、控えは残る", isReplaced: true },
  { situation: "同じ人のままなら、内容が戻る", isReplaced: false },
]) {
  heldTest(`開けた答えを待つ間に、${situation}`, async ({ held, signInAs, subject }) => {
    const page = await held.open(MESSAGE_SCREEN);
    await watchAppearance(page, MESSAGE_SCREEN.texts);
    await held.loseAnswer(page, MESSAGE_SCREEN);
    await page.goto("/about");
    await forgetAppearance(page);

    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    const { promise: answered, resolve: tellAnswer } = Promise.withResolvers<string>();
    const {
      promise: delivered,
      resolve: tellDelivered,
      reject: failDelivery,
    } = Promise.withResolvers<void>();
    const deliver = async (route: Route) => {
      const fetched = route.fetch({ maxRetries: RESET_RETRIES });
      tellAnswer(fetched.then((answer) => answer.text()));
      const response = await fetched;
      await released;
      await route.fulfill({ response });
      await (await route.request().response())?.finished();
    };
    await page.route(
      "**/api/submissions/held/open",
      (route) => deliver(route).then(tellDelivered, failDelivery),
      { times: 1 },
    );
    try {
      await page.goto(MESSAGE_SCREEN.path);
      expect(await answered).toContain(BODY);
      await expect(visibleText(page, /前の送信を確かめています/)).toBeVisible();
      if (isReplaced) {
        await signInAs("user", `${subject}-other`);
        await comeBack(page);
        await expect(changeNotice(page, VIEWER_CHANGED)).toBeVisible();
      }
    } finally {
      release();
    }
    await delivered;

    if (isReplaced) {
      await expect(messageField(page)).toHaveCount(0);
      expect(await appearedAfterSettling(page)).toEqual([]);
    } else {
      await MESSAGE_SCREEN.seesRestored(page);
      expect(await appearedAfterSettling(page)).toEqual([BODY]);
    }
    expect(Object.keys(await heldItems(page))).toHaveLength(1);
  });
}

for (const screen of [MESSAGE_SCREEN, REPLY_SCREEN]) {
  heldTest(
    `${screen.noun}: 画面がつながる前に別の内容で押しても送らず、前の内容が戻る`,
    async ({ backend, held }) => {
      const page = await held.open(screen);
      await held.loseAnswer(page, screen);

      const { promise: released, resolve: release } = Promise.withResolvers<void>();
      let heldCount = 0;
      await page.route(CLIENT_SCRIPTS, async (route) => {
        heldCount += 1;
        await released;
        await route.fallback();
      });
      try {
        await page.goto(screen.path, { waitUntil: "commit" });
        await expect.poll(() => heldCount).toBeGreaterThan(0);
        const field = page.getByRole("textbox").filter({ visible: true }).last();
        await field.fill("つながる前に打った本文です。");
        await screen.send(page);
      } finally {
        release();
      }

      await screen.seesRestored(page);
      expect((await backend.report()).sent).toHaveLength(1);
      await screen.send(page);
      await screen.seesCompleted(page);

      const { sent, completed } = await backend.report();
      expect(completed).toHaveLength(1);
      expect(sent).toHaveLength(2);
      expect(new Set(sent.map((each) => JSON.stringify(each))).size).toBe(1);
    },
  );
}

heldTest(
  "送り直しでログインが切れていると、ログインの画面へ移り、本人が戻ると同じ内容で確かめられる",
  async ({ backend, held, signInAs }) => {
    const page = await held.open(MESSAGE_SCREEN);
    await held.loseAnswer(page, MESSAGE_SCREEN);
    await page.reload();
    await MESSAGE_SCREEN.seesRestored(page);

    await backend.plan({ refuse: 401 });
    await MESSAGE_SCREEN.send(page);
    await expect(page).toHaveURL(/\/login\?/);
    expect(Object.keys(await heldItems(page))).toHaveLength(1);

    await backend.plan({});
    await signInAs("user");
    await page.goto(MESSAGE_SCREEN.path);
    await MESSAGE_SCREEN.seesRestored(page);
    await MESSAGE_SCREEN.send(page);
    await MESSAGE_SCREEN.seesCompleted(page);

    const { sent, completed } = await backend.report();
    expect(completed).toHaveLength(1);
    expect(sent.length).toBeGreaterThan(2);
    expect(new Set(sent.map((each) => JSON.stringify(each))).size).toBe(1);
  },
);

heldTest("受け手に届く前に離れた送信も戻り、押すと 1 件成立する", async ({ backend, held }) => {
  const page = await held.open(MESSAGE_SCREEN);
  const untilStopped = await interceptAction(page, MESSAGE_SCREEN, async () => undefined);
  await MESSAGE_SCREEN.fill(page);
  await MESSAGE_SCREEN.send(page);
  await untilStopped();
  await page.goto("/about");
  expect((await backend.report()).sent).toHaveLength(0);

  await page.goBack();
  await MESSAGE_SCREEN.seesRestored(page);
  await MESSAGE_SCREEN.send(page);
  await MESSAGE_SCREEN.seesCompleted(page);

  const { sent, completed } = await backend.report();
  expect(sent).toHaveLength(1);
  expect(completed).toHaveLength(1);
});

heldTest("送らずに離れた書きかけは、控えに残さない", async ({ context, held }) => {
  const page = await held.open(MESSAGE_SCREEN);
  await MESSAGE_SCREEN.fill(page);
  await page.goto("/about");
  expect(await heldItems(page)).toEqual({});

  const opened = await openAnother(context, MESSAGE_SCREEN);
  await expect(messageField(opened)).toHaveValue("");
});

heldTest(
  "期限を過ぎた控えは、別の画面を開いたときに消え、期限前のほかの人の控えは残る",
  async ({ backend, held }) => {
    const page = await held.open(MESSAGE_SCREEN);
    await held.loseAnswer(page, MESSAGE_SCREEN);
    const others = `${HELD_PREFIX}${"z".repeat(22)}:inquiry-message`;
    await page.evaluate(
      ({ prefix, othersKey, ageMs }) => {
        const key = Object.keys(sessionStorage).find((each) => each.startsWith(prefix));
        const text = key === undefined ? null : sessionStorage.getItem(key);
        if (key === undefined || text === null) throw new Error("控えがありません");

        const value: { readonly at: number } = JSON.parse(text);
        sessionStorage.setItem(othersKey, text);
        sessionStorage.setItem(key, JSON.stringify({ ...value, at: value.at - ageMs }));
      },
      { prefix: HELD_PREFIX, othersKey: others, ageMs: DAY_MS },
    );

    await page.goto("/about");
    await expect.poll(async () => Object.keys(await heldItems(page))).toEqual([others]);

    await page.goto(MESSAGE_SCREEN.path);
    await expect(messageField(page)).toBeEditable();
    await MESSAGE_SCREEN.fill(page);
    await MESSAGE_SCREEN.send(page);
    await MESSAGE_SCREEN.seesCompleted(page);

    const { completed } = await backend.report();
    expect(new Set(completed.map(({ key }) => key)).size).toBe(2);
  },
);

heldTest(
  "答えを待つ間は、リンクを押しても画面が替わらず、答えが届くと移り、控えが消える",
  async ({ backend, context, held }) => {
    await watchAppearance(context, [DELIVERED]);
    const page = await held.open(MESSAGE_SCREEN);
    const answer = await holdAnswer(page);

    try {
      await MESSAGE_SCREEN.fill(page);
      await MESSAGE_SCREEN.send(page);
      expect(await answer.arrived).toBe(200);

      const loading = watchLoading(page, "/products");
      await productsLink(page).click();
      await appearedAfterSettling(page);
      await expect.poll(() => loading.size).toBe(0);
      expect(await appearedAfterSettling(page)).toEqual([]);
      expect(new URL(page.url()).pathname, NAVIGATION_LIMIT_GONE).toBe(MESSAGE_SCREEN.path);
      await expect(messageField(page), NAVIGATION_LIMIT_GONE).toBeVisible();
      expect(Object.keys(await heldItems(page))).toHaveLength(1);
    } finally {
      answer.release();
    }
    await answer.delivered();

    await expect(page).toHaveURL(/\/products$/);
    await expect(messageField(page)).toBeHidden();
    await expect.poll(() => heldItems(page)).toEqual({});
    expect(await appearedAfterSettling(page)).toEqual([]);
    const { sent, completed } = await backend.report();
    expect(sent).toHaveLength(1);
    expect(completed).toHaveLength(1);
  },
);

for (const screen of [MESSAGE_SCREEN, REPLY_SCREEN]) {
  heldTest(
    `${screen.noun}: 答えを待つ間に別の人に替わると、後から届いた成立を伝えず、控えは残る`,
    async ({ backend, context, held, signInAs, subject }) => {
      await watchAppearance(context, [DELIVERED]);
      const page = await held.open(screen);
      const answer = await holdAnswer(page, screen);
      const sending = page.getByText(BODY).and(page.locator(":not(textarea)"));

      try {
        await screen.fill(page);
        await screen.send(page);
        expect(await answer.arrived).toBe(200);
        await expect(sending).toBeVisible();
        await signInAs(screen === REPLY_SCREEN ? "admin" : "user", `${subject}-other`);
        await comeBack(page);
        await expect(changeNotice(page, VIEWER_CHANGED)).toBeVisible();
        await expect(sending).toHaveCount(0);
      } finally {
        answer.release();
      }
      await answer.delivered();

      expect(await appearedAfterSettling(page)).toEqual([]);
      await expect(sending).toHaveCount(0);
      await expect(page.locator("main textarea")).toHaveCount(0);
      expect(Object.keys(await heldItems(page))).toHaveLength(1);
      const { sent, completed } = await backend.report();
      expect(sent).toHaveLength(1);
      expect(completed).toHaveLength(1);
    },
  );
}

heldTest(
  "送り直しが、同じキーの別の内容として断られても、結果は分からないままにし、控えとキーを残す",
  async ({ backend, held }) => {
    const page = await held.open(MESSAGE_SCREEN);
    await held.loseAnswer(page, MESSAGE_SCREEN);
    expect((await backend.report()).completed).toHaveLength(1);
    await page.reload();
    await MESSAGE_SCREEN.seesRestored(page);

    await backend.plan({ refuse: 422 });
    await MESSAGE_SCREEN.send(page);
    await expect.poll(async () => (await backend.report()).sent.length).toBeGreaterThan(1);
    await expect(visibleButton(page, "送信")).toBeEnabled();
    await seesUnknown(page);
    await MESSAGE_SCREEN.seesRestored(page);
    await expect(messageField(page)).not.toBeEditable();
    expect(Object.keys(await heldItems(page))).toHaveLength(1);

    await backend.plan({});
    await MESSAGE_SCREEN.send(page);
    await MESSAGE_SCREEN.seesCompleted(page);

    const { sent, completed } = await backend.report();
    expect(completed).toHaveLength(1);
    expect(new Set(sent.map((each) => JSON.stringify(each))).size).toBe(1);
  },
);

heldTest(
  "断られて戻した欄を 1 つだけ直し、離れて戻っても、どの欄の内容も見えない",
  async ({ backend, held }) => {
    const page = await held.open(CAMPAIGN_SCREEN);
    await watchAppearance(page, [...CAMPAIGN_SCREEN.texts, "777"]);
    await held.loseAnswer(page, CAMPAIGN_SCREEN);
    await backend.plan({ refuse: 400 });
    await page.reload();
    await CAMPAIGN_SCREEN.seesRestored(page);
    await CAMPAIGN_SCREEN.send(page);
    await expect(visibleText(page, /定義できませんでした/)).toBeVisible();
    await page.getByRole("alertdialog").getByRole("button", { name: "やめる" }).click();
    await limitField(page).fill("777");
    await expect(codeField(page)).toHaveValue(CODE);
    await expect.poll(() => appeared(page)).toEqual([CODE, "4321", "777"]);

    await page.goto("/robots.txt");
    await forgetAppearance(page);
    await page.goBack();

    await expect(codeField(page)).toBeEditable();
    expect(await appearedAfterSettling(page)).toEqual([]);
    await expect(codeField(page)).toHaveValue("");
    await expect(limitField(page)).toHaveValue("");
  },
);

function messageField(page: Page) {
  return page.getByRole("textbox", { name: "お問い合わせ内容" });
}

function replyField(page: Page) {
  return page.getByRole("textbox", { name: "回答" });
}

function codeField(page: Page) {
  return page.getByRole("textbox", { name: "キャンペーンコード" });
}

function limitField(page: Page) {
  return page.getByRole("spinbutton", { name: "総枚数の上限" });
}

function seesUnknown(page: Page): Promise<void> {
  return expect(visibleText(page, new RegExp(UNKNOWN)).first()).toBeVisible({
    timeout: 30_000,
  });
}

async function fillCampaign(page: Page): Promise<void> {
  await codeField(page).fill(CODE);
  await page
    .getByRole("group", { name: "値引きの種類" })
    .getByText("定率", { exact: true })
    .click();
  await page.getByRole("textbox", { name: "値引き率（%）" }).fill("15");
  await page.getByRole("textbox", { name: "上限額（ドル）" }).fill("20");
  await page
    .getByRole("group", { name: "対象の範囲" })
    .getByText("全商品", { exact: true })
    .click();
  await page.getByLabel("配布開始", { exact: true }).fill("2030-10-01T00:00");
  await page.getByLabel("配布終了", { exact: true }).fill("2030-11-30T23:59");
  await page.getByLabel("クーポンの有効期限", { exact: true }).fill("2030-12-31T23:59");
  await limitField(page).fill("4321");
  await page.getByRole("spinbutton", { name: "1 人あたりの上限" }).fill("1");
}

async function fillRegistration(page: Page): Promise<void> {
  // 補完の答えが、打った住所を後から書き換えないようにする。
  await page.route("**/api/addresses**", (route) => route.fulfill({ status: 404 }));
  const next = visibleButton(page, "次へ");

  await expect(async () => {
    await page.getByLabel("名字", { exact: true }).fill("山田");
    await page.getByLabel("名前", { exact: true }).fill("太郎");
    await page.getByLabel("メールアドレス", { exact: true }).fill(EMAIL);
    await page.getByLabel("電話番号", { exact: true }).fill("09012345678");
    await expect(next).toBeEnabled({ timeout: 1_000 });
  }).toPass();
  await next.click();

  await page.getByLabel("郵便番号", { exact: true }).fill("150-0001");
  await page.getByLabel("都道府県", { exact: true }).selectOption({ index: 1 });
  await page.getByLabel("市区町村", { exact: true }).fill("渋谷区");
  await page.getByLabel("丁目・番地", { exact: true }).fill("神宮前 1-2-3");
  await visibleButton(page, "確認へ進む").click();
}

/**
 * タブが次に送る Server Action の要求を 1 件だけ横取りする。
 *
 * @returns 横取りを終えるまで待つ関数
 */
async function interceptAction(
  page: Page,
  { path }: Pick<HeldScreen, "path">,
  take: (route: Route) => Promise<void>,
): Promise<() => Promise<void>> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  let isTaken = false;

  await page.route(`**${path}`, async (route) => {
    if (isTaken || route.request().method() !== "POST") return route.fallback();

    isTaken = true;
    await take(route).then(resolve, reject);
  });

  return () => promise;
}

function heldItems(page: Page): Promise<Record<string, string>> {
  return page.evaluate(
    (prefix) =>
      Object.fromEntries(Object.entries(sessionStorage).filter(([key]) => key.startsWith(prefix))),
    HELD_PREFIX,
  );
}

function productsLink(page: Page) {
  return page.locator('a[href="/products"]').filter({ visible: true }).first();
}

/** その画面のために始まり、まだ終わっていない要求を数える。 */
function watchLoading(page: Page, path: string): ReadonlySet<Request> {
  const loading = new Set<Request>();
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === path) loading.add(request);
  });
  page.on("requestfinished", (request) => loading.delete(request));
  page.on("requestfailed", (request) => loading.delete(request));

  return loading;
}

/** 次の送信を受け手まで届け、答えだけを `release` まで止める。 */
async function holdAnswer(page: Page, screen: Pick<HeldScreen, "path"> = MESSAGE_SCREEN) {
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  const { promise: arrived, resolve: tellAnswer } = Promise.withResolvers<number>();
  const delivered = await interceptAction(page, screen, async (route) => {
    const fetched = route.fetch({ maxRetries: RESET_RETRIES });
    tellAnswer(fetched.then((answer) => answer.status()));
    const response = await fetched;
    await released;
    await route.fulfill({ response });
  });

  return { arrived, release, delivered };
}

async function watchAppearance(
  watched: Page | BrowserContext,
  texts: readonly string[],
): Promise<void> {
  await watched.addInitScript(
    ({ key, texts: sought }) => {
      const read = () => {
        const { seen, frames }: { seen: string[]; frames: number } = JSON.parse(
          localStorage.getItem(key) ?? '{"seen":[],"frames":0}',
        );
        const fields = [
          ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"),
        ].filter((field) => field.checkVisibility());
        const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
        let visible = "";
        while (walker.nextNode() !== null) {
          const { parentElement, nodeValue } = walker.currentNode;
          if (parentElement?.checkVisibility({ visibilityProperty: true })) visible += nodeValue;
        }
        const shown = [visible, ...fields.map(({ value }) => value)];
        const now = sought.filter(
          (text) => seen.includes(text) || shown.some((each) => each.includes(text)),
        );

        localStorage.setItem(key, JSON.stringify({ seen: now, frames: frames + 1 }));
        requestAnimationFrame(read);
      };

      requestAnimationFrame(read);
    },
    { key: APPEARED_KEY, texts },
  );
}

function forgetAppearance(page: Page): Promise<void> {
  return page.evaluate((key) => localStorage.removeItem(key), APPEARED_KEY);
}

function readAppearance(page: Page): Promise<{ seen: string[]; frames: number }> {
  return page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? '{"seen":[],"frames":0}'),
    APPEARED_KEY,
  );
}

async function appeared(page: Page): Promise<readonly string[]> {
  return (await readAppearance(page)).seen;
}

async function appearedAfterSettling(page: Page): Promise<readonly string[]> {
  const { frames } = await readAppearance(page);
  await expect
    .poll(async () => (await readAppearance(page)).frames)
    .toBeGreaterThan(frames + SETTLED_FRAMES);

  return appeared(page);
}
