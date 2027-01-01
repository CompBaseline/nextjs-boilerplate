import type { APIResponse, BrowserContext, Page, Request, Route } from "@playwright/test";

import type { SessionRole } from "@/model/session";
import { AUTH_LAST_TURN_COOKIE_NAME, AUTH_TURN_COOKIE_NAME } from "@/model/viewer";

import { TEST_SESSION_ISSUED_STATUS, TEST_SESSION_PATH } from "../lib/dev-session";
import { test as base, comeBack, expect, REGION } from "../lib/test";
import {
  CONTROL_PATH,
  OPERATION,
  type Operation,
  type Plan,
  reportSchema,
  type SubmissionReport,
} from "./backend";

const BACKEND_URL = process.env["E2E_SUBMISSIONS_URL"] ?? "http://127.0.0.1:3105"; // DevSkim: ignore DS162092

/** 記録を取る操作と、それを送る画面。 */
export type Screen = {
  readonly operation: Operation;
  readonly path: string;
  readonly role: SessionRole;
  /** 画面の文が操作を呼ぶ名前。 */
  readonly noun: string;
  /** 画面を開いた後、送信まで進める。 */
  readonly submit: (page: Page) => Promise<void>;
  /** 結果の分からない送信を、画面をそのままにして押し直す。 */
  readonly resubmit: (page: Page) => Promise<void>;
  /** 新しく送って成立したときに見せるもの。 */
  readonly succeeded: RegExp;
  /** 前の操作を確かめて、成立していたときに見せるもの。 */
  readonly confirmed: RegExp;
};

/** アプリへ送り直す回数。使い回しの接続が切れる瞬間に送ると、アプリに届かないまま失敗する。 */
export const RESET_RETRIES = 1;

const TURN_COOKIE_NAMES: ReadonlySet<string> = new Set([
  AUTH_TURN_COOKIE_NAME,
  AUTH_LAST_TURN_COOKIE_NAME,
]);
const WHO_PATH = "/api/submissions/who";
const RECORD_NAME = /^submission_/;
const SHOWN_RECORD_NAME = /^submission_[^_]+_v_/;

const USER_ID = "0195f0c2-0000-7000-8000-00000000000a";

export const ORDER_SCREEN: Screen = {
  operation: OPERATION.order,
  path: "/checkout",
  role: "user",
  noun: "注文",
  submit: (page) => visibleButton(page, "注文を確定する").click(),
  resubmit: (page) => visibleButton(page, "注文を確定する").click(),
  succeeded: /ご注文ありがとうございます。/,
  confirmed: /ご注文ありがとうございます。/,
};

export const CLAIM_SCREEN: Screen = {
  operation: OPERATION.claim,
  path: "/mypage/coupons",
  role: "user",
  noun: "受け取り",
  submit: async (page) => {
    await page.getByRole("textbox", { name: "キャンペーンコード" }).fill("SPRING2026");
    await visibleButton(page, "受け取る").click();
  },
  resubmit: (page) => visibleButton(page, "受け取る").click(),
  succeeded: /クーポンを受け取りました/,
  confirmed: /前の受け取りは成立しています。/,
};

export const ISSUE_SCREEN: Screen = {
  operation: OPERATION.issue,
  path: `/admin/users/${USER_ID}/coupons/new`,
  role: "admin",
  noun: "発行",
  submit: (page) => issue(page, "発行する"),
  resubmit: (page) => visibleButton(page, "発行する").click(),
  succeeded: /さんにクーポンを 1 枚発行しました/,
  confirmed: /前の発行は成立しています。/,
};

export const BULK_ISSUE_SCREEN: Screen = {
  operation: OPERATION.bulkIssue,
  path: "/admin/coupons/bulk-issue",
  role: "admin",
  noun: "一括発行",
  submit: (page) => issue(page, "全員へ発行する"),
  resubmit: (page) => visibleButton(page, "全員へ発行する").click(),
  succeeded: /一括発行が完了しました/,
  confirmed: /前の一括発行は成立しています。/,
};

/** キャンペーンを定義する画面。 */
export const CAMPAIGN_NEW_PATH = "/admin/campaigns/new";

/** 記録を取るすべての操作。 */
export const SCREENS = [ORDER_SCREEN, CLAIM_SCREEN, ISSUE_SCREEN, BULK_ISSUE_SCREEN] as const;

type Backend = {
  /** 振る舞いを指示する。人を省くと、そのテストの人の分になる。 */
  readonly plan: (plan: Plan, subject?: string) => Promise<void>;
  /** 数えた送信を読む。人を省くと、そのテストの人の分になる。 */
  readonly report: (subject?: string) => Promise<SubmissionReport>;
};

