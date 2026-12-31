// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";

import { CART_FOCUS_TARGET, focusCart, focusCartEntrance } from "./focus-target";

const MAIN_ID = "main";

/** 名前を持つボタンを置く。 */
function addButton(name: string, target: string, isDisabled = false): HTMLButtonElement {
  const button = document.createElement("button");
  button.textContent = name;
  button.setAttribute("data-cart-focus", target);
  button.disabled = isDisabled;
  document.body.append(button);

  return button;
}

/** 本文を置く。 */
function addMain(): HTMLElement {
  const main = document.createElement("main");
  main.id = MAIN_ID;
  document.body.append(main);

  return main;
}

beforeEach(() => {
  document.body.replaceChildren();
});

describe("CART_FOCUS_TARGET", () => {
  it("空にする操作と入口を、別の値で指す", () => {
    expect(new Set(Object.values(CART_FOCUS_TARGET)).size).toBe(2);
  });
});

describe("focusCart", () => {
  it("空にする操作と入口の両方があれば、並び順によらず空にする操作へ移す", () => {
    addButton("入口", CART_FOCUS_TARGET.ENTRANCE);
    const clear = addButton("空にする", CART_FOCUS_TARGET.CLEAR);

    focusCart(MAIN_ID);

    expect(document.activeElement).toBe(clear);
  });

  it("空にする操作が focus を受け取れなければ、入口へ移す", () => {
    addButton("空にする", CART_FOCUS_TARGET.CLEAR, true);
    const entrance = addButton("入口", CART_FOCUS_TARGET.ENTRANCE);

    focusCart(MAIN_ID);

    expect(document.activeElement).toBe(entrance);
  });

  it("どちらも無ければ、本文へ移す", () => {
    const main = addMain();

    focusCart(MAIN_ID);

    expect(document.activeElement).toBe(main);
  });

  it("移す先が 1 つも無ければ、何もしない", () => {
    focusCart(MAIN_ID);

    expect(document.activeElement).toBe(document.body);
  });
});

describe("focusCartEntrance", () => {
  it("空にする操作があっても、入口へ移す", () => {
    addButton("空にする", CART_FOCUS_TARGET.CLEAR);
    const entrance = addButton("入口", CART_FOCUS_TARGET.ENTRANCE);

    focusCartEntrance();

    expect(document.activeElement).toBe(entrance);
  });

  it("入口が無ければ、focus を動かさない", () => {
    const clear = addButton("空にする", CART_FOCUS_TARGET.CLEAR);
    clear.focus();

    focusCartEntrance();

    expect(document.activeElement).toBe(clear);
  });
});
