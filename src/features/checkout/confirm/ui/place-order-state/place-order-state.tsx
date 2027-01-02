"use client";

import {
  createContext,
  type ReactNode,
  type RefCallback,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useSubmissionRecord } from "@/components/use-recorded-submission";
import { useSingleSubmission } from "@/components/use-single-submission";
import type { CartLine } from "@/model/cart/cart";
import type { CartCoupon, CouponId } from "@/model/coupon/coupon";
import {
  changesSinceShown,
  encodeShownLines,
  type LineChange,
  shownLinesOf,
} from "../../../shown-lines";
import { usePlaceOrderSubmission } from "../place-order-submission/place-order-submission";

/** 確定の送信 1 つぶん。この画面のどの姿から送っても同じものを指す。 */
export type PlaceOrderState = {
  /** form へ渡す送信先。 */
  readonly formAction: (payload: FormData) => void;
  /** 送信の応答を待っているか。 */
  readonly isPending: boolean;
  /** 前の注文を確かめるか終わらせる操作の返事を待っているか。待つあいだは確定を送れない。 */
  readonly isChecking: boolean;
  /** この画面の確定 1 回ぶんを表す鍵。 */
  readonly idempotencyKey: string;
  /** 冪等キーを載せる隠し項目に付ける ref。 */
  readonly keyRef: RefCallback<HTMLInputElement>;
  /** 確定に載せるクーポンの、候補にある実体。使わないか、候補に無ければ null。 */
  readonly coupon: CartCoupon | null;
  /** 確定に載せるクーポンの識別子。使わなければ null。選び直せないあいだは候補に無くても載せる。 */
  readonly couponId: CouponId | null;
  /** 利用者がクーポンの欄で選んだもの。「使わない」は null、まだ選んでいなければ undefined。 */
  readonly couponSelection: CouponId | null | undefined;
  /** 確定に載せるクーポンを選び直す。選び直せないあいだは何もしない。 */
  readonly selectCoupon: (couponId: CouponId | null) => void;
  /** いまクーポンを選び直せないか。送信中と、結果の定まらない送信が残っているあいだ。 */
  readonly couponLocked: boolean;
  /** 選んでいたクーポンが、拒まれたのではなく外れたか。候補から消えた描画で true になる。 */
  readonly couponDropped: boolean;
  /** 確定に載せる、画面で見せた明細。 */
  readonly shownLines: string;
  /** 送ったときに見せていた内容と、いま見せている内容との違い。確かめ直してもらう結果でなければ空。 */
  readonly lineChanges: readonly LineChange[];
  /** 確定できる明細があるか。 */
  readonly orderable: boolean;
  /** 金額の確かめを開いているか。集計のどちらの姿から開いても true。 */
  readonly priceCheckOpen: boolean;
  /** 金額の確かめを開いたことと閉じたことを伝える。 */
  readonly setPriceCheckOpen: (open: boolean) => void;
};

const PlaceOrderStateContext = createContext<PlaceOrderState | null>(null);

/** {@link PlaceOrderStateProvider} の props。 */
export type PlaceOrderStateProviderProps = {
  /** いまのカートに使えるクーポン。読めなかったときは null。 */
  coupons: readonly CartCoupon[] | null;
  /** 画面で見せている明細。 */
  lines: readonly CartLine[];
  /** 内側に描く木。 */
  children: ReactNode;
};