type Fixtures = {
  /** ログインする人。テストごとに分ける。 */
  subject: string;
  /** ログインする。人を省くと、そのテストの人になる。 */
  signInAs: (role: SessionRole, subject?: string) => Promise<void>;
  /** サーバーが見るログインを入れ替える。 */
  replaceSession: (role: SessionRole, subject?: string) => Promise<void>;
  /** そのテストの人で、会員登録の途中のログインにする。 */
  signInToRegister: () => Promise<void>;
  /** そのテストの人の分を指示し、人ごとに数える受け手。 */
  backend: Backend;
};

/** 受け手と、テストごとに別の人でのログインを足した `test`。 */
export const test = base.extend<Fixtures>({
  subject: async ({ browserName }, use) => {
    await use(`${browserName}-${crypto.randomUUID()}`);
  },

  signInAs: async ({ context, page, subject }, use) => {
    await use(async (role, as = subject) => {
      expect(page.context()).toBe(context);
      const response = await context.request.post(TEST_SESSION_PATH, {
        data: { role, subject: as },
        maxRetries: RESET_RETRIES,
      });

      expect(response.status()).toBe(TEST_SESSION_ISSUED_STATUS);
    });
  },

  replaceSession: async ({ context, playwright, baseURL, subject }, use) => {
    await use(async (role, as = subject) => {
      const elsewhere = await playwright.request.newContext({ baseURL });
      const response = await elsewhere.post(TEST_SESSION_PATH, {
        data: { role, subject: as },
        maxRetries: RESET_RETRIES,
      });
      expect(response.status()).toBe(TEST_SESSION_ISSUED_STATUS);

      const { cookies } = await elsewhere.storageState();
      await context.addCookies(cookies.filter(({ name }) => !TURN_COOKIE_NAMES.has(name)));
      await elsewhere.dispose();
    });
  },

  signInToRegister: async ({ context, subject }, use) => {
    await use(async () => {
      const response = await context.request.post(TEST_SESSION_PATH, {
        data: { role: "user", subject, registration: "eligible" },
        maxRetries: RESET_RETRIES,
      });

      expect(response.status()).toBe(TEST_SESSION_ISSUED_STATUS);
    });
  },

  backend: async ({ subject, request }, use) => {
    const urlOf = (as: string) => {
      const token = `Bearer test-access-token:${as}`;

      return `${BACKEND_URL}${CONTROL_PATH}${encodeURIComponent(token)}`;
    };

    await use({
      plan: async (plan, as = subject) => {
        expect((await request.put(urlOf(as), { data: plan })).status()).toBe(200);
      },
      report: async (as = subject) =>
        reportSchema.parse(await (await request.get(urlOf(as))).json()),
    });
    await request.put(urlOf(subject), { data: {} });
  },
});

export { expect };

/**
 * 見えているボタンを名前で選ぶ。
 *
 * @param page - ページ
 * @param name - ボタンの名前
 * @returns ボタン
 */
export function visibleButton(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true }).filter({ visible: true });
}

/**
 * 見えている案内を、含む文で選ぶ。
 *
 * @param page - ページ
 * @param message - 案内が含む文
 * @returns 案内
 */
export function noticeOf(page: Page, message: string | RegExp) {
  return page.getByRole("alert").filter({ hasText: message, visible: true });
}

/**
 * 見えている文を選ぶ。
 *
 * @param page - ページ
 * @param text - 文
 * @returns 文を持つ要素
 */
export function visibleText(page: Page, text: RegExp) {
  return page.getByText(text).filter({ visible: true });
}

/**
 * 同じブラウザの別のタブで、画面を開く。
 *
 * @param context - ブラウザの文脈
 * @param screen - 開く画面
 * @returns 開いたタブ
 */
export async function openAnother(
  context: BrowserContext,
  { path }: Pick<Screen, "path">,
): Promise<Page> {
  const page = await context.newPage();
  await page.goto(path);

  return page;
}

/**
 * 画面を開き、開いた人を確かめ終えるまで待つ。
 *
 * @remarks
 * 確かめる前にログインを入れ替えると、開いた画面が、初めから別の人の画面として捨てられる。
 *
 * @param page - ページ
 * @param path - 開く画面
 * @param open - 画面を開いた後に、続けてする操作。そこで始まった確認の答えも待つ
 */
