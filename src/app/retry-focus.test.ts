// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";

import { rememberRetry, restoreRetryFocus } from "./retry-focus";

function addButton(): HTMLButtonElement {
  return document.body.appendChild(document.createElement("button"));
}

/** 再試行を押し、失敗の画面が作り直されたところまで進める。 */
function retryAndRebuild(): HTMLButtonElement {
  const pressed = addButton();

  pressed.focus();
  rememberRetry();
  pressed.remove();

  return addButton();
}

afterEach(() => {
  // 覚えたことは、focus がほかへ移ると消える。
  addButton().focus();
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
});

describe("rememberRetry", () => {
  it("押したボタンに focus が無ければ、覚えない", () => {
    rememberRetry();
    const button = addButton();
    restoreRetryFocus(button);

    expect(button).not.toHaveFocus();
  });

  it("押した後に focus がほかへ移ったら、忘れる", () => {
    const button = retryAndRebuild();
    const elsewhere = addButton();
    elsewhere.focus();
    elsewhere.blur();
    restoreRetryFocus(button);

    expect(button).not.toHaveFocus();
  });

  it("同じボタンへ focus が戻っただけなら、覚えたままにする", () => {
    const pressed = addButton();
    pressed.focus();
    rememberRetry();
    pressed.blur();
    pressed.focus();
    pressed.remove();
    const button = addButton();
    restoreRetryFocus(button);

    expect(button).toHaveFocus();
  });
});

describe("restoreRetryFocus", () => {
  it("再試行の後に作り直されたボタンへ、focus を戻す", () => {
    const button = retryAndRebuild();
    restoreRetryFocus(button);

    expect(button).toHaveFocus();
  });

  it("再試行を押していなければ、focus を動かさない", () => {
    const button = addButton();
    restoreRetryFocus(button);

    expect(button).not.toHaveFocus();
  });

  it("別の画面へ移っていれば、focus を動かさない", () => {
    const button = retryAndRebuild();
    window.history.replaceState(null, "", "/elsewhere");
    restoreRetryFocus(button);

    expect(button).not.toHaveFocus();
  });

  it("ボタンが外れるときは、何もしない", () => {
    const button = retryAndRebuild();
    restoreRetryFocus(null);
    restoreRetryFocus(button);

    expect(button).toHaveFocus();
  });
});
