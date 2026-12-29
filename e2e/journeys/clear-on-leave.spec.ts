import type { Page } from "@playwright/test";

import { expect, test } from "../lib/test";

/**
 * 画面を離れて戻ったとき、離れる前に捨てた中身が、どの描画の時点でも見えないかを測る。
 *
 * @remarks
 * 描画の直前（requestAnimationFrame）と DOM が変わった直後（MutationObserver）の両方で、
 * 見えている欄の中身を読む。戻った後に落ち着いた画面だけを見ると、一瞬だけ見えた物を見落とす。
 */

declare global {
  interface Window {
    /** 中身が見えた時の記録。 */
    __seen: { readonly probe: string; readonly part: string; readonly by: string }[];
    /** 復元した文書なら true。 */
    __persisted: boolean | null;
    /** 描画の直前に読んだ回数。 */
    __frames: number;
    /** この文書の印。戻った先が同じ文書かを見る。 */
    __document: number;
  }
}

const NAMES = ["keep-on", "keep-off", "state-on", "state-off", "both-on", "both-off"] as const;
const FILLED = "probe-filled";

test.beforeEach(async ({ page }) => {
  await page.addInitScript((filled) => {
    window.__seen = [];
    window.__persisted = null;
    window.__frames = 0;
    window.__document = Math.random();

    const read = (by: string) => {
      for (const form of document.querySelectorAll<HTMLElement>("[data-probe]")) {
        for (const part of form.querySelectorAll("textarea, input, p")) {
          const text =
            part instanceof HTMLTextAreaElement || part instanceof HTMLInputElement
              ? part.value
              : (part.textContent ?? "");
          if (part.checkVisibility() && text.includes(filled)) {
            window.__seen.push({
              probe: form.dataset["probe"] ?? "",
              part: part.tagName.toLowerCase(),
              by,
            });
          }
        }
      }
    };
    const everyFrame = () => {
      window.__frames += 1;
      read("frame");
      requestAnimationFrame(everyFrame);
    };

    requestAnimationFrame(everyFrame);
    new MutationObserver(() => read("mutation")).observe(document, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    });
    window.addEventListener("pageshow", (event) => {
      window.__persisted = event.persisted;
      read("pageshow");
    });
    window.addEventListener("popstate", () => read("popstate"));
  }, FILLED);
});

/** 欄をすべて埋める。 */
async function fillAll(page: Page): Promise<void> {
  await page.goto("/about");
  for (const name of NAMES) {
    await expect(async () => {
      await page.getByRole("button", { name: `入れる ${name}`, exact: true }).click();
      await expect(page.locator(`[data-probe="${name}"] p`)).toHaveText(FILLED, { timeout: 1000 });
    }).toPass();
  }
}

/** 記録を空にする。 */
async function forget(page: Page): Promise<number> {
  return page.evaluate(() => {
    window.__seen = [];
    window.__frames = 0;
    return window.__document;
  });
}

/** 戻った後、描画が落ち着くまで待って、見えた物をまとめて返す。 */
async function collect(page: Page, before: number, label: string): Promise<string[]> {
  await expect(page.locator('[data-probe="both-off"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__frames)).toBeGreaterThan(60);
  const { seen, persisted, sameDocument } = await page.evaluate((id) => {
    return {
      seen: window.__seen.map(({ probe, part, by }) => `${probe} ${part} ${by}`),
      persisted: window.__persisted,
      sameDocument: window.__document === id,
    };
  }, before);
  const kinds = [...new Set(seen)].sort();

  test.info().annotations.push({
    type: "measured",
    description: JSON.stringify({ label, persisted, sameDocument, kinds }),
  });
  process.stdout.write(
    `MEASURED ${test.info().project.name} ${JSON.stringify({ label, persisted, sameDocument, kinds })}\n`,
  );

  return kinds;
}

test("アプリの中で移って戻る", async ({ page }) => {
  await fillAll(page);
  await page.getByRole("link", { name: "確かめのために移る" }).click();
  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.locator('[data-probe="both-off"]')).toBeHidden();
  const before = await forget(page);
  await page.goBack();
  const kinds = await collect(page, before, "in-app");

  expect(kinds.filter((kind) => kind.startsWith("keep-")).length).toBeGreaterThan(0);
  expect(kinds.filter((kind) => kind.startsWith("both-"))).toEqual([]);
});

test("別の文書へ移って戻る", async ({ page }) => {
  await fillAll(page);
  const before = await forget(page);
  await page.goto("/robots.txt");
  await page.goBack();
  const kinds = await collect(page, before, "document");

  expect(kinds.filter((kind) => kind.startsWith("both-"))).toEqual([]);
});

test("読み込み直す", async ({ page }) => {
  await fillAll(page);
  const before = await forget(page);
  await page.reload();
  const kinds = await collect(page, before, "reload");

  expect(kinds.filter((kind) => kind.startsWith("both-"))).toEqual([]);
});
