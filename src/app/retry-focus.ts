/** 再試行を押したことの記録。 */
type Retried = {
  /** 押した境界の `retry`。境界ごとに 1 つで、失敗の画面が作り直されても変わらない。 */
  readonly retry: () => void;
  /** 押したボタン。 */
  readonly pressed: HTMLButtonElement;
  /** focus の移動を見張るのをやめる。 */
  readonly stopWatching: () => void;
};

let retried: Retried | null = null;

/**
 * 再試行を押したことを、失敗の画面の外に覚える。
 *
 * @remarks
 * 取り直しがまた失敗すると、framework は失敗の画面を作り直し、押したボタンの focus は失われます。
 * 画面の中の状態も一緒に消えるので、ここに置きます。押したボタンに focus が無ければ覚えません。
 * 押した後に focus がほかの要素へ移ったら忘れます。
 *
 * @param retry - 押した境界の `retry`
 */
export function rememberRetry(retry: () => void): void {
  if (retried !== null) forgetRetry(retried.retry);

  const pressed = document.activeElement;
  if (!(pressed instanceof HTMLButtonElement)) return;

  const watching = new AbortController();
  retried = { retry, pressed, stopWatching: () => watching.abort() };
  document.addEventListener(
    "focusin",
    ({ target }) => {
      if (target !== pressed) forgetRetry(retry);
    },
    { signal: watching.signal },
  );
}

/**
 * 作り直された再試行のボタンへ、focus を戻す。
 *
 * @remarks
 * 戻すのは、同じ境界で再試行を押し、その後に focus がどこへも移っていないときだけです。
 *
 * @param retry - ボタンのある境界の `retry`
 * @param button - 画面に出た再試行のボタン
 */
export function restoreRetryFocus(retry: () => void, button: HTMLButtonElement): void {
  if (retried?.retry !== retry || retried.pressed === button) return;
  if (document.activeElement !== document.body) return;

  forgetRetry(retry);
  button.focus();
}

/**
 * 再試行を押したことを忘れる。
 *
 * @param retry - 忘れる境界の `retry`。ほかの境界の記録は残す
 */
export function forgetRetry(retry: () => void): void {
  if (retried?.retry !== retry) return;

  retried.stopWatching();
  retried = null;
}
