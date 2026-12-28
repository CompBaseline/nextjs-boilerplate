import type { SubmissionWords } from "@/components/patterns/submission-notice/notice-content";
import { toUserId } from "@/model/user/user";

import { adminUserCouponNewPath } from "../../paths";

/** 発行の案内の文。 */
export const ISSUE_WORDS: SubmissionWords = {
  noun: "発行",
  whereToCheck: "運用の担当へ確かめてください。",
  contentTooLong: "内容が長すぎるため、送れません。",
  otherTarget: {
    title: "別の利用者への発行の結果を確認できていません。",
    linkOf: (target) => ({
      href: adminUserCouponNewPath(toUserId(target)),
      label: "その発行の画面を開く",
    }),
  },
};
