// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ImageChange } from "../../../lib/comparison";
import {
  dropSent,
  EMPTY_REVIEW,
  isAccepted,
  markSeen,
  outgoingComments,
  type Review,
  removeComment,
  setAccepted,
  writeComment,
} from "../review/review";
import type { useReview as UseReview } from "./use-review";

const image: ImageChange = { path: "a.png", kind: "changed", before: "x1", after: "x2" };
const other: ImageChange = { path: "b.png", kind: "added", before: null, after: "y2" };
const pointers = { before: "p1", after: "p2" };
const KEY = "vrt-compare-review:owner/name#7:";

let useReview: typeof UseReview;

beforeEach(async () => {
  window.localStorage.clear();
  vi.resetModules();
  ({ useReview } = await import("./use-review"));
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Shown = { readonly result: { readonly current: ReturnType<typeof UseReview> } };

function open(repository = "owner/name", pullRequest = 7) {
  return renderHook(() => useReview(repository, pullRequest));
}

function change({ result }: Shown, apply: (review: Review) => Review): void {
  act(() => result.current.changeReview(apply));
}

function write(shown: Shown, target: ImageChange, text: string): void {
  change(shown, (review) => writeComment(review, pointers, target, text));
}

const { removeItem, setItem: storeItem } = Storage.prototype;

function tell(key: string | null, newValue: string | null): void {
  if (key === null) window.localStorage.clear();
  if (key !== null && newValue === null) removeItem.call(window.localStorage, key);
  if (key !== null && newValue !== null) storeItem.call(window.localStorage, key, newValue);
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key, newValue }));
  });
}

function fill() {
  return vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("満杯", "QuotaExceededError");
  });
}

