"use client";

import { useActionState, useCallback, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { Button } from "@/components/design-system/action/button/button";
import { ShoppingCartIcon } from "@/components/icon";
import { PersonalContent, useScreenRecheck } from "@/components/personal-content";
import { useSingleSubmission } from "@/components/use-single-submission";
import { ViewerField } from "@/components/viewer-boundary";
import { isRefusedForViewer } from "@/model/action-state";
import { submissionFailureTitle } from "@/model/submission-title";
import { useCartStore } from "@/stores/cart-store";
import { addToCartAction } from "./add-to-cart";
import { useAddToCartFailures } from "./add-to-cart-failures";
import { type AdditionMark, useAddToCartMemory, useIsAddedSince } from "./add-to-cart-memory";
import { type AddToCartState, isAdditionOpen } from "./form-state";

/** `AddToCartButton` の props。 */
export type AddToCartButtonProps = {
  /** カートへ入れる商品。 */
  productId: string;
  /** 商品名。一覧が替わった後に届いた失敗を、どの商品のものか分かるように出す。 */
  productName: string;
  /** 在庫数。0 なら押せない。 */
  stockQuantity: number;
  /**
   * どこに置かれるか。
   *
   * `detail` は画面の主操作として幅を占めて大きく出す。`list` は 1 件ぶんの枠に他の情報と
   * 並ぶため内容の幅に収める。小さくしすぎないのは、一覧でも指で押す対象であることが
   * 変わらないためで、`size` は既定より下げない。
   *
   * @defaultValue "detail"
   */
  placement?: "detail" | "list";
};

/** ボタンに届いた結果。 */
type Answered = {
  /** 送信先が返した結果。 */
  readonly result: AddToCartState;
  /** その追加の印。追加を覚える器が無ければ null。 */
  readonly mark: AdditionMark | null;
};

const NOT_SENT: Answered = { result: { status: "idle" }, mark: null };

const LABEL = "カートに追加";
const PENDING_LABEL = "カートに追加しています";

/**
 * 送信部。
 *
 * @remarks
 * `useFormStatus` は form の子でしか状態を読めないため、別の部品に切り出しています。
 *
 * 送信中も `Button` の `pending` で表示ラベルの幅を保ちます。一覧では、ボタンの幅が変わると
 * 隣の値の位置まで動くためです。
 */
function AddSubmit({ disabled, placement }: { disabled: boolean; placement: "detail" | "list" }) {
  const { pending } = useFormStatus();

  return (
    <Button
      className={placement === "list" ? undefined : "w-full lg:w-auto"}
      disabled={disabled}
      pending={pending}
      pendingLabel={PENDING_LABEL}
      size={placement === "list" ? "default" : "lg"}
      type="submit"
    >
      <ShoppingCartIcon aria-hidden="true" className="size-4" />
      {LABEL}
    </Button>
  );
}

/**
 * 商品をカートへ入れる操作。
 *
 * @remarks
 * カートの中身はバックエンドが持ちます。この部品は入れるよう頼むだけで、入った結果は同じ往復で
 * 描き直される脇の領域と header の点数に現れます。
 *
 * **在庫が無い商品は押せません。** 在庫を超える数量そのものは拒まれず、買えるかどうかの判定は
 * バックエンドが持ちますが、1 つも無いと判っている商品にまで操作を残すと、押しても結果が
 * 変わらない操作が画面に残ります。
 *
 * 送信を受け付けた時点でカートを開きます。結果を待って開くと、往復のあいだ何も起きていないように
 * 見えます。失敗した場合はボタンの下に理由が出ます。届く前に一覧が替わってボタンが消えていれば、
 * 一覧の側（`AddToCartFailures`）が出します。カートの引き出しが開いている間に届いた失敗は、その中にも
 * 出ます。その後に、同じ商品を別のボタンから追加できたら、前の理由は下げます。
 *
 * 理由は操作した人の物なので、見ている人が替われば、操作を残して理由だけを捨てます。ログインの理由で
 * 断られたら、画面に出ている人ごとの中身を隠してから、いまの人を確かめさせます。商品とこの操作は、
 * 隠しません。
 *
 * 詳細と一覧の両方から使うため、置き場所は呼び出し元が決めます。
 *
 * @see Storybook `Features/Cart/AddToCartButton`
 */
export function AddToCartButton({
  productId,
  productName,
  stockQuantity,
  placement = "detail",
}: AddToCartButtonProps) {
  const failures = useAddToCartFailures();
  const memory = useAddToCartMemory();
  const recheckScreen = useScreenRecheck();
  const [row] = useState(() => Symbol(productId));
  const [discarded, setDiscarded] = useState<AddToCartState | null>(null);
  const [{ result: state, mark }, dispatch, pending] = useActionState<Answered, FormData>(
    async (previous, formData) => {
      const addition = memory?.start(previous.result);
      const result = await addToCartAction(addition?.previous ?? previous.result, formData);
      const answer = {
        result,
        productId,
        productName,
        isOutcomeOpen: isAdditionOpen(result, productId),
      };
      const receipt = addition?.report(answer);

      if (receipt?.isLatest !== false) failures?.report({ ...answer, row });
      if (isRefusedForViewer(result)) recheckScreen();

      return { result, mark: receipt?.mark ?? null };
    },
    NOT_SENT,
  );
  const isAddedSince = useIsAddedSince(mark);
  const discard = useCallback(() => setDiscarded(state), [state]);
  const setOpen = useCartStore((store) => store.setOpen);
  const openAndSend = useCallback(
    (formData: FormData) => {
      setOpen(true);
      dispatch(formData);
    },
    [dispatch, setOpen],
  );
  const formAction = useSingleSubmission(openAndSend, pending);

  useEffect(() => failures?.attach(row), [failures, row]);

  useEffect(() => {
    if (state.status === "error") failures?.drop(state);
  }, [failures, state]);

  return (
    <form action={formAction} className={placement === "list" ? undefined : "w-full lg:w-auto"}>
      <ViewerField />
      <input name="productId" type="hidden" value={productId} />
      <AddSubmit disabled={stockQuantity <= 0} placement={placement} />
      {state.status === "error" &&
      state.formError !== null &&
      state !== discarded &&
      !isAddedSince ? (
        <PersonalContent key={state.sentBy.renderId} {...state.sentBy} onDiscard={discard}>
          <FormFeedback
            description={state.formError}
            title={submissionFailureTitle(
              isAdditionOpen(state, productId),
              "カートに追加できませんでした",
            )}
            variant="destructive"
          />
        </PersonalContent>
      ) : null}
    </form>
  );
}
