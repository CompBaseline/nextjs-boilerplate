import { type RefObject, useEffect, useState } from "react";

/** 端に着いたとみなす、残りの量（px）。一覧の余白より大きくする。 */
const EDGE_SLACK = 12;

/** スクロールする面の、上と下に続きがあるか。 */
export type ScrollEdges = { readonly above: boolean; readonly below: boolean };

/**
 * スクロールする面の上と下に続きがあるかを、位置と大きさが変わるたびに測る。
 *
 * @param area - 測る面
 * @returns 続きの有無
 */
export function useScrollEdges(area: RefObject<HTMLElement | null>): ScrollEdges {
  const [edges, setEdges] = useState<ScrollEdges>({ above: false, below: false });

  useEffect(() => {
    const element = area.current;
    if (element === null) return;

    /** いまの位置を測り、変わったときだけ伝える。 */
    const measure = () => {
      const above = element.scrollTop > EDGE_SLACK;
      const below = element.scrollTop + element.clientHeight < element.scrollHeight - EDGE_SLACK;
      setEdges((current) =>
        current.above === above && current.below === below ? current : { above, below },
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    element.addEventListener("scroll", measure, { passive: true });

    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, [area]);

  return edges;
}