describe("useReview", () => {
  // ----- 正常系 -----
  it("1 文字打つたびに残し、開き直すと、コメントも承認も、見たことも、消したものも戻る", () => {
    const shown = open();
    expect(shown.result.current).toMatchObject({ review: EMPTY_REVIEW, saved: true });

    const stored = () => JSON.parse(window.localStorage.getItem(`${KEY}a.png`) ?? "{}");
    write(shown, image, "余");
    expect(stored().comments.text).toBe("余");
    write(shown, image, "余白");
    expect(stored().comments.text).toBe("余白");
    write(shown, other, "追加");
    change(shown, (current) => removeComment(current, other));
    change(shown, (current) => markSeen(setAccepted(current, image, true), image));
    const { review } = shown.result.current;
    shown.unmount();

    expect(review.comments["a.png"]).toEqual({
      text: "余白",
      before: { pointer: "p1", sha: "x1" },
      after: { pointer: "p2", sha: "x2" },
    });
    expect(review.removed["b.png"]?.text).toBe("追加");
    expect(open().result.current).toMatchObject({ review, saved: true });
  });

  it("書いたものを全部消した画像は、保存先にも残さない", () => {
    const shown = open();
    write(shown, image, "余白");
    write(shown, image, "");

    expect(window.localStorage).toHaveLength(0);
  });

  it.each([
    { name: "別の PR", repository: "owner/name", pullRequest: 8 },
    { name: "番号の先頭が同じ PR", repository: "owner/name", pullRequest: 71 },
    { name: "別のリポジトリの同じ番号", repository: "owner/other", pullRequest: 7 },
  ])("$nameの内容は混ざらない", ({ repository, pullRequest }) => {
    write(open(), image, "余白");

    expect(open(repository, pullRequest).result.current.review).toEqual(EMPTY_REVIEW);
  });

  it("2 つのタブで別の画像に書いても、後から保存した方が、もう片方を消さない", () => {
    const [first, second] = [open(), open()];

    write(first, image, "余白");
    write(second, other, "追加");

    expect(Object.keys(open().result.current.review.comments).sort()).toEqual(["a.png", "b.png"]);
  });

  it("別のタブが同じ画像を書き直していれば、知らせが届く前の片付けでも、その文を消さない", () => {
    const [first, second] = [open(), open()];
    write(first, image, "余白");
    const sent = outgoingComments(first.result.current.review, [image]);
    write(second, image, "余白が違う");

    change(first, (review) => dropSent(review, sent));

    expect(open().result.current.review.comments["a.png"]?.text).toBe("余白が違う");
    expect(first.result.current.review.comments["a.png"]?.text).toBe("余白が違う");
  });

  it("別のタブで変えた画像だけを取り込み、自分では書き戻さない", () => {
    const shown = open();
    write(shown, image, "余白");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const comments = { text: "追加", before: null, after: { pointer: "p2", sha: "y2" } };

    tell(`${KEY}b.png`, JSON.stringify({ comments }));
    expect(shown.result.current.review.comments).toMatchObject({
      "a.png": { text: "余白" },
      "b.png": comments,
    });

    tell(`${KEY}a.png`, null);
    expect(Object.keys(shown.result.current.review.comments)).toEqual(["b.png"]);
    expect(setItem).not.toHaveBeenCalled();
  });

  it.each([
    { name: "ほかの PR", key: "vrt-compare-review:owner/name#71:a.png", value: '{"seen":"x"}' },
    { name: "すべてを消した", key: null, value: null },
    { name: "読めない内容", key: `${KEY}a.png`, value: "壊れた文字" },
  ])("$name 知らせでは、見せている内容を変えない", ({ key, value }) => {
    const shown = open();
    write(shown, image, "余白");
    const { review } = shown.result.current;

    tell(key, value);

    expect(shown.result.current.review).toEqual(review);
  });

  it("画面を離れたら、別のタブの変更を受け取らない", () => {
    const removeListener = vi.spyOn(window, "removeEventListener");
    const addListener = vi.spyOn(window, "addEventListener");
    const { unmount } = open();
    const added = addListener.mock.calls.find(([type]) => type === "storage");

    unmount();

    expect(removeListener).toHaveBeenCalledWith("storage", added?.[1]);
  });

  // ----- 異常系 -----
  it.each(["壊れた文字", "7", "null", '{"comments":null}', '{"comments":{"text":7}}'])(
    "残してある内容 %s を読めなければ、空として見せ、上書きせずに、保存できないと伝える",
    (stored) => {
      window.localStorage.setItem(`${KEY}a.png`, stored);
      const shown = open();
      expect(shown.result.current.review).toEqual(EMPTY_REVIEW);

      write(shown, image, "余白");
      write(shown, other, "追加");

      expect(shown.result.current).toMatchObject({
        review: { comments: { "a.png": { text: "余白" } } },
        saved: false,
      });
      expect(window.localStorage.getItem(`${KEY}a.png`)).toBe(stored);
      expect(window.localStorage.getItem(`${KEY}b.png`)).toContain("追加");
    },
  );

  it("保存できなければ伝え、別の PR を開いて戻っても残す。また保存できたら、伝えるのをやめる", () => {
    const full = fill();
    const shown = open();
    write(shown, image, "余白");
    expect(shown.result.current.saved).toBe(false);
    shown.unmount();

    const another = open("owner/name", 8);
    expect(another.result.current).toMatchObject({ review: EMPTY_REVIEW, saved: true });

    const reopened = open();
    expect(reopened.result.current).toMatchObject({
      review: { comments: { "a.png": { text: "余白" } } },
      saved: false,
    });

    full.mockRestore();
    write(reopened, image, "余白が違う");
    expect(reopened.result.current.saved).toBe(true);
    expect(window.localStorage.getItem(`${KEY}a.png`)).toContain("余白が違う");
  });

  it("保存できなかった文を送った後の片付けでも、別のタブが保存した文は消さず、それを見せる", () => {
    const full = fill();
    const shown = open();
    write(shown, image, "長い文");
    change(shown, (current) => setAccepted(current, image, true));
    const sent = outgoingComments(shown.result.current.review, [image]);
    full.mockRestore();
    const comments = { text: "別の文", before: null, after: { pointer: "p2", sha: "x2" } };
    window.localStorage.setItem(`${KEY}a.png`, JSON.stringify({ comments }));

    change(shown, (current) => dropSent(current, sent));

    const { review, saved } = shown.result.current;
    expect(review.comments["a.png"]).toEqual(comments);
    expect(isAccepted(review, image)).toBe(true);
    expect(saved).toBe(true);
    expect(open().result.current.review).toEqual(review);
  });

  it("保存先が壊れた知らせを受けたら、何も書かなくても、見せている文を残し、保存できないと伝える", () => {
    const shown = open();
    write(shown, image, "余白");

    tell(`${KEY}a.png`, "壊れた文字");

    expect(shown.result.current.saved).toBe(false);
    shown.unmount();
    expect(open().result.current.review.comments["a.png"]?.text).toBe("余白");
  });

  it("壊れた保存先の代わりに持っている文は、送った後に片付ける", () => {
    window.localStorage.setItem(`${KEY}a.png`, "壊れた文字");
    const shown = open();
    write(shown, image, "余白");

    change(shown, (review) => dropSent(review, outgoingComments(review, [image])));

    expect(shown.result.current).toMatchObject({ review: EMPTY_REVIEW, saved: false });
  });

  it("保存できていない文を消しても、戻せる文は、別のタブの文ではなく、消した文にする", () => {
    const shown = open();
    const full = fill();
    write(shown, image, "長い文");
    full.mockRestore();
    const comments = { text: "別の文", before: null, after: { pointer: "p2", sha: "x2" } };
    window.localStorage.setItem(`${KEY}a.png`, JSON.stringify({ comments }));

    change(shown, (review) => removeComment(review, image));

    expect(shown.result.current.review.removed["a.png"]?.text).toBe("長い文");
  });

  it("開いている間に保存先の 1 件が壊れても、書いた文を見せたまま、保存できないと伝える", () => {
    const shown = open();
    write(shown, image, "余白");
    window.localStorage.setItem(`${KEY}a.png`, "壊れた文字");

    write(shown, other, "追加");

    expect(shown.result.current).toMatchObject({
      review: { comments: { "a.png": { text: "余白" }, "b.png": { text: "追加" } } },
      saved: false,
    });
    expect(window.localStorage.getItem(`${KEY}a.png`)).toBe("壊れた文字");
  });

  it("保存できていない画像は、別のタブの変更で上書きしない", () => {
    fill();
    const shown = open();
    write(shown, image, "余白");

    tell(`${KEY}a.png`, '{"seen":"x"}');

    expect(shown.result.current.review.comments["a.png"]?.text).toBe("余白");
  });

  it("保存先を使うことを禁じられていても、空から始め、書いたものは見せる", () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("禁止", "SecurityError");
    });
    const shown = open();
    expect(shown.result.current.review).toEqual(EMPTY_REVIEW);

    write(shown, image, "余白");

    expect(shown.result.current).toMatchObject({
      review: { comments: { "a.png": { text: "余白" } } },
      saved: false,
    });
  });
});
