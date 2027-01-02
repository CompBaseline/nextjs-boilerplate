import { getMyInquiryHistory } from "@/adapters/server/api/inquiries";
import { findHeldSeat } from "@/adapters/server/held-submission/held-submission";
import { withScreenSpan } from "@/observability/render-span";

import { INQUIRY_MESSAGE_OPERATION } from "../form-names";
import { InquiryThreadView } from "./view";

/** `InquiryThreadPageContent` の props。 */
export type InquiryThreadPageContentProps = {
  /** 読み始めの位置。URL に無ければ undefined */
  from: number | undefined;
};

/**
 * 取得と組み立て。
 *
 * @remarks
 * **最新の分を取り、読み始めの位置があればそこからの分も取ります。** 応答が返す位置をそのまま購読の開始位置にします
 * （[機能要件](../../../../docs/spec/route/shop/mypage/inquiry/page.function.md)）。
 */
export const InquiryThreadPageContent = withScreenSpan(
  "features/inquiry/thread/page-content",
  async ({ from }: InquiryThreadPageContentProps) => {
    const [history, seat] = await Promise.all([
      getMyInquiryHistory(from),
      findHeldSeat(INQUIRY_MESSAGE_OPERATION),
    ]);

    return <InquiryThreadView history={history} seat={seat} />;
  },
);
