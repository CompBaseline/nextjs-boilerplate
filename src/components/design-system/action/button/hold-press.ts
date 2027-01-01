/** ボタンごとの、ポインターと Enter の監視。待つ間に付け直しても、監視は 1 つずつだけにする。 */
const attached = new WeakMap<HTMLButtonElement, readonly AbortController[]>();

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
  const pressTargets: readonly HTMLElement[] = [button, ...button.labels];
  const accepted = new Set<number | undefined>();
  let waiting = true;

  for (const earlier of attached.get(button) ?? []) {
    earlier.abort();
  }

  attached.set(button, [pointer, enter]);

  button.addEventListener(
    "click",
    (event) => {
      // 番号が無いか 0 の click は、出したポインターを見分けられないので、どの押し始めでも受け付ける。
      const pointerId =
        event instanceof PointerEvent && event.pointerId > 0 ? event.pointerId : undefined;

      if (!waiting && (event.detail === 0 || accepted.has(pointerId))) {
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();

      if (!waiting) {
        accepted.add(pointerId);
      }
    },
    { capture: true, signal: pointer.signal },
  );

  for (const target of pressTargets) {
    target.addEventListener(
      "pointerdown",
      (event) => {
        if (!waiting) {
          accepted.add(event.pointerId).add(undefined);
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
      if (!button.isConnected) {
        enter.abort();

        return;
      }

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
    // ref が外れる時点では、ボタンはまだ文書に居る。
    queueMicrotask(() => {
      if (!button.isConnected) {
        enter.abort();
      }
    });
  };
}
