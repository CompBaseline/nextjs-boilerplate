/** 再試行を押してから、focus がほかの要素へ移っていない画面のパス。 */
let retriedPath: string | null = null;

/**
 * 再試行を押したことを、失敗の画面の外に覚える。
 *
 * @remarks
 * 取り直しがまた失敗すると、framework は失敗の画面を作り直し、押したボタンの focus は失われます。
 * 画面の中の状態も一緒に消えるので、ここに置きます。押したボタンに focus が無ければ覚えません。
 */
export function rememberRetry(): void {
  const pressed = document.activeElement;
  if (!(pressed instanceof HTMLButtonElement)) return;

  const forgetWhenMoved = ({ target }: FocusEvent) => {
    if (target === pressed) return;

    retriedPath = null;
    document.removeEventListener("focusin", forgetWhenMoved);
  };

  retriedPath = window.location.pathname;
  document.addEventListener("focusin", forgetWhenMoved);
}

/**
 * 作り直された再試行のボタンへ、focus を戻す。
 *
 * @remarks
 * 戻すのは、同じ画面で再試行を押し、その後に focus がどこへも移っていないときだけです。
 *
 * @param button - 画面に出た再試行のボタン。外れるときは null
 */
export function restoreRetryFocus(button: HTMLButtonElement | null): void {
  if (button === null || retriedPath !== window.location.pathname) return;
  if (document.activeElement !== document.body) return;

  button.focus();
}
