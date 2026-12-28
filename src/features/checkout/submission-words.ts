import type { SubmissionWords } from "@/components/patterns/submission-notice/notice-content";
import { PURCHASE_HISTORY_PATH, purchaseDetailPath } from "@/features/purchases/facade/paths/paths";

/** 購入の案内の文。 */
export const ORDER_WORDS: SubmissionWords = {
  noun: "注文",
  whereToCheck: "購入履歴で確かめてください。",
  history: { href: PURCHASE_HISTORY_PATH, label: "購入履歴を見る" },
  historyDelay: "処理中の注文は、購入履歴にまだ出ないことがあります。",
  contentChanged: "カートの内容が変わったため、ここからは確かめられません。",
  contentTooLong: "内容が長すぎるため、送れません。",
  outdated: {
    title: "別の画面で注文が成立しています",
    body: "この画面を開いた後に、別の画面で注文が成立しています。今回の注文は送っていません。続けると、もう 1 件の注文になります。",
    proceed: "それでも注文する",
  },
  receiptLinkOf: (receipt) => ({ href: purchaseDetailPath(receipt), label: "控えを見る" }),
};
