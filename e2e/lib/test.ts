// 通常の画面・巡回で使う test。ブラウザー異常の監視とログイン済み状態の準備を持つ
// （見張りを spec ごとに書かせない理由は [README](../README.md#what-counts-as-an-anomaly)）。
import { test as base, expect, type Page } from "@playwright/test";

import { CONSENT_CHOICE, CONSENT_COOKIE_NAME, toConsentCookieValue } from "@/model/consent";

import {
  type BrowserProblem,
  type CspViolation,
  formatCspViolation,
  formatProblems,
  isCancelledNavigation,
  isReportableConsoleError,
  isServerError,
  isTransportFailure,
  isViewerCheckRefusedOnLeaving,
} from "./browser-errors";
import {
  type ScreenSession,
  TEST_SESSION_ISSUED_STATUS,
  TEST_SESSION_PATH,
  testSessionRequest,
} from "./dev-session.js";

/** 画像の代わりに返す 1×1 の PNG。配信元を差し替える理由は [README](../README.md#images-are-replaced)。 */
const PLACEHOLDER_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

type Fixtures = {
  /** session の在る状態を作る。省くと、ログイン済みの一般利用者になる。 */
  signIn: (session?: ScreenSession) => Promise<void>;
};

declare global {
  interface Window {
    /** ブラウザ側の購読が違反を渡してくる口。初期化 script の中から呼ぶため window に置く。 */
    readonly __reportCspViolation?: (violation: CspViolation) => void;
  }
}

/**
 * 違反を受け取る口の名前。
 *
 * @remarks
 * 初期化 script は文字列化してブラウザへ渡されるため、その中では定数を参照できず名前を直接書く。
 * `satisfies` で window の宣言と同じ綴りであることを型に確かめさせる。
 */
const CSP_VIOLATION_BINDING = "__reportCspViolation" satisfies keyof Window;

export const test = base.extend<Fixtures>({
  page: async ({ page, baseURL }, use) => {
    const problems: BrowserProblem[] = [];

    page.on("console", (message) => {
      if (isReportableConsoleError(message.type(), message.args().length)) {
        problems.push({ kind: "console", detail: message.text() });
      }
    });
    page.on("pageerror", (error) => {
      const detail = error.stack ?? error.message;
      const { origin } = new URL(page.url());

      if (
        !isCancelledNavigation(detail, origin) &&
        !isViewerCheckRefusedOnLeaving(detail, origin)
      ) {
        problems.push({ kind: "exception", detail });
      }
    });
    page.on("requestfailed", (request) => {
      const errorText = request.failure()?.errorText;

      if (isTransportFailure(errorText)) {
        problems.push({
          kind: "request",
          detail: `${request.method()} ${request.url()} — ${errorText}`,
        });
      }
    });
    page.on("response", (response) => {
      if (isServerError(response.status())) {
        problems.push({ kind: "request", detail: `${response.status()} ${response.url()}` });
      }
    });

    // document のイベントで受ける。購読は文書ごとに張り直す必要があり、Playwright の
    // 初期化 script がそれを持つ。
    await page.exposeBinding(CSP_VIOLATION_BINDING, (_source, violation: CspViolation) => {
      problems.push({ kind: "csp", detail: formatCspViolation(violation) });
    });
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (event) => {
        window.__reportCspViolation?.({
          violatedDirective: event.violatedDirective,
          blockedURI: event.blockedURI,
          sourceFile: event.sourceFile,
          lineNumber: event.lineNumber,
        });
      });
    });

    // 同意を尋ねる面は選び終えるまで画面を覆う。拒否の側で始める理由は
    // [README](../README.md#consent-starts-already-chosen)。
    await page.context().addCookies([
      {
        name: CONSENT_COOKIE_NAME,
        value: toConsentCookieValue(CONSENT_CHOICE.denied),
        url: baseURL,
      },
    ]);

    // 宛先ではなく**絵であること**で判る。配信元は設定の値で、ここへ書き写すと変えたときに
    // 古い宛先だけを見張り続ける。最適化を通す経路も通さない経路も同じ扱いになる。
    await page.route("**/*", (route) =>
      route.request().resourceType() === "image"
        ? route.fulfill({ contentType: "image/png", body: PLACEHOLDER_PNG })
        : route.continue(),
    );

    await use(page);

    // テスト本体の実行後に、画面の操作中に集めたブラウザー異常をまとめて判定する。
    expect(
      formatProblems(problems),
      "ブラウザが異常を報告しました。hydration の不一致・描画中の例外・通信の失敗・CSP 違反のいずれかです",
    ).toBe("");
  },

  signIn: async ({ page }, use) => {
    await use(async (session) => {
      const response = await page.request.post(TEST_SESSION_PATH, {
        data: testSessionRequest(session),
      });

      // 開いていない環境では 404 が返る。ログインできないまま先へ進むと、保護ルートの検証が
      // 「ログインへ飛ばされた」を正常として読んでしまう。
      expect(response.status(), `${TEST_SESSION_PATH} が session を発行しませんでした`).toBe(
        TEST_SESSION_ISSUED_STATUS,
      );
    });
  },
});

export { expect };

/** 人ごとの中身の区画のうち、いちばん外側の物。 */
export const REGION =
  '[data-slot="personal-content"]:not([data-slot="personal-content"] [data-slot="personal-content"])';

/** 中身を持つ区画。捨てた区画は、場所だけが残る。 */
export const FILLED_REGION = `${REGION}:has(> *)`;

/** 別の人に替わったときの案内の題。 */
export const VIEWER_CHANGED = "ログインしている人が変わりました。";

/**
 * 中身を捨てた理由の案内を、題で選ぶ。
 *
 * @param page - ページ
 * @param title - 案内の題
 * @returns 案内の題を指すロケーター
 */
export function changeNotice(page: Page, title: string) {
  return page.getByRole("heading", { level: 2, name: title, exact: true });
}

/**
 * 画面に戻ってきたことにし、見ている人を確かめさせる。
 *
 * @remarks
 * cookie が替わった知らせは、届く時がブラウザごとに違う。その知らせに頼らずに確かめさせる。
 *
 * @param page - ページ
 */
export async function comeBack(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}
