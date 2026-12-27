// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ImageChange } from "../../../lib/comparison";
import { EMPTY_REVIEW, setAccepted } from "../review/review";
import { useReview } from "./use-review";

const image: ImageChange = { path: "a.png", kind: "changed", before: "x1", after: "x2" };
const accepted = setAccepted(EMPTY_REVIEW, image, true);
const KEY = "vrt-compare-review:owner/name#7";

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function accept(result: { readonly current: ReturnType<typeof useReview> }): void {
  act(() => result.current.changeReview((review) => setAccepted(review, image, true)));
}

describe("useReview", () => {
  // ----- 正常系 -----
  it("変えた内容をすぐに残し、開き直すと続きから始まる", () => {
    const { result, unmount } = renderHook(() => useReview("owner/name", 7));
    expect(result.current.review).toEqual(EMPTY_REVIEW);

    accept(result);
    unmount();

    const reopened = renderHook(() => useReview("owner/name", 7)).result.current;
    expect(reopened).toMatchObject({ review: accepted, saved: true });
  });

  it.each([
    { name: "別の PR", repository: "owner/name", pullRequest: 8 },
    { name: "別のリポジトリの同じ番号", repository: "owner/other", pullRequest: 7 },
  ])("$nameの内容は混ざらない", ({ repository, pullRequest }) => {
    accept(renderHook(() => useReview("owner/name", 7)).result);

    const { result } = renderHook(() => useReview(repository, pullRequest));

    expect(result.current.review).toEqual(EMPTY_REVIEW);
  });

  it("別のタブで変えた内容を取り込む。ほかの PR のものは取り込まない", () => {
    const { result } = renderHook(() => useReview("owner/name", 7));
    const newValue = JSON.stringify(accepted);

    act(() => window.dispatchEvent(new StorageEvent("storage", { key: `${KEY}1`, newValue })));
    expect(result.current.review).toEqual(EMPTY_REVIEW);

    act(() => window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue })));
    expect(result.current.review).toEqual(accepted);
  });

  it("画面を離れたら、別のタブの変更を受け取らない", () => {
    const removeListener = vi.spyOn(window, "removeEventListener");
    const addListener = vi.spyOn(window, "addEventListener");
    const { unmount } = renderHook(() => useReview("owner/name", 7));
    const added = addListener.mock.calls.find(([type]) => type === "storage");

    unmount();

    expect(removeListener).toHaveBeenCalledWith("storage", added?.[1]);
  });

  // ----- 異常系 -----
  it.each(["壊れた文字", "7", "null"])("残してある内容が %s でも、空から始める", (stored) => {
    window.localStorage.setItem(KEY, stored);

    expect(renderHook(() => useReview("owner/name", 7)).result.current.review).toEqual(
      EMPTY_REVIEW,
    );
  });

  it("保存できなければ伝え、画面の内容は残す。また保存できたら、伝えるのをやめる", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("満杯", "QuotaExceededError");
    });
    const { result } = renderHook(() => useReview("owner/name", 7));

    accept(result);
    expect(result.current).toMatchObject({ review: accepted, saved: false });

    setItem.mockRestore();
    act(() => result.current.changeReview((review) => setAccepted(review, image, false)));
    expect(result.current.saved).toBe(true);
  });

  it("読み出しを禁じられていても、空から始める", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("禁止", "SecurityError");
    });

    expect(renderHook(() => useReview("owner/name", 7)).result.current.review).toEqual(
      EMPTY_REVIEW,
    );
  });
});
