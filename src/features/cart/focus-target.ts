/** focus の移り先に付ける `data-cart-focus` の値。 */
export const CART_FOCUS_TARGET = {
  /** カートを空にする操作。 */
  CLEAR: "clear",
  /** header に置くカートの入口。 */
  ENTRANCE: "entrance",
} as const;

/** focus の移り先の種類。 */
type CartFocusTarget = (typeof CART_FOCUS_TARGET)[keyof typeof CART_FOCUS_TARGET];

/**
 * 移り先として印を付けた要素を集める。
 *
 * @param target - 移り先の種類
 * @returns 文書の並び順の要素
 */
function elementsOf(target: CartFocusTarget): readonly HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[data-cart-focus="${target}"]`)];
}

/**
 * カートを空にする確認が閉じた後の focus を移す。
 *
 * @remarks
 * カートを空にする操作、カートの入口、`fallbackId` の要素の順に、実際に受け取れた所で止まります。
 * 隠れた要素や使えない要素は受け取れないので、次を試します。
 *
 * @param fallbackId - 印を付けた要素がどれも受け取れないときに移す要素の id
 */
export function focusCart(fallbackId: string): void {
  const candidates = [
    ...elementsOf(CART_FOCUS_TARGET.CLEAR),
    ...elementsOf(CART_FOCUS_TARGET.ENTRANCE),
  ];
  const isMoved = candidates.some((candidate) => {
    candidate.focus();

    return document.activeElement === candidate;
  });

  if (isMoved) return;

  const fallback = document.getElementById(fallbackId);

  fallback?.setAttribute("tabindex", "-1");
  fallback?.focus();
}

/**
 * header に置くカートの入口へ focus を移す。入口が無ければ何もしない。
 */
export function focusCartEntrance(): void {
  elementsOf(CART_FOCUS_TARGET.ENTRANCE)[0]?.focus();
}
