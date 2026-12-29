import { describe, expect, it } from "vitest";

import { submissionFailureTitle } from "./submission-title";

describe("submissionFailureTitle", () => {
  it.each([
    { isOutcomeOpen: false, title: "保存できませんでした" },
    { isOutcomeOpen: true, title: "結果を確認できませんでした" },
  ])("結果の分からない送信が $isOutcomeOpen なら「$title」", ({ isOutcomeOpen, title }) => {
    expect(submissionFailureTitle(isOutcomeOpen, "保存できませんでした")).toBe(title);
  });
});
