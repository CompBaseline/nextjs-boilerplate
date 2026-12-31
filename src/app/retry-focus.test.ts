// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { forgetRetry, rememberRetry, restoreRetryFocus } from "./retry-focus";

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
  forgetRetry(retry);
  forgetRetry(otherRetry);
  document.body.replaceChildren();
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

  it("押したボタンが残っていれば、外した focus を戻さない", () => {
    const pressed = addButton();
    pressed.focus();
    rememberRetry(retry);
    pressed.blur();
    restoreRetryFocus(retry, pressed);

    expect(pressed).not.toHaveFocus();
  });
});

describe("forgetRetry", () => {
  it("忘れた後は、focus を戻さない", () => {
    const button = retryAndRebuild();
    forgetRetry(retry);
    restoreRetryFocus(retry, button);

    expect(button).not.toHaveFocus();
  });

  it("ほかの境界の記録は残す", () => {
    const button = retryAndRebuild();
    forgetRetry(otherRetry);
    restoreRetryFocus(retry, button);

    expect(button).toHaveFocus();
  });
});
