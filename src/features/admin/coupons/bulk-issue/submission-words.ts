import type { SubmissionWords } from "@/components/patterns/submission-notice/notice-content";

/** 一括発行の案内の文。 */
export const BULK_ISSUE_WORDS: SubmissionWords = {
  noun: "一括発行",
  whereToCheck: "運用の担当へ確かめてください。",
  contentTooLong: "内容が長すぎるため、送れません。",
  outdated: {
    title: "別の画面で一括発行が成立しています",
    body: "この画面を開いた後に、別の画面で一括発行が成立しています。今回の一括発行は送っていません。続けると、全員へもう 1 枚ずつ発行されます。",
    proceed: "それでも発行する",
  },
};
