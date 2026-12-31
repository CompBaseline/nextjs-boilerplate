import type { Ref } from "react";

/**
 * 呼び出し元が渡した ref へ、内部でも保持する要素を引き渡す。
 *
 * @typeParam TElement - 受け渡す要素の型
 * @param ref - 呼び出し元が渡した ref。省略された場合は何もしない
 * @param element - 引き渡す要素
 * @returns 要素が外れたときに、呼び出し元の ref を後始末する関数
 */
export function assignRef<TElement extends HTMLElement>(
  ref: Ref<TElement> | undefined,
  element: TElement,
): () => void {
  if (typeof ref === "function") {
    const cleanup = ref(element);

    return typeof cleanup === "function" ? cleanup : () => ref(null);
  }

  if (ref) {
    ref.current = element;
  }

  return () => {
    if (ref) {
      ref.current = null;
    }
  };
}
