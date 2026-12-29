import { expect, test } from "@playwright/test";

import { CONSENT_CHOICE, CONSENT_COOKIE_NAME, toConsentCookieValue } from "@/model/consent";

import {
  forgetRecord,
  PROBE_NAMES,
  readRecord,
  reportRecord,
  watchProbes,
} from "../lib/leave-record";

/**
 * 凍らせた文書をそのまま戻したとき（bfcache）、捨てた中身が見えないかを測る。
 *
 * @remarks
 * Playwright は既定で bfcache を止めるので、起動の引数と設定で使わせる。使われなかったときは、
 * 測れていないことが分かるように飛ばす。
 *
 * 戻った文書は Playwright の操作を受けられないことがあるので、記録は同じ origin の別のページから読む。
 * 通信に割り込む共通の `test` は使わない。
 */

const FILLED = "probe-filled";
const SETTLED_FRAMES = 60;

test.use({
  launchOptions: async ({ browserName }, use) => {
    if (browserName === "chromium") {
      await use({ ignoreDefaultArgs: ["--disable-back-forward-cache"] });
    } else if (browserName === "firefox") {
      await use({
        firefoxUserPrefs: {
          "browser.sessionhistory.max_total_viewers": 4,
          "fission.bfcacheInParent": true,
        },
      });
    } else {
      await use({});
    }
  },
});

test("凍らせた文書へ戻る", async ({ baseURL, context, page }) => {
  await context.addCookies([
    { name: CONSENT_COOKIE_NAME, value: toConsentCookieValue(CONSENT_CHOICE.denied), url: baseURL },
  ]);
  const reader = await context.newPage();
  await reader.goto("/robots.txt");
  await watchProbes(page);
  await page.bringToFront();
  await page.goto("/about");
  for (const name of PROBE_NAMES) {
    await expect(async () => {
      await page.getByRole("button", { name: `入れる ${name}`, exact: true }).click();
      await expect(page.locator(`[data-probe="${name}"] p`)).toHaveText(FILLED, { timeout: 1000 });
    }).toPass();
  }
  const before = await forgetRecord(page);
  await page.goto("/robots.txt");
  // 戻ると、この呼び出しの答えは届かないことがある。
  page.evaluate(() => history.back()).catch(() => undefined);

  await expect
    .poll(async () => {
      const record = await readRecord(reader);

      return record !== null && record.persisted !== null && record.frames >= SETTLED_FRAMES;
    })
    .toBe(true);
  const record = await readRecord(reader);
  if (record === null) throw new Error("記録がありません");
  reportRecord(test.info().project.name, "frozen", record, before);
  test.skip(record.persisted !== true, "bfcache が使われなかったので、測れていない");

  expect(record.seen.filter((one) => one.startsWith("keep-")).length).toBeGreaterThan(0);
  expect(record.seen.filter((one) => one.startsWith("both-") && one.includes(FILLED))).toEqual([]);
});
