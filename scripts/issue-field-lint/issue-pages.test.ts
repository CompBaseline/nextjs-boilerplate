import { describe, expect, it } from "vitest";

import { parseIssuePages } from "./issue-pages";

const listed = { number: 1, title: "何かを作る", body: "### 目的", labels: [{ name: "bug" }] };
const parsed = { number: 1, title: "何かを作る", body: "### 目的", labels: ["bug"] };

describe("parseIssuePages", () => {
  // ----- 正常系 -----
  it("すべてのページの issue を、順に並べて返す", () => {
    const raw = JSON.stringify([[listed], [{ ...listed, number: 2 }], [{ ...listed, number: 3 }]]);

    expect(parseIssuePages(raw)).toEqual([
      parsed,
      { ...parsed, number: 2 },
      { ...parsed, number: 3 },
    ]);
  });

  it("pull request を除く", () => {
    const raw = JSON.stringify([[{ ...listed, number: 2, pull_request: { url: "u" } }, listed]]);

    expect(parseIssuePages(raw)).toEqual([parsed]);
  });

  it("本文の無い issue は、空の本文として返す", () => {
    expect(parseIssuePages(JSON.stringify([[{ ...listed, body: null }]]))).toEqual([
      { ...parsed, body: "" },
    ]);
  });

  it("issue が無ければ空を返す", () => {
    expect(parseIssuePages("[[]]")).toEqual([]);
  });

  // ----- 異常系 -----
  it.each([
    ["JSON ではない応答", "Not Found"],
    ["一覧ではない応答", '{"message":"Not Found"}'],
    ["本文の欄が無い issue", JSON.stringify([[{ number: 1, title: "t", labels: [] }]])],
  ])("%sは、issue が無いものとして扱わずに投げる", (_, raw) => {
    expect(() => parseIssuePages(raw)).toThrow();
  });
});
