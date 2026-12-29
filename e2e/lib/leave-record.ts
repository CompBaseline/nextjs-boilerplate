import type { Page } from "@playwright/test";

/** 戻った後の画面で、見えた物の記録。 */
export type LeaveRecord = {
  /** 欄の名前、欄の種類、中身、読んだきっかけ。 */
  readonly seen: readonly string[];
  /** 凍らせた文書をそのまま戻したなら true。戻る前は null。 */
  readonly persisted: boolean | null;
  /** 描画の直前に読んだ回数。 */
  readonly frames: number;
  /** この文書の印。戻った先が同じ文書かを見る。 */
  readonly document: number;
};

/** 記録を置く、`localStorage` のキー。同じ origin の別のページからも読める。 */
export const LEAVE_RECORD_KEY = "leave-record";

/** 測る欄の名前。 */
export const PROBE_NAMES = [
  "keep-on",
  "keep-off",
  "state-on",
  "state-off",
  "both-on",
  "both-off",
  "both-switch",
  "both-hold",
] as const;

/**
 * 欄の中身を、描画の直前と DOM が変わった直後に読み、記録に残す仕掛けを入れる。
 *
 * @param page - 測るページ
 */
export async function watchProbes(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    // 離れた先の文書が、測る文書の記録を上書きしないようにする。
    if (location.pathname !== "/about") return;

    const seen = new Set<string>();
    const id = Math.random();
    let persisted: boolean | null = null;
    let frames = 0;

    const save = () => {
      localStorage.setItem(
        key,
        JSON.stringify({ seen: [...seen].sort(), persisted, frames, document: id }),
      );
    };
    const read = (by: string) => {
      const before = seen.size;
      for (const form of document.querySelectorAll<HTMLElement>("[data-probe]")) {
        for (const part of form.querySelectorAll("textarea, input, select, p")) {
          const text =
            part instanceof HTMLTextAreaElement ||
            part instanceof HTMLInputElement ||
            part instanceof HTMLSelectElement
              ? part.value
              : (part.textContent ?? "");
          if (part.checkVisibility() && text.startsWith("probe-")) {
            seen.add(`${form.dataset["probe"] ?? ""} ${part.tagName.toLowerCase()} ${text} ${by}`);
          }
        }
      }
      if (seen.size !== before) save();
    };
    const everyFrame = () => {
      frames += 1;
      read("frame");
      if (frames % 10 === 0) save();
      requestAnimationFrame(everyFrame);
    };

    requestAnimationFrame(everyFrame);
    new MutationObserver(() => read("mutation")).observe(document, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    });
    window.addEventListener("leave-record-forget", () => {
      seen.clear();
      frames = 0;
      persisted = null;
      save();
    });
    window.addEventListener("pageshow", (event) => {
      persisted = event.persisted;
      frames = 0;
      read("pageshow");
      save();
    });
    window.addEventListener("popstate", () => read("popstate"));
  }, LEAVE_RECORD_KEY);
}

/**
 * 記録を読む。
 *
 * @param page - 測ったページと同じ origin を開いているページ
 * @returns 記録。まだ無ければ null
 */
export async function readRecord(page: Page): Promise<LeaveRecord | null> {
  const saved = await page.evaluate((key) => localStorage.getItem(key), LEAVE_RECORD_KEY);

  return saved === null ? null : JSON.parse(saved);
}

/**
 * それまでの記録を捨てる。離れる直前に呼ぶ。
 *
 * @param page - 測るページ
 * @returns 捨てた後の記録
 */
export async function forgetRecord(page: Page): Promise<LeaveRecord | null> {
  await page.evaluate(() => window.dispatchEvent(new Event("leave-record-forget")));

  return readRecord(page);
}

/**
 * 見えた物をログに出す。
 *
 * @param project - ブラウザーの名前
 * @param label - 場面の名前
 * @param record - 戻った後の記録
 * @param before - 離れる前の記録
 */
export function reportRecord(
  project: string,
  label: string,
  record: LeaveRecord,
  before: LeaveRecord | null,
): void {
  const { persisted, seen } = record;
  const sameDocument = record.document === before?.document;

  process.stdout.write(
    `MEASURED ${project} ${JSON.stringify({ label, persisted, sameDocument, seen })}\n`,
  );
}
