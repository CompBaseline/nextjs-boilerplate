/**
 * 応答を待つ間の押下を受け付けない。
 *
 * @remarks
 * 待ちが終わった後も、押し始めが待ちより後の押下だけを受け付ける。待つ間の click だけを止めると、
 * 待ちの後に離した押下がもう 1 度送信する。
 *
 * @param button - 押下を止めるボタン。
 * @returns 待ちが終わったことを伝える関数。
 */
export function holdPress(button: HTMLButtonElement): () => void {
  const pointer = new AbortController();
  const space = new AbortController();
  const enter = new AbortController();
  let waiting = true;

  button.addEventListener(
    "click",
    (event) => {
      if (!waiting && event.detail === 0) {
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();

      if (!waiting) {
        pointer.abort();
      }
    },
    { capture: true, signal: pointer.signal },
  );

  for (const target of [button, ...button.labels]) {
    target.addEventListener(
      "pointerdown",
      () => {
        if (!waiting) {
          pointer.abort();
        }
      },
      { capture: true, signal: pointer.signal },
    );
  }

  button.addEventListener(
    "keydown",
    (event) => {
      if (event.key === " " && !event.repeat && !waiting) {
        space.abort();
      }
    },
    { capture: true, signal: space.signal },
  );
  button.addEventListener(
    "keyup",
    (event) => {
      if (event.key !== " ") {
        return;
      }

      event.preventDefault();

      if (!waiting) {
        space.abort();
      }
    },
    { capture: true, signal: space.signal },
  );

  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Enter") {
        return;
      }

      if (!event.repeat) {
        if (!waiting) {
          enter.abort();
        }

        return;
      }

      const { target } = event;

      if (
        target === button ||
        (target instanceof HTMLInputElement && target.form === button.form)
      ) {
        event.preventDefault();
      }
    },
    { capture: true, signal: enter.signal },
  );

  return () => {
    waiting = false;
  };
}
