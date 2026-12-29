import type { Page } from "@playwright/test";
import { Channel } from "storybook/internal/channels";
import { PLAY_FUNCTION_THREW_EXCEPTION, STORY_RENDERED } from "storybook/internal/core-events";
import { afterEach, describe, expect, it } from "vitest";

import { readPlayFailures } from "./play-failure";

const holder = globalThis as unknown as { __STORYBOOK_ADDONS_CHANNEL__?: unknown };

/** channel を持つブラウザに見立てて、`evaluate` に渡された関数をその場で走らせる。 */
function pageWithChannel(channel: unknown) {
  holder.__STORYBOOK_ADDONS_CHANNEL__ = channel;

  return {
    evaluate: async (fn: (arg: unknown) => unknown, arg: unknown) => fn(arg),
  } as unknown as Pick<Page, "evaluate">;
}

describe("readPlayFailures", () => {
  afterEach(() => {
    holder.__STORYBOOK_ADDONS_CHANNEL__ = undefined;
  });

  // ----- 正常系 -----
  it("play が投げた例外の文言を返す", async () => {
    const channel = new Channel({});
    channel.emit(PLAY_FUNCTION_THREW_EXCEPTION, { name: "Error", message: "ボタンがありません" });

    expect(await readPlayFailures(pageWithChannel(channel))).toEqual(["ボタンがありません"]);
  });

  it("例外の後に story が描き切った扱いになっても、文言を返す", async () => {
    const channel = new Channel({});
    channel.emit(PLAY_FUNCTION_THREW_EXCEPTION, { name: "Error", message: "ボタンがありません" });
    channel.emit(STORY_RENDERED, "story-id");

    expect(await readPlayFailures(pageWithChannel(channel))).toEqual(["ボタンがありません"]);
  });

  it("play が投げていなければ空を返す", async () => {
    const channel = new Channel({});
    channel.emit(STORY_RENDERED, "story-id");

    expect(await readPlayFailures(pageWithChannel(channel))).toEqual([]);
  });

  // ----- 異常系 -----
  it("channel が無ければ落とす", async () => {
    await expect(readPlayFailures(pageWithChannel(undefined))).rejects.toThrow(
      /channel から play の例外を読めません/,
    );
  });

  it("channel が記録を読む口を持たなければ落とす", async () => {
    await expect(readPlayFailures(pageWithChannel({}))).rejects.toThrow(
      /channel から play の例外を読めません/,
    );
  });
});
