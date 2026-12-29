"use client";

import { type RefObject, useEffect, useRef } from "react";

/** {@link useOnVisible} の調整。 */
export type OnVisibleOptions = {
  /**
   * 見えたと見なす手前の距離（CSS の長さ）。
   *
   * @remarks
   * 画面に入り切る前に知らせたいときに広げます。省略すると、実際に交差した時点で知らせます。
   */
  rootMargin?: string;
  /**
   * 見えたら始めることを見分ける値。続きの印など。
   *
   * @remarks
   * 値が変わると見張り直すので、要素がずっと見えたままでも、もう一度知らせます。
   *
   * `null` の間は購読そのものを持ちません。目印を描いたまま知らせだけを止めたい場面
   * （読み終えている、続きが無い）で、要素の出し入れと購読の有無を分けて扱えます。
   *
   * @defaultValue ずっと同じ値として見張る
   */
  next?: string | null;
};

/**
 * 要素が見えたことを知る。
 *
 * @remarks
 * `IntersectionObserver` の購読を hook として供給します。**何をするかは持ちません。** 見えた
 * ことを知らせるだけで、そこで何を始めるかは呼び出し側が決めます。
 *
 * **状態ではなく callback で返します。** 「見えている」を state として配ると、読む側はそれを
 * 見張る effect を書くことになり、最新の処理を掴み続けるための ref もそこで要ります。見えた
 * 瞬間に一度だけ何かを始める使い方では、その一式が読む側の数だけ増えます。
 *
 * **知らせるのは、見え方が変わったときだけです。** 見えたままの要素は、もう一度は知らせません。
 * 続けて始めたいことがあるなら `next` で伝えます。
 *
 * 渡された処理は毎回いちばん新しいものが呼ばれます。処理が変わっても見張り直しません。見張り直すと、
 * 見えたままの要素がまた知らせるためです。
 *
 * サーバでは何も起きません。`IntersectionObserver` は browser にしか無く、初回の描画は
 * 「まだ見えていない」として進みます。**位置が動く出し分けには使わないでください**（この hook が
 * 知らせるのは見えたことだけで、レイアウトを決める材料ではありません）。
 *
 * @param onVisible - 要素が見えたときに呼ぶ処理
 * @param options - 手前の距離と、見えたら始めること
 * @returns 見張る要素へ渡す ref
 */
export function useOnVisible(
  onVisible: () => void,
  options: OnVisibleOptions = {},
): RefObject<HTMLDivElement | null> {
  const { next = "", rootMargin } = options;
  const ref = useRef<HTMLDivElement | null>(null);
  const latest = useRef(onVisible);

  useEffect(() => {
    latest.current = onVisible;
  }, [onVisible]);

  useEffect(() => {
    const target = ref.current;

    if (target === null || next === null) {
      return;
    }

    let watching = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (watching && entries.some((entry) => entry.isIntersecting)) {
          latest.current();
        }
      },
      { rootMargin },
    );

    observer.observe(target);

    return () => {
      // `disconnect()` は、すでに予約された通知を取り消さない。
      watching = false;
      observer.disconnect();
    };
  }, [next, rootMargin]);

  return ref;
}
