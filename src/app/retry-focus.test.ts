// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { rememberRetry, restoreRetryFocus } from "./retry-focus";

const retry = vi.fn();
const otherRetry = vi.fn();

function addButton(): HTMLButtonElement {
  return document.body.appendChild(document.createElement("button"));
}

/** 再試行を押し、失敗の画面が作り直されたところまで進める。 */
function retryAndRebuild(): HTMLButtonElement {
  const pressed = addButton();

  pressed.focus();
  rememberRetry(retry);
  pressed.remove();

  return addButton();
}

afterEach(() => {
  // 押したボタンに focus が無ければ、前の記録を忘れるだけになる。
  document.body.replaceChildren();
  rememberRetry(retry);
  window.history.replaceState(null, "", "/");
});

describe("rememberRetry", () => {
  it("押したボタンに focus が無ければ、覚えない", () => {
    rememberRetry(retry);
    const button = addButton();
    restoreRetryFocus(retry, button);

    expect(button).not.toHaveFocus();
  });

  it("押した後に focus がほかへ移ったら、忘れる", () => {
    const button = retryAndRebuild();
    const elsewhere = addButton();
    elsewhere.focus();
    elsewhere.blur();
    restoreRetryFocus(retry, button);

    expect(button).not.toHaveFocus();
  });

  it("同じボタンへ focus が戻っただけなら、覚えたままにする", () => {
    const pressed = addButton();
    pressed.focus();
    rememberRetry(retry);
    pressed.blur();
    pressed.focus();
    pressed.remove();
    const button = addButton();
    restoreRetryFocus(retry, button);

    expect(button).toHaveFocus();
  });

  it("別の境界で押し直したら、前の境界の記録は忘れる", () => {
    const button = retryAndRebuild();
    const other = addButton();
    other.focus();
    rememberRetry(otherRetry);
    other.remove();
    restoreRetryFocus(retry, button);

    expect(button).not.toHaveFocus();
  });
});

describe("restoreRetryFocus", () => {
  it("再試行の後に作り直されたボタンへ、focus を戻す", () => {
    const button = retryAndRebuild();
    restoreRetryFocus(retry, button);

    expect(button).toHaveFocus();
  });

  it("戻すのは 1 度だけにする", () => {
    const button = retryAndRebuild();
    restoreRetryFocus(retry, button);
    button.remove();
    const next = addButton();
    restoreRetryFocus(retry, next);

    expect(next).not.toHaveFocus();
  });

  it("再試行を押していなければ、focus を動かさない", () => {
    const button = addButton();
    restoreRetryFocus(retry, button);

    expect(button).not.toHaveFocus();
  });

  it("別の境界のボタンへは、focus を動かさない", () => {
    const button = retryAndRebuild();
    restoreRetryFocus(otherRetry, button);

    expect(button).not.toHaveFocus();
  });

  it("同じ境界のまま別の画面へ移っていれば、focus を動かさない", () => {
    const button = retryAndRebuild();
    window.history.replaceState(null, "", "/elsewhere");
    restoreRetryFocus(retry, button);

    expect(button).not.toHaveFocus();
  });

  it("focus が移った知らせが届かないまま、ほかの要素が focus を持っていれば、奪わない", () => {
    const button = retryAndRebuild();
    const elsewhere = addButton();
    window.addEventListener("focusin", (event) => event.stopImmediatePropagation(), {
      capture: true,
      once: true,
    });
    elsewhere.focus();
    restoreRetryFocus(retry, button);

    expect(elsewhere).toHaveFocus();
  });

  it("押したボタンが残っていれば、外した focus を戻さない", () => {
    const pressed = addButton();
    pressed.focus();
    rememberRetry(retry);
    pressed.blur();
    restoreRetryFocus(retry, pressed);

    expect(pressed).not.toHaveFocus();
  });
});
