/** 見えている高さが、要素の高さのこの割合を超えたら、どの行も見えているとみなす。 */
const FULLY_VISIBLE = 0.9;
const THRESHOLDS = Array.from({ length: 21 }, (_, step) => step / 20);

/**
 * 要素のどの行も見えていて、ページが前面にあり、パスが変わっていなければ、描いた後に 1 回だけ呼ぶ。
 *
 * @remarks
 * 見えているかは高さで見る。横にはみ出した長い見出しは、面積で見ると見えていないことになる。
 *
 * @param element - 見せる要素
 * @param path - 見せるはずの画面のパス
 * @param onShown - 見えたときに呼ぶ関数
 * @returns 見るのをやめる関数
 */
export function whenShown(element: Element, path: string, onShown: () => void): () => void {
  let isWatching = true;
  let isInView = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /**
   * いま見えているか。
   *
   * @returns 見えていれば true
   */
  const isShown = () =>
    isWatching &&
    isInView &&
    document.visibilityState === "visible" &&
    window.location.pathname === path;
  /** 見えていれば、見るのをやめて知らせる。 */
  const reveal = () => {
    if (!isShown()) return;

    stop();
    onShown();
  };
  /** 描き終えた後にもう一度確かめる。 */
  const confirmLater = () => {
    clearTimeout(timer);
    if (!isShown()) return;

    // 呼ぶのは上の reveal だけで、外から受け取った文字列は渡らない。
    timer = setTimeout(reveal, 0); // DevSkim: ignore DS172411
  };
  const observer = new IntersectionObserver(
    (entries) => {
      isInView = entries
        .slice(-1)
        .some(
          ({ boundingClientRect, intersectionRect, isIntersecting }) =>
            isIntersecting && intersectionRect.height >= boundingClientRect.height * FULLY_VISIBLE,
        );
      confirmLater();
    },
    { threshold: THRESHOLDS },
  );
  /** 見るのをやめる。 */
  const stop = () => {
    isWatching = false;
    clearTimeout(timer);
    observer.disconnect();
    document.removeEventListener("visibilitychange", confirmLater);
  };

  observer.observe(element);
  document.addEventListener("visibilitychange", confirmLater);

  return stop;
}
