import { describe, expect, it } from "vitest";

import { PAGE_SIZE, pageOf } from "./paging";

describe("pageOf", () => {
  it.each([
    { index: 0, page: { number: 1, count: 3, start: 0, end: PAGE_SIZE } },
    { index: PAGE_SIZE - 1, page: { number: 1, count: 3, start: 0, end: PAGE_SIZE } },
    { index: PAGE_SIZE, page: { number: 2, count: 3, start: PAGE_SIZE, end: PAGE_SIZE * 2 } },
    {
      index: PAGE_SIZE * 2,
      page: { number: 3, count: 3, start: PAGE_SIZE * 2, end: PAGE_SIZE * 2 + 1 },
    },
  ])("$index 番目の画像は $page.number ページ目に入る", ({ index, page }) => {
    expect(pageOf(index, PAGE_SIZE * 2 + 1)).toEqual(page);
  });

  it("ちょうど埋まるときに、空のページを足さない", () => {
    expect(pageOf(0, PAGE_SIZE).count).toBe(1);
  });

  it("画像が無くても 1 ページと数える", () => {
    expect(pageOf(0, 0)).toEqual({ number: 1, count: 1, start: 0, end: 0 });
  });
});
