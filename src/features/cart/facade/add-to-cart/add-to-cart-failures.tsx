"use client";

import { createContext, type ReactNode, use, useCallback, useMemo, useRef, useState } from "react";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { PersonalContent } from "@/components/personal-content";
import type { AddToCartState } from "./form-state";

/** 届いた結果と、それがどの商品のものか。 */
type AddToCartAnswer = {
  /** 送信先が返した結果。 */
  readonly result: AddToCartState;
  /** 入れようとした商品。 */
  readonly productId: string;
  /** 利用者に見せる商品名。 */
  readonly productName: string;
  /** 同じ商品に、結果の分からない送信が残っているか。 */
  readonly isOutcomeOpen: boolean;
  /** 送った行。 */
  readonly row: symbol;
};

/** 行が、画面にいるかと結果を知らせる口。 */
type AddToCartFailuresControls = {
  /** 行が画面に出たことを知らせる。返す関数は、画面から外れたことを知らせる。 */
  readonly attach: (row: symbol) => () => void;
  /** 届いた結果を知らせる。 */
  readonly report: (answer: AddToCartAnswer) => void;
  /** 一覧の上に出さなくてよい失敗を除く。行が自分の中に出したか、見ている人が替わったときに呼ぶ。 */
  readonly drop: (result: AddToCartState) => void;
};

/** 行がまだ出していない失敗。 */
type PendingFailure = AddToCartAnswer & {
  /** 届いた 1 回ごとに替わる印。 */
  readonly id: symbol;
  /** 送った行が画面から外れているか。 */
  readonly isRowGone: boolean;
};

/** 最後に描いた一覧の条件と、そのときの失敗。 */
type SeenFailures = {
  readonly place: string;
  readonly failures: readonly PendingFailure[];
  /** 読まれたので下げた失敗の印。 */
  readonly lowered: readonly symbol[];
};

const AddToCartFailuresContext = createContext<AddToCartFailuresControls | null>(null);

type LateFailureProps = Pick<AddToCartAnswer, "isOutcomeOpen" | "productName" | "result"> &
  Pick<AddToCartFailuresControls, "drop">;

/** 行の無くなった失敗。届くたびに、操作した人の物として囲み直す。 */
function LateFailure({ drop, isOutcomeOpen, productName, result }: LateFailureProps) {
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

/** `AddToCartFailures` の props。 */
export type AddToCartFailuresProps = {
  /** いま見ている一覧の条件。変わると、読まれた知らせを下げる。 */
  place: string;
  /** 一覧本体。 */
  children: ReactNode;
};

/**
 * 一覧を包み、行の中に出せなくなった「カートに追加」の失敗を、一覧の上に出す。
 *
 * @remarks
 * 行が画面に残っていれば何も出しません。その失敗は行が自分の中に出します。
 *
 * 失敗は操作した人の物です。一覧は残したまま、見ている人が替われば失敗だけを捨てます。
 *
 * @see Storybook `Features/Cart/AddToCartFailures`
 */
export function AddToCartFailures({ children, place }: AddToCartFailuresProps) {
  const attachedRef = useRef<Set<symbol>>(new Set());
  const [failures, setFailures] = useState<readonly PendingFailure[]>([]);
  const [seen, setSeen] = useState<SeenFailures>({ place, failures, lowered: [] });
  let { lowered } = seen;

  if (seen.place !== place) {
    lowered = failures
      .filter(
        (failure) =>
          lowered.includes(failure.id) ||
          (failure.isRowGone &&
            seen.failures.some(({ id, isRowGone }) => isRowGone && id === failure.id)),
      )
      .map(({ id }) => id);
  }

  if (seen.place !== place || seen.failures !== failures) setSeen({ place, failures, lowered });

  // 描画の途中で failures から除くと、後回しの更新が残っているときに、React が除く前の値へ戻す。
  const unread = failures.filter(({ id }) => !lowered.includes(id));

  const controls = useMemo<AddToCartFailuresControls>(() => {
    /**
     * 行の失敗に、行が画面から外れているかを書く。
     *
     * @param row - 知らせてきた行
     * @param isRowGone - 画面から外れたか
     */
    const mark = (row: symbol, isRowGone: boolean) =>
      setFailures((latest) =>
        latest.some((failure) => failure.row === row && failure.isRowGone !== isRowGone)
          ? latest.map((failure) => (failure.row === row ? { ...failure, isRowGone } : failure))
          : latest,
      );

    return {
      attach: (row) => {
        attachedRef.current.add(row);
        mark(row, false);

        return () => {
          attachedRef.current.delete(row);
          mark(row, true);
        };
      },
      report: (answer) => {
        const isRowGone = !attachedRef.current.has(answer.row);
        const id = Symbol(answer.productId);

        setFailures((latest) => {
          const others = latest.filter(({ productId }) => productId !== answer.productId);

          return answer.result.status === "error"
            ? [{ ...answer, id, isRowGone }, ...others]
            : others;
        });
      },
      drop: (result) =>
        setFailures((latest) =>
          latest.some((failure) => failure.result === result)
            ? latest.filter((failure) => failure.result !== result)
            : latest,
        ),
    };
  }, []);

  return (
    <AddToCartFailuresContext value={controls}>
      <div className="space-y-4">
        {unread.map((failure) =>
          failure.isRowGone ? (
            <LateFailure drop={controls.drop} key={failure.productId} {...failure} />
          ) : null,
        )}
        {children}
      </div>
    </AddToCartFailuresContext>
  );
}

/**
 * 行の失敗を一覧へ知らせる口を読む。
 *
 * @returns 知らせる口。{@link AddToCartFailures} に包まれていなければ null
 */
export function useAddToCartFailures(): AddToCartFailuresControls | null {
  return use(AddToCartFailuresContext);
}
