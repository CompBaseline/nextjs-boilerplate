"use client";

import { useEffect, useState } from "react";

const restarted = new EventTarget();
const RESTART = "restart";

/** いま見えている画面へ、最初から開き直すよう知らせる。 */
export function restartScreen(): void {
  restarted.dispatchEvent(new Event(RESTART));
}

/**
 * いまの画面を開き直すよう求められた回数を数える。
 *
 * @remarks
 * 開き直すときに捨てたい状態を持つ部品の `key` に使います。隠れている画面は数えないので、別の画面で
 * 開き直しても、戻ったときの姿は変わりません。
 *
 * @returns この部品が見えている間に求められた回数
 */
export function useScreenRestarts(): number {
  const [restarts, setRestarts] = useState(0);

  useEffect(() => {
    const count = () => setRestarts((current) => current + 1);

    restarted.addEventListener(RESTART, count);

    return () => restarted.removeEventListener(RESTART, count);
  }, []);

  return restarts;
}
