import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

import { useIsInBrowser } from "../../use-is-in-browser";

/**
 * 画面がつながる前に変えられた checkbox の選択を、つながった後も残す。
 *
 * @remarks
 * React は、つながる前に変わっていた checkbox へ、つながった直後に click を送り直します。その click が
 * 選択をもう一度反転させるので、何もしないと元へ戻ります。先に最初の値へ戻しておくと、反転した先が
 * 選ばれた値になり、`onChange` も届きます。
 *
 * 送り直しが選択を反転させなかったときは、自分で click します。
 *
 * radio と、操作できない checkbox には何もしません。選ばれた radio は、click を送り直されても選ばれた
 * ままです。操作できない checkbox が最初の値と違っても、利用者が変えたのではありません。
 *
 * @param inputRef - 対象の `input`
 */
export function useKeepEarlyChoice(inputRef: RefObject<HTMLInputElement | null>): void {
  const isInBrowser = useIsInBrowser();
  const hasLooked = useRef(false);
  const isWaiting = useRef(false);

  useLayoutEffect(() => {
    const input = inputRef.current;

    // つながった最初の 1 回だけ見る。後から見ると、つながった後の選択まで最初の値と違うと読む。
    // StrictMode は、描き直さずに effect だけをもう一度動かす。
    const isFirstLook = !(hasLooked.current || isInBrowser);
    hasLooked.current = true;

    if (
      !isFirstLook ||
      input?.type !== "checkbox" ||
      input.matches(":disabled") ||
      input.checked === input.defaultChecked
    ) {
      return;
    }

    const chosen = input.checked;
    /**
     * 届いた click で選ばれた値になったら、待つのをやめる。ならなければ、利用側へ伝えない。
     *
     * @param event - 送り直された click か、この hook がした click
     */
    const settle = (event: Event) => {
      isWaiting.current = input.checked !== chosen;

      if (isWaiting.current) {
        event.stopPropagation();
      }
    };

    input.checked = input.defaultChecked;
    isWaiting.current = true;
    // 送り直しの途中でも描き直しは起きる。後始末で外すと、残りの欄へ届く click を見落とす。
    input.addEventListener("click", settle, { once: true });
  }, [inputRef, isInBrowser]);

  useEffect(() => {
    // ここではまだ送り直しの途中のことがあるので、終わった後に見る。
    queueMicrotask(() => {
      if (isWaiting.current) {
        isWaiting.current = false;
        inputRef.current?.click();
      }
    });
  }, [inputRef]);
}
