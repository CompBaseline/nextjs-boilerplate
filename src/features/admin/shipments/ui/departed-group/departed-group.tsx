import { type Ref, useId } from "react";

import { Card, CardContent, CardHeader } from "@/components/design-system/display/card/card";
import type { ShipmentCounts, ShipmentState } from "../../form-state";
import { RecipientTitle } from "../recipient-title/recipient-title";
import { ShipmentNotice } from "../shipment-notice/shipment-notice";

/** `DepartedGroupCard` の props。 */
export type DepartedGroupCardProps = {
  /** 便の購入者の識別子。 */
  userId: string;
  /** 便に最後に届いた発送の結果。 */
  result: ShipmentState;
  /** その結果の件数。 */
  counts: ShipmentCounts;
  /** 知らせを囲む要素。focus を移す先になる。 */
  noticeRef?: Ref<HTMLElement>;
};

/**
 * 一覧から消えた便の、発送の結果。
 *
 * @param props - {@link DepartedGroupCardProps} を参照。
 */
export function DepartedGroupCard({ counts, noticeRef, result, userId }: DepartedGroupCardProps) {
  const titleId = useId();
  const noticeId = useId();

  return (
    <Card>
      <CardHeader>
        <RecipientTitle id={titleId} userId={userId} />
      </CardHeader>
      <CardContent>
        <section
          aria-describedby={noticeId}
          aria-labelledby={titleId}
          className="outline-hidden"
          ref={noticeRef}
          tabIndex={-1}
        >
          <div id={noticeId}>
            <ShipmentNotice departed={{ userId, counts }} state={result} />
          </div>
        </section>
      </CardContent>
    </Card>
  );
}
