/** 離してから click が届くまでに見込む時間（ミリ秒）。タッチでは、二度押しを見分けるために遅れて届くことがある。 */
const CLICK_DELAY_MS = 300;

const PRESS_KEYS: readonly string[] = ["Enter", " "];

/**
 * 応答を待つ間の押下を受け付けない。
 *
 * @remarks
 * 待つ間に始まった押下も、待つ前から続く押下も、待ちが終わった後で離されるまで受け付けない。
 * 待つ間の click だけを止めると、待ちの後に離した押下がもう 1 度送信する。
 *
 * @param button - 押下を止めるボタン。
 * @returns 待ちが終わったことを伝える関数。
 */
export function holdPress(button: HTMLButtonElement): () => void {
  const lifetime = new AbortController();
  const options = { capture: true, signal: lifetime.signal };
  const held = new Set<string | number>();
  let waiting = true;
  let lifting = false;
  let settling: ReturnType<typeof setTimeout> | undefined;

  /**
   * 押下の始まりを受け取る。待ちの後に始まり、ほかに続く押下が無ければ、止めるのをやめる。
   *
   * @param press - ポインターの ID か、キーの名前。
   * @param continued - 前から続くキーの繰り返しか。
   */
  const start = (press: string | number, continued: boolean) => {
    clearTimeout(settling);
    lifting = false;
    held.delete(press);

    if (waiting || continued) {
      held.add(press);
    } else if (held.size === 0) {
      lifetime.abort();
    }
  };
  /**
   * 押下が離されたことを受け取る。遅れて届く click に備え、止めるのは少し後まで続ける。
   *
   * @param presses - 離された押下。
   */
  const lift = (presses: Iterable<string | number>) => {
    for (const press of presses) {
      held.delete(press);
    }

    lifting = true;
    clearTimeout(settling);
    settling = setTimeout(() => {
      lifting = false;

      if (!waiting && held.size === 0) {
        lifetime.abort();
      }
    }, CLICK_DELAY_MS);
  };

  button.addEventListener(
    "click",
    (event) => {
      if (waiting || lifting || held.size > 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    options,
  );
  window.addEventListener("pointerdown", (event) => start(event.pointerId, false), options);
  window.addEventListener("pointerup", (event) => lift([event.pointerId]), options);
  window.addEventListener("pointercancel", (event) => lift([event.pointerId]), options);
  window.addEventListener(
    "keydown",
    (event) => {
      if (PRESS_KEYS.includes(event.key)) {
        start(event.key, event.repeat);
      }
    },
    options,
  );
  window.addEventListener(
    "keyup",
    (event) => {
      if (event.key === "Meta") {
        lift(PRESS_KEYS);
      } else if (PRESS_KEYS.includes(event.key)) {
        lift([event.key]);
      }
    },
    options,
  );
  window.addEventListener("contextmenu", () => lift([...held]), options);
  window.addEventListener("blur", () => lift([...held]), { signal: lifetime.signal });

  return () => {
    waiting = false;
  };
}