export async function openConfirmed(
  page: Page,
  path: string,
  open?: (page: Page) => Promise<void>,
): Promise<void> {
  await actConfirmed(page, async () => {
    await page.goto(path);
    await open?.(page);
  });
}

/**
 * 操作をして、そこで始まった、見ている人の確認が終わるまで待つ。
 *
 * @param page - ページ
 * @param act - 見ている人の確認が始まる操作。画面に結果が出るまで待ってから終える
 */
export async function actConfirmed(page: Page, act: () => Promise<void>): Promise<void> {
  let asked = 0;
  let answered = 0;
  const isCheck = (request: Request) => new URL(request.url()).pathname === WHO_PATH;
  const onAsked = (request: Request) => {
    if (isCheck(request)) asked += 1;
  };
  const onAnswered = (request: Request) => {
    if (isCheck(request)) answered += 1;
  };
  page.on("request", onAsked);
  page.on("requestfinished", onAnswered);
  page.on("requestfailed", onAnswered);

  await act();
  await expect(async () => {
    const answeredBefore = answered;
    expect(answeredBefore).toBeGreaterThan(0);
    expect(await areRegionsReady(page)).toBe(true);
    expect(asked).toBe(answeredBefore);
  }).toPass();

  page.off("request", onAsked);
  page.off("requestfinished", onAnswered);
  page.off("requestfailed", onAnswered);
}

/**
 * 人ごとの区画がすべて操作を受けられるかを、描画が 2 回進んだ後に読む。
 *
 * @param page - ページ
 * @returns すべて受けられれば true
 */
function areRegionsReady(page: Page): Promise<boolean> {
  return page.evaluate(async (selector) => {
    // React は、受け持った要素に、この名前で始まる値を付ける。
    const isReady = [...document.querySelectorAll(selector)].every((region) =>
      Object.keys(region).some((key) => key.startsWith("__reactProps$")),
    );
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });

    return isReady;
  }, REGION);
}

/**
 * 画面に戻ってきたことにし、見ている人を確かめた答えが返るまで待つ。
 *
 * @param page - ページ
 */
export async function comeBackConfirmed(page: Page): Promise<void> {
  await Promise.all([page.waitForResponse(`**${WHO_PATH}`), comeBack(page)]);
}

/**
 * 見ている人を確かめる通信の答えを、渡すまで止める。
 *
 * @param page - ページ
 * @returns 止めた数を読む関数と、答えを渡し、取りに行った分が終わるまで待つ関数。渡した後の確認は止めない
 */
export async function holdChecks(page: Page) {
  const { promise: released, resolve: pass } = Promise.withResolvers<void>();
  const fetching = new Set<Promise<APIResponse>>();
  let isReleased = false;
  let arrived = 0;
  await page.route(`**${WHO_PATH}`, async (route) => {
    if (isReleased) return route.fallback();
    const fetched = route.fetch({ maxRetries: RESET_RETRIES });
    fetching.add(fetched);
    const response = await fetched;
    arrived += 1;
    await released;
    await route.fulfill({ response });
  });

  return {
    count: () => arrived,
    release: async () => {
      isReleased = true;
      pass();
      await Promise.allSettled(fetching);
    },
  };
}

/**
 * 画面の時計を止める。応答の遅さで、アプリの待つ期限を過ぎさせない。
 *
 * @remarks
 * 止めるときに、時計が 3 秒ほど進む。動かし直すのは、呼んだ側がする。
 *
 * @param page - ページ
 */
export async function pauseClock(page: Page): Promise<void> {
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 3_000);
}

/**
 * 定義の画面で、条件をすべて入れて、確認から送る。
 *
 * @param page - 定義の画面を開いたページ
 * @param code - キャンペーンコード
 */
export async function defineCampaign(page: Page, code: string): Promise<void> {
  await page.getByRole("textbox", { name: "キャンペーンコード" }).fill(code);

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

  await page.getByRole("spinbutton", { name: "総枚数の上限" }).fill("1000");
  await page.getByRole("spinbutton", { name: "1 人あたりの上限" }).fill("1");

  await page.getByRole("button", { name: "内容を確認する" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "定義する" }).click();
}

/** 止めた Server Action の要求 1 件。 */
export type HeldAction = {
  /** 要求が届くまで待つ。 */
  readonly arrived: Promise<void>;
  /** 要求をサーバーへ渡し、応答を画面へ返す。Cookie を渡すと、いまの Cookie の代わりに載せる。 */
  readonly release: (cookie?: string) => Promise<void>;
};

/** 1 つのタブの、記録する要求と送る要求。 */
export type HeldSubmission = { readonly reserve: HeldAction; readonly send: HeldAction };

