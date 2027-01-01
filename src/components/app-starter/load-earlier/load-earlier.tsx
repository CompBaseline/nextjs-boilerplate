import { Button } from "@/components/design-system/action/button/button";
import {
  BUTTON_SIZE,
  BUTTON_VARIANT,
} from "@/components/design-system/action/button/button.definition";

import type { LoadEarlierState } from "./load-earlier.definition";

/** {@link LoadEarlier} の props。 */
export type LoadEarlierProps = {
  /** 以前の分の読み込みの状態。 */
  state: LoadEarlierState;
  /** 読み込む操作の名前。 */
  label: string;
  /** 読み込んでいる間の、操作の名前。 */
  loadingLabel: string;
  /** 失敗したことを伝える文。 */
  failureMessage: string;
};

/**
 * 新しい順に開く一覧の先頭に置く、以前の分を読み込む操作。
 *
 * @remarks
 * 取得は持ちません。読み込んでいる間も操作は同じ場所に残り、focus を失いません。最初まで読み終えると
 * 何も描かないため、focus の行き先は `useLoadEarlier` が決めます。
 *
 * 文は `role="status"` で伝えます。置く先が新着を読み上げる領域でも、足した分とは別に届けるためです。
 *
 * @see Storybook `Navigation/LoadEarlier`
 */
export function LoadEarlier({ state, label, loadingLabel, failureMessage }: LoadEarlierProps) {
  if (state.status === "exhausted") {
    return null;
  }

  const message = state.status === "stopped" ? state.message : failureMessage;
  const isTold = state.status === "stopped" || state.status === "failed";

  return (
    <div className="flex flex-col items-center gap-2">
      <p className="text-destructive text-sm empty:hidden" role="status">
        {isTold ? message : null}
      </p>
      {state.status === "stopped" ? null : (
        <Button
          onClick={state.onLoad}
          pending={state.status === "loading"}
          pendingLabel={loadingLabel}
          size={BUTTON_SIZE.SMALL}
          type="button"
          variant={BUTTON_VARIANT.OUTLINE}
        >
          {label}
        </Button>
      )}
    </div>
  );
}
