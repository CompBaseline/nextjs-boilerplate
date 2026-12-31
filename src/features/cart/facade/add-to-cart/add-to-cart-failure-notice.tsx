import { useCallback } from "react";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { PersonalContent } from "@/components/personal-content";
import type { AddToCartState } from "./form-state";

/** `AddToCartFailureNotice` の props。 */
export type AddToCartFailureNoticeProps = {
  /** 送信先が返した結果。 */
  result: AddToCartState;
  /** 利用者に見せる商品名。 */
  productName: string;
  /** 同じ商品に、結果の分からない送信が残っているか。 */
  isOutcomeOpen: boolean;
  /** 見ている人が替わって、この失敗を捨てるときに呼ぶ。 */
  drop: (result: AddToCartState) => void;
};

/**
 * 押したボタンから離れた所に出す、「カートに追加」の失敗。
 *
 * @remarks
 * どの商品のことか分かるように、商品名を添えます。届くたびに、操作した人の物として囲み直します。
 */
export function AddToCartFailureNotice({
  drop,
  isOutcomeOpen,
  productName,
  result,
}: AddToCartFailureNoticeProps) {
  const discard = useCallback(() => drop(result), [drop, result]);

  if (result.status !== "error" || result.formError === null) return null;

  return (
    <div>
      <PersonalContent key={result.sentBy.renderId} {...result.sentBy} onDiscard={discard}>
        <FormFeedback
          description={result.formError}
          title={
            isOutcomeOpen
              ? `${productName} をカートに追加した結果を確認できませんでした`
              : `${productName} をカートに追加できませんでした`
          }
          variant="destructive"
        />
      </PersonalContent>
    </div>
  );
}
