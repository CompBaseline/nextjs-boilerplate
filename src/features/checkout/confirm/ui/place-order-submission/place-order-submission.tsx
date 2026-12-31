"use client";

import {
  createContext,
  type ReactNode,
  type RefCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { useRecordedSubmission, useSubmissionRecord } from "@/components/use-recorded-submission";
import { ErrorKind } from "@/errors/error-kind";
import { idleActionState } from "@/model/action-state";
import type { CouponId } from "@/model/coupon/coupon";
import { COUPON_ID_FIELD } from "../../../form-fields";
import {
  type ContentChangedState,
  PLACE_ORDER_CONFLICT,
  PLACE_ORDER_RESEND_CONFLICT_MESSAGE,
  type PlaceOrderActions,
  type PlaceOrderFormState,
} from "../../../form-state";
import type { ShownLine } from "../../../shown-lines";

const INITIAL_STATE: PlaceOrderFormState = idleActionState();

/** 確定の送信のうち、画面の中身を取り直せなくても残すもの。 */
export type PlaceOrderSubmissionState = {
  /** 送信する。`shown` は、そのとき画面で見せていた明細。 */
  readonly submit: (formData: FormData, shown: readonly ShownLine[]) => void;
  /** 送信の応答を待っているか。 */
  readonly isPending: boolean;
  /** この画面の確定 1 回ぶんを表すキー。 */
  readonly idempotencyKey: string;
  /** 冪等キーを載せる隠し項目に付ける ref。 */
  readonly keyRef: RefCallback<HTMLInputElement>;
  /** 前の確定が成立したかが、まだ分からないか。 */
  readonly outcomeOpen: boolean;
  /** 確定が通らなかった理由。無ければ null。 */
  readonly formError: string | null;
  /** 選んだクーポンが拒まれた理由。選び直すと消える。 */
  readonly couponErrors: readonly string[] | undefined;
  /** 利用者が選んだクーポン。「使わない」は null、まだ選んでいなければ undefined。 */
  readonly couponSelection: CouponId | null | undefined;
  /** クーポンを選び、拒まれた理由を消す。 */
  readonly chooseCoupon: (couponId: CouponId | null) => void;
  /** 選択を、まだ選んでいない状態へ戻す。拒まれた理由は残す。 */
  readonly dropCoupon: () => void;
  /** 選んでいたクーポンが、拒まれたのではなく外れたか。選び直すと false に戻る。 */
  readonly couponDropped: boolean;
  /** 見せた内容との違いで止まった結果。止まるたびに別の値になる。ほかの結果なら null。 */
  readonly contentChanged: ContentChangedState | null;
  /**
   * 画面の内容を取り直し、確かめ直してもらう結果。見せた内容との違いで止まったか、在庫か価格の変化か
   * クーポンで拒まれた。前の確定の結果が分からないままの拒否も含む。そのたびに別の値になる。
   * ほかの結果なら null。
   */
  readonly recheck: object | null;
  /** 最後に送信したときに見せていた明細。 */
  readonly sentLines: readonly ShownLine[];
};

const PlaceOrderSubmissionContext = createContext<PlaceOrderSubmissionState | null>(null);

/** {@link PlaceOrderSubmission} の props。 */
export type PlaceOrderSubmissionProps = {
  /** 確定を送る Server Action の組。 */
  actions: PlaceOrderActions;
  /** 内側に描く木。画面の中身と、それを読めなかったときの表示。 */
  children: ReactNode;
};

/**
 * 確定の送信の結果と冪等キーを、画面の中身の外側に置く。
 *
 * @remarks
 * **中身の取り直しが失敗しても残すためです。** 違いで止まった確定は画面を取り直させます。その失敗と
 * 一緒にキーを失うと、前の確定が成立していたときに、次の確定で購入が 2 件になります。中身の失敗を
 * 受ける境界は、必ずこの内側に置きます。
 *
 * **静的に配る HTML の中では描きません。** ここがキーを作るため、同じキーが全員に配られます。
 */
export function PlaceOrderSubmission({ actions, children }: PlaceOrderSubmissionProps) {
  const { conflictOpen, dispatch, idempotencyKey, isPending, keyRef, outcomeOpen, state } =
    useRecordedSubmission({
      actions,
      initial: INITIAL_STATE,
      conflict: PLACE_ORDER_CONFLICT,
    });
  const { withdraw } = useSubmissionRecord();
  const [sentLines, setSentLines] = useState<readonly ShownLine[]>([]);
  const [couponSelection, setCouponSelection] = useState<CouponId | null | undefined>(undefined);
  const [couponDropped, setCouponDropped] = useState(false);
  const [answeredState, setAnsweredState] = useState<PlaceOrderFormState | null>(null);

  const answered = state === answeredState;
  const failed = state.status === "error" ? state : null;
  const contentChanged = state.status === "error" && state.contentChanged === true ? state : null;
  const couponErrors = answered ? undefined : failed?.fieldErrors?.[COUPON_ID_FIELD];
  const couponRejected = failed?.fieldErrors?.[COUPON_ID_FIELD] !== undefined;
  const refused = failed?.kind === ErrorKind.CONFLICT || couponRejected ? failed : null;
  const recheck = contentChanged ?? refused;
  const returnedError = failed === null || (couponRejected && answered) ? null : failed.formError;
  const formError = conflictOpen ? PLACE_ORDER_RESEND_CONFLICT_MESSAGE : returnedError;

  const value = useMemo(
    () => ({
      submit: (formData: FormData, shown: readonly ShownLine[]) => {
        setSentLines(shown);
        dispatch(formData);
      },
      isPending,
      idempotencyKey,
      keyRef,
      outcomeOpen,
      formError,
      couponErrors,
      couponSelection,
      chooseCoupon: (next: CouponId | null) => {
        setCouponSelection(next);
        setCouponDropped(false);
        setAnsweredState(state);
        withdraw();
      },
      dropCoupon: () => {
        setCouponSelection(undefined);
        setCouponDropped(couponErrors === undefined);
        withdraw();
      },
      couponDropped,
      contentChanged,
      recheck,
      sentLines,
    }),
    [
      dispatch,
      state,
      withdraw,
      isPending,
      idempotencyKey,
      keyRef,
      outcomeOpen,
      formError,
      couponErrors,
      couponSelection,
      couponDropped,
      contentChanged,
      recheck,
      sentLines,
    ],
  );

  return (
    <PlaceOrderSubmissionContext.Provider value={value}>
      {children}
    </PlaceOrderSubmissionContext.Provider>
  );
}

/**
 * 確定の送信のうち、画面の中身の外側に置いたものを読む。
 *
 * @returns 送信の結果、冪等キー、選んだクーポン
 * @throws {@link PlaceOrderSubmission} の外で呼ばれたとき
 */
export function usePlaceOrderSubmission(): PlaceOrderSubmissionState {
  const found = useContext(PlaceOrderSubmissionContext);

  if (found === null) {
    throw new Error("PlaceOrderSubmission の外で確定の送信を読もうとしました");
  }

  return found;
}
