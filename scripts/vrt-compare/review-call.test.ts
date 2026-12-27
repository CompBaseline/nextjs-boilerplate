import { describe, expect, it } from "vitest";

import { readApprovalCall, readCommentsCall } from "./review-call";

const SHA = "a".repeat(40);
const comment = { path: "a.png", text: "余白", before: null, after: { pointer: SHA, sha: SHA } };

function body(change: object): string {
  return JSON.stringify({ key: "7:a:b", comments: [{ ...comment, ...change }] });
}

describe("readApprovalCall", () => {
  it("比較の鍵を読む", () => {
    expect(readApprovalCall('{"key":"7:a:b"}')).toEqual({ key: "7:a:b" });
  });

  it.each([null, "", "null", "{}", '{"key":7}'])("%s は読まない", (text) => {
    expect(readApprovalCall(text)).toBeNull();
  });
});

describe("readCommentsCall", () => {
  it("鍵とコメントを読む", () => {
    expect(readCommentsCall(body({}))).toEqual({ key: "7:a:b", comments: [comment] });
  });

  it.each([
    { name: "空白だけのコメント", text: body({ text: " \n" }) },
    { name: "SHA でない版", text: body({ after: { pointer: "main", sha: SHA } }) },
    {
      name: "前後に余計な文字の付いた SHA",
      text: body({ after: { pointer: SHA, sha: `${SHA}?` } }),
    },
    { name: "版の無いコメント", text: body({ before: undefined }) },
    { name: "0 件のコメント", text: '{"key":"7:a:b","comments":[]}' },
    { name: "JSON でない本文", text: "comments" },
    { name: "読み切れなかった本文", text: null },
  ])("$name は読まない", ({ text }) => {
    expect(readCommentsCall(text)).toBeNull();
  });
});
