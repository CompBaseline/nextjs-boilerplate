/** 離してから click が届くまでに見込む時間（ミリ秒）。タッチでは、二度押しを見分けるために遅れて届くことがある。 */
const CLICK_DELAY_MS = 300;

/**
 * 応答を待つ間の押下を受け付けない。
 *
 * @remarks
 * 待つ間に始まった押下と、待つ前から続くキーの繰り返しは、待ちが終わった後も離されるまで
 * 受け付けない。待つ間の click だけを止めると、待ちの後に離した押下がもう 1 度送信する。
 *
 * @param button - 押下を止めるボタン。
 * @returns 待ちが終わったことを伝える関数。
 */
export function holdPress(button: HTMLButtonElement): () => void {
  const lifetime = new AbortController();
  const options = { capture: true, signal: lifetime.signal };
  let waiting = true;
  let held = false;
  let release: ReturnType<typeof setTimeout> | undefined;

  const start = () => {
    clearTimeout(release);

    if (waiting) {
      held = true;
    } else {
      lifetime.abort();
    }
  };
  const settle = () => {
    held = false;

    if (!waiting) {
      lifetime.abort();
    }
  };
  const end = () => {
    clearTimeout(release);
    release = setTimeout(settle, CLICK_DELAY_MS);
  };

  button.addEventListener(
    "click",
    (event) => {
      if (waiting || held) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    options,
  );
  window.addEventListener("pointerdown", start, options);
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.repeat) {
        clearTimeout(release);
        held = true;
      } else {
        start();
      }
    },
    options,
  );
  window.addEventListener("pointerup", end, options);
  window.addEventListener("pointercancel", end, options);
  window.addEventListener("keyup", end, options);
  window.addEventListener("blur", end, options);

  return () => {
    waiting = false;
  };
}
