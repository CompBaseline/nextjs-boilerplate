import type { Page } from "@playwright/test";
import { PLAY_FUNCTION_THREW_EXCEPTION } from "storybook/internal/core-events";

/**
 * story の `play` が投げた例外の文言を読みます。
 *
 * @remarks
 * 描画と操作が終わってから呼びます。返すのは、いま開いているページの記録だけです。
 *
 * @param page - story を開いた preview のページ。
 * @returns 例外の文言。`play` が投げていないか、`play` を持たない story では空。
 * @throws channel から記録を読めない場合。空を返すと、失敗した story が検査を通ってしまう。
 */
export async function readPlayFailures(page: Pick<Page, "evaluate">): Promise<string[]> {
  return page.evaluate((event) => {
    const channel = (
      globalThis as unknown as {
        __STORYBOOK_ADDONS_CHANNEL__?: {
          last?: (eventName: string) => { message: string }[] | undefined;
        };
      }
    ).__STORYBOOK_ADDONS_CHANNEL__;

    if (typeof channel?.last !== "function") {
      throw new Error(
        "Storybook の channel から play の例外を読めません。Storybook の版が上がって形が変わって" +
          "いないか確かめてください。",
      );
    }

    return (channel.last(event) ?? []).map(({ message }) => message);
  }, PLAY_FUNCTION_THREW_EXCEPTION);
}
