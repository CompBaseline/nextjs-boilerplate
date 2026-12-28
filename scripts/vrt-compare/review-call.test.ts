import { describe, expect, it } from "vitest";

import { readReleaseCall, readReviewCall } from "./review-call";

const SHA = "a".repeat(40);
const comment = { path: "a.png", text: "余白", before: null, after: { pointer: SHA, sha: SHA } };
const accepted = [{ path: "a.png", before: null, after: SHA }];

function body(change: object, comments: readonly object[] = [comment]): string {
  return JSON.stringify({ key: "7:a:b", comments, accepted: [], ...change });
}

describe("readReviewCall", () => {
  // ----- 正常系 -----
  it.each([
    { name: "コメントだけ", comments: [comment], accepted: [] },
    { name: "承認だけ", comments: [], accepted },
    { name: "両方", comments: [comment], accepted },
    { name: "どちらも無い", comments: [], accepted: [] },
    {
      name: "別々の画像への 2 件",
      comments: [comment, { ...comment, path: "b.png" }],
      accepted: [],
    },
  ])("$name の投稿を読む", (call) => {
    expect(readReviewCall(body({ accepted: call.accepted }, call.comments))).toEqual({
      key: "7:a:b",
      comments: call.comments,
      accepted: call.accepted,
    });
  });

  // ----- 異常系 -----
  it.each([
    { name: "空白だけのコメント", text: body({}, [{ ...comment, text: " \n" }]) },
    {
      name: "SHA でない版",
      text: body({}, [{ ...comment, after: { pointer: "main", sha: SHA } }]),
    },
    {
      name: "前後に余計な文字の付いた SHA",
      text: body({}, [{ ...comment, after: { pointer: SHA, sha: `${SHA}?` } }]),
    },
    { name: "版の無いコメント", text: body({}, [{ ...comment, before: undefined }]) },
    { name: "前後のどちらの画像も無いコメント", text: body({}, [{ ...comment, after: null }]) },
    { name: "SHA でない承認", text: body({ accepted: [{ ...accepted[0], after: "x" }] }) },
    { name: "承認の有無を書いていない投稿", text: body({ accepted: undefined }) },
    { name: "同じ画像への 2 件", text: body({}, [comment, { ...comment, text: "色" }]) },
    {
      name: "同じ画像の、違う版への 2 件",
      text: body({}, [comment, { ...comment, after: { pointer: "b".repeat(40), sha: SHA } }]),
    },
    {
      name: "同じ画像の、違う中身への 2 件",
      text: body({}, [
        comment,
        { ...comment, after: { pointer: "b".repeat(40), sha: "c".repeat(40) } },
      ]),
    },
    { name: "鍵の無い投稿", text: body({ key: undefined }) },
    { name: "JSON でない本文", text: "comments" },
    { name: "読み切れなかった本文", text: null },
  ])("$name は読まない", ({ text }) => {
    expect(readReviewCall(text)).toBeNull();
  });
});

describe("readReleaseCall", () => {
  // ----- 正常系 -----
  it("手放す回を読む", () => {
    expect(readReleaseCall('{"opening":3}')).toBe(3);
  });

  // ----- 異常系 -----
  it.each([null, "", "null", "{}", '{"opening":"3"}'])("%s は読まない", (text) => {
    expect(readReleaseCall(text)).toBeNull();
  });
});
