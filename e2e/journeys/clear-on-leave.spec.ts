import type { Page } from "@playwright/test";

import {
  forgetRecord,
  type LeaveRecord,
  PROBE_NAMES,
  readRecord,
  reportRecord,
  watchProbes,
} from "../lib/leave-record";
import { expect, test } from "../lib/test";

/**
 * 画面を離れて戻ったとき、離れる前に捨てた中身が、どの描画の時点でも見えないかを測る。
 *
 * @remarks
 * `both-on` は WebKit が別の文書から戻ったときに書き戻すと分かっているので、記録だけを残す。
 */

const FILLED = "probe-filled";
const TYPED = "probe-typed";
const SETTLED_FRAMES = 60;

test.beforeEach(async ({ page }) => {
  await watchProbes(page);
});

/** ボタンを押し、欄に中身が入るまで繰り返す。 */
async function press(page: Page, action: string, name: string, text: string): Promise<void> {
  await expect(async () => {
    await page.getByRole("button", { name: `${action} ${name}`, exact: true }).click();
    await expect(page.locator(`[data-probe="${name}"] p`)).toHaveText(text, { timeout: 1000 });
  }).toPass();
}

/** 欄をすべて埋める。 */
async function fillAll(page: Page): Promise<void> {
  await page.goto("/about");
  for (const name of PROBE_NAMES) await press(page, "入れる", name, FILLED);
}

/** 戻った後、描画が落ち着くまで待って、見えた物を返す。 */
async function collect(
  page: Page,
  before: LeaveRecord | null,
  label: string,
): Promise<readonly string[]> {
  await expect(page.locator('[data-probe="both-off"]')).toBeVisible();
  await expect
    .poll(async () => (await readRecord(page))?.frames ?? 0)
    .toBeGreaterThanOrEqual(SETTLED_FRAMES);
  const record = await readRecord(page);
  if (record === null) throw new Error("記録がありません");
  reportRecord(test.info().project.name, label, record, before);

  return record.seen;
}

/** 戻した中身のうち、見えてはいけない欄の物。 */
function leaked(seen: readonly string[]): readonly string[] {
  return seen.filter(
    (one) => one.startsWith("both-") && !one.startsWith("both-on ") && one.includes(FILLED),
  );
}

test("アプリの中で移って戻る", async ({ page }) => {
  await fillAll(page);
  await page.getByRole("link", { name: "確かめのために移る" }).click();
  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.locator('[data-probe="both-off"]')).toBeHidden();
  const before = await forgetRecord(page);
  await page.goBack();
  const seen = await collect(page, before, "in-app");

  expect(seen.filter((one) => one.startsWith("keep-")).length).toBeGreaterThan(0);
  expect(leaked(seen)).toEqual([]);
});

test("別の文書へ移って戻る", async ({ page }) => {
  await fillAll(page);
  const before = await forgetRecord(page);
  await page.goto("/robots.txt");
  await page.goBack();
  const seen = await collect(page, before, "document");

  expect(seen.filter((one) => one.startsWith("keep-on ")).length).toBeGreaterThan(0);
  expect(leaked(seen)).toEqual([]);
});

test("読み込み直す", async ({ page }) => {
  await fillAll(page);
  const before = await forgetRecord(page);
  await page.reload();
  const seen = await collect(page, before, "reload");

  expect(leaked(seen)).toEqual([]);
});

test("戻した欄を打ち直してから、別の文書へ移って戻る", async ({ page }) => {
  await fillAll(page);
  for (const name of ["both-switch", "both-hold"]) await press(page, "打ち直す", name, TYPED);
  await expect(page.locator('[data-probe="both-switch"]')).toHaveAttribute("autocomplete", "on");
  await expect(page.locator('[data-probe="both-hold"]')).toHaveAttribute("autocomplete", "on");
  const before = await forgetRecord(page);
  await page.goto("/robots.txt");
  await page.goBack();
  const seen = await collect(page, before, "retype-document");

  expect(leaked(seen)).toEqual([]);
});
