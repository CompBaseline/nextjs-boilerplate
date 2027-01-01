import { SCREEN_PERSON } from "@/model/viewer.fixture";

import type { AddToCartState } from "./form-state";

/**
 * カートへの追加を断られた結果。
 *
 * @param formError - 断られた理由。無ければ null
 * @param sentBy - 操作した人のうち、既定から替える分
 * @returns 失敗の結果
 */
export function failedAddition(
  formError: string | null,
  sentBy: Partial<Extract<AddToCartState, { readonly status: "error" }>["sentBy"]> = {},
): AddToCartState {
  return {
    status: "error",
    formError,
    sentBy: {
      viewer: SCREEN_PERSON.reference,
      viewedAs: "person",
      attempt: null,
      pair: "x",
      renderId: "render-1",
      startsHidden: false,
      ...sentBy,
    },
  };
}
