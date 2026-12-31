import { getMyInquiryHistory } from "@/adapters/server/api/inquiries";
import { findHeldSeat } from "@/adapters/server/held-submission/held-submission";
import { withScreenSpan } from "@/observability/render-span";

import { INQUIRY_MESSAGE_OPERATION } from "../form-names";
import { InquiryThreadView } from "./view";

/**
 * 取得と組み立て。
 *
 * @remarks
 * **1 ページだけ取り**、応答が返す位置をそのまま購読の開始位置にします
 * （[機能要件](../../../../docs/spec/route/shop/mypage/inquiry/page.function.md)）。
 */
export const InquiryThreadPageContent = withScreenSpan(
  "features/inquiry/thread/page-content",
  async () => {
    const [history, seat] = await Promise.all([
      getMyInquiryHistory(),
      findHeldSeat(INQUIRY_MESSAGE_OPERATION),
    ]);

    return <InquiryThreadView history={history} seat={seat} />;
  },
);
