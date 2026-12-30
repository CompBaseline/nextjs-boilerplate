"use client";

import { type RefObject, useEffect, useEffectEvent, useRef } from "react";

/** {@link useOnVisible} の調整。 */
export type OnVisibleOptions = {
  /**
   * 見えたとみなす範囲を広げる余白（CSS の長さ）。画面に入り切る前に知らせたいときに使う。
   *
   * @defaultValue 余白なし
   */
  rootMargin?: string;
  /**
   * 見えたら始めることを見分ける値。続きの印など。
   *
   * @remarks
   * 要素が見えたまま、次のことを始めたいときは、値を変えてください。変わるたびに、見えていれば
   * もう一度知らせます。`null` にした描画から、知らせは止まります。要素は置いたままにできます。
   *
   * @defaultValue 空文字列
   */
  next?: string | null;
};

/**
 * 要素が見えたことを知る。
 *
 * @remarks
 * 見えたままの要素は、`next` が変わるまで、もう一度は知らせません。描き直した直後でも、いちばん新しい
 * `onVisible` を呼びます。
 *
 * **最初の描画の配置を、この知らせに頼らないでください。** サーバでは知らせません。
 *
 * @param onVisible - 要素が見えたときに呼ぶ処理
 * @param options - 見えたとみなす範囲と、見張り方
 * @returns 見張る要素へ渡す ref
 */
export function useOnVisible(
  onVisible: () => void,
  options: OnVisibleOptions = {},
): RefObject<HTMLDivElement | null> {
  const { next = "", rootMargin } = options;
  const ref = useRef<HTMLDivElement | null>(null);
  const notifyVisible = useEffectEvent((watched: string) => {
    if (watched === next) {
      onVisible();
    }
  });

  useEffect(() => {
    const target = ref.current;

    if (target === null || next === null) {
      return;
    }

    let watching = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (watching && entries.some((entry) => entry.isIntersecting)) {
          notifyVisible(next);
        }
      },
      { rootMargin },
    );

    observer.observe(target);

    return () => {
      watching = false;
      observer.disconnect();
    };
  }, [next, rootMargin]);

  return ref;
}
