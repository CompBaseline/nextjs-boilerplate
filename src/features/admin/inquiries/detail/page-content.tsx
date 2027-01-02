import { notFound } from "next/navigation";

import { getInquiryHistory } from "@/adapters/server/api/inquiries";
import { findHeldSeat } from "@/adapters/server/held-submission/held-submission";
import { findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import type { InquiryHistory, InquiryId } from "@/model/inquiry/inquiry";
import { withScreenSpan } from "@/observability/render-span";

import { INQUIRY_REPLY_OPERATION } from "../form-names";
import type { AdminInquiryReplyAction } from "../form-state";
import { AdminInquiryDetailView } from "./view";

/** `AdminInquiryDetailPageContent` の props。 */
export type AdminInquiryDetailPageContentProps = {
  /** route の動的セグメントが指す問い合わせ。 */
  inquiryId: InquiryId;
  /** 読み始めの位置。URL に無ければ undefined */
  from: number | undefined;
  /** 回答の送信先。route が渡す。 */
  replyAction: AdminInquiryReplyAction;
};

/**
 * やり取りを取得し、`not-found` だけを Next の境界へ渡す。
 *
 * @remarks
 * try の範囲は取得だけです。描画中の例外はここでは捕まらないため、捕まるように見える形にしません。
 *
 * @param inquiryId - route の動的セグメントが指す問い合わせ。
 * @param from - 読み始めの位置。
 * @returns 取得したやり取り。
 */
async function loadHistory(
  inquiryId: InquiryId,
  from: number | undefined,
): Promise<InquiryHistory> {
  try {
    return await getInquiryHistory(inquiryId, from);
  } catch (error) {
    if (findAppError(error)?.kind === ErrorKind.NOT_FOUND) {
      notFound();
    }

    throw error;
  }
}

/**
 * 問い合わせ 1 件の取得と組み立て。
 *
 * @remarks
 * 最新の分を取り、読み始めの位置があればそこからの分も取ります。
 *
 * @param props - route の動的セグメントが指す問い合わせと、回答の送信先。
 */
export const AdminInquiryDetailPageContent = withScreenSpan(
  "features/admin/inquiries/detail/page-content",
  async ({ from, inquiryId, replyAction }: AdminInquiryDetailPageContentProps) => {
    const [history, seat] = await Promise.all([
      loadHistory(inquiryId, from),
      findHeldSeat(INQUIRY_REPLY_OPERATION, inquiryId),
    ]);

    return (
      <AdminInquiryDetailView
        history={history}
        inquiryId={inquiryId}
        replyAction={replyAction}
        seat={seat}
      />
    );
  },
);