/**
 * タブが次に送る操作を止め、記録する要求と送る要求を、別々に進められるようにする。
 *
 * @param page - タブ
 * @param screen - 送る画面
 * @returns 止めた 2 つの要求
 */
export async function holdSubmission(page: Page, { path }: Screen): Promise<HeldSubmission> {
  const steps = [holdAction(), holdAction()] as const;
  const waiting = [...steps];

  await page.route(`**${path}`, (route) => {
    const step = route.request().method() === "POST" ? waiting.shift() : undefined;

    return step === undefined ? route.continue() : step.take(route);
  });

  return { reserve: steps[0], send: steps[1] };
}

/**
 * タブが次に送る Server Action の要求 1 件を、どの画面から出ても止める。
 *
 * @param page - タブ
 * @returns 止めた要求
 */
export async function holdNextAction(page: Page): Promise<HeldAction> {
  const step = holdAction();
  let isTaken = false;

  await page.route("**/*", async (route) => {
    if (isTaken || route.request().headers()["next-action"] === undefined) {
      await route.fallback();
      return;
    }

    isTaken = true;
    step.take(route);
  });

  return step;
}

/**
 * 要求 1 件を止める場所を作る。
 *
 * @returns 止めた要求と、そこへ要求を渡す関数
 */
function holdAction(): HeldAction & { readonly take: (route: Route) => void } {
  const { promise, resolve } = Promise.withResolvers<Route>();

  return {
    arrived: promise.then(() => undefined),
    release: async (cookie) => {
      const route = await promise;
      const headers = route.request().headers();

      await route.fulfill({
        response: await route.fetch(
          cookie === undefined
            ? { maxRetries: RESET_RETRIES }
            : { headers: { ...headers, cookie }, maxRetries: RESET_RETRIES },
        ),
      });
    },
    take: resolve,
  };
}

/**
 * ブラウザがいま持つ Cookie を、要求に載せる形で読む。
 *
 * @param context - ブラウザの文脈
 * @returns `Cookie` の値
 */
export async function cookieOf(context: BrowserContext): Promise<string> {
  return (await context.cookies()).map(({ name, value }) => `${name}=${value}`).join("; ");
}

/**
 * 成立を見せたことが、これから新しく記録されるのを待てるようにする。
 *
 * @remarks
 * 知らせの応答では待たない。前の画面の知らせへの応答が後から届くと、それで待ち終わってしまう。
 *
 * @param context - ブラウザの文脈
 * @returns 新しい記録が Cookie に書かれるまで待つ関数
 */
export async function watchShown(context: BrowserContext): Promise<() => Promise<void>> {
  const before = await shownRecordsOf(context);

  return () =>
    expect
      .poll(async () => (await shownRecordsOf(context)).filter((name) => !before.includes(name)))
      .not.toEqual([]);
}

/**
 * ブラウザから、送信の記録をすべて消す。
 *
 * @param context - ブラウザの文脈
 */
export async function forgetRecords(context: BrowserContext): Promise<void> {
  await context.clearCookies({ name: RECORD_NAME });
}

/**
 * 成立を見せた記録の、Cookie の名前を読む。
 *
 * @param context - ブラウザの文脈
 * @returns 名前
 */
async function shownRecordsOf(context: BrowserContext): Promise<string[]> {
  const names = (await context.cookies()).map(({ name }) => name);

  return names.filter((name) => SHOWN_RECORD_NAME.test(name));
}

/**
 * 発行の条件を入れて、確認から送る。
 *
 * @param page - ページ
 * @param confirm - 確認の中で押すボタンの名前
 * @param category - 対象のカテゴリの名前。省くと全商品を対象にする
 */
export async function issue(page: Page, confirm: string, category?: string): Promise<void> {
  await page
    .getByRole("group", { name: "値引きの種類" })
    .getByText("定額", { exact: true })
    .click();
  await page.getByRole("textbox", { name: "値引き額（ドル）" }).fill("5.00");
  await page
    .getByRole("group", { name: "対象の範囲" })
    .getByText(category === undefined ? "全商品" : "特定のカテゴリ", { exact: true })
    .click();
  if (category !== undefined) {
    await page.getByRole("combobox", { name: "カテゴリ" }).selectOption({ label: category });
  }
  await page.getByLabel("有効期限", { exact: true }).fill("2030-12-31T23:00");
  await visibleButton(page, "内容を確認する").click();
  await page.getByRole("alertdialog").getByRole("button", { name: confirm, exact: true }).click();
}