/**
 * 確定の送信に、いま見せている明細とクーポンの候補を合わせ、画面に 1 つだけ置く。
 *
 * @remarks
 * **同じ集計を 2 か所に描くため**です（脇に貼り付く姿と、下端に固定する帯）。器の出し分けは CSS で
 * 行うので **DOM には両方が居ます**。それぞれが自分の送信状態を持つと、狭い幅で送って
 * 待っている最中に `lg` の境界を跨いだとき、表に出る側は何も送っていない姿になり、**送信中の表示も
 * 失敗の文言も消えます**。待っているかを `useFormStatus` から採らないのも、自分が属する `form` しか
 * 見ないためです。
 *
 * **候補から消えたクーポンは選んでいないものとして扱います。** 選んだ値を持ち続けると、見えない選択が
 * 次の送信に載ります。候補に戻っても選択は戻りません。ただし選び直せないあいだは手放しません。
 *
 * **送信中と、結果が定まらないあいだは選び直しを受け付けません。** 結果が定まらないあいだ中身を
 * 変えてはならない理由は `model/idempotency-key.ts` の `leavesOutcomeOpen`、送信中に止める理由は `../../../README.md`。
 */
export function PlaceOrderStateProvider({
  coupons,
  lines,
  children,
}: PlaceOrderStateProviderProps) {
  const submission = usePlaceOrderSubmission();
  const { submit, isPending, outcomeOpen, couponSelection, chooseCoupon, dropCoupon } = submission;
  const { couponErrors, recheck, sentLines } = submission;
  const { isPending: isChecking } = useSubmissionRecord();
  const send = useCallback(
    (formData: FormData) => {
      submit(formData, shownLinesOf(lines));
    },
    [submit, lines],
  );
  const sendOnce = useSingleSubmission(send, isPending);
  const formAction = useCallback(
    (formData: FormData) => {
      // sendOnce に渡す関数の中で断ると、送信が始まらないまま、次からの送信もすべて捨てられる。
      if (!isChecking) sendOnce(formData);
    },
    [isChecking, sendOnce],
  );
  const [priceCheckOpen, setPriceCheckOpen] = useState(false);

  const couponLocked = isPending || outcomeOpen;
  const coupon = coupons?.find((candidate) => candidate.id === couponSelection) ?? null;
  const couponGone = !couponLocked && typeof couponSelection === "string" && coupon === null;

  const couponDropped = submission.couponDropped || (couponGone && couponErrors === undefined);

  useEffect(() => {
    if (couponGone) {
      dropCoupon();
    }
  }, [couponGone, dropCoupon]);

  const couponId =
    couponLocked && typeof couponSelection === "string" ? couponSelection : (coupon?.id ?? null);

  const value = useMemo(
    () => ({
      formAction,
      isPending,
      isChecking,
      idempotencyKey: submission.idempotencyKey,
      keyRef: submission.keyRef,
      coupon,
      couponId,
      couponSelection: couponGone ? undefined : couponSelection,
      selectCoupon: (next: CouponId | null) => {
        if (!couponLocked) {
          chooseCoupon(next);
        }
      },
      couponLocked,
      couponDropped,
      shownLines: encodeShownLines(lines),
      lineChanges: recheck === null ? [] : changesSinceShown(sentLines, lines),
      orderable: shownLinesOf(lines).length > 0,
      priceCheckOpen,
      setPriceCheckOpen,
    }),
    [
      formAction,
      isPending,
      isChecking,
      submission.idempotencyKey,
      submission.keyRef,
      coupon,
      couponId,
      couponGone,
      couponSelection,
      couponLocked,
      couponDropped,
      chooseCoupon,
      lines,
      recheck,
      sentLines,
      priceCheckOpen,
    ],
  );

  return (
    <PlaceOrderStateContext.Provider value={value}>{children}</PlaceOrderStateContext.Provider>
  );
}

/**
 * 確定の送信状態を読む。
 *
 * @remarks
 * {@link PlaceOrderStateProvider} の外では使えません。器の外で送信の姿を描くと、画面に送信状態が
 * 2 つある状態へ戻ります。
 *
 * @throws 器の外で呼ばれたとき
 *
 * @returns 確定の送信状態。
 */
export function usePlaceOrderState(): PlaceOrderState {
  const found = useContext(PlaceOrderStateContext);

  if (found === null) {
    throw new Error("PlaceOrderStateProvider の外で確定の送信状態を読もうとしました");
  }

  return found;
}
