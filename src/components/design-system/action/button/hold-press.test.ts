// @vitest-environment jsdom

import { fireEvent } from "@testing-library/dom";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  onTestFinished,
  vi,
} from "vitest";
import { holdPress } from "./hold-press";

const onClick = vi.fn();
let button: HTMLButtonElement;
let field: HTMLInputElement;
let label: HTMLLabelElement;
let release = () => {};

/** セレクターに合う要素を探す。無ければ、組み立ての誤りとして落とす。 */
function find<E extends Element>(selector: string, type: new () => E): E {
  const found = document.querySelector(selector);

  if (!(found instanceof type)) {
    throw new Error(`${selector} が見つかりません`);
  }

  return found;
}

beforeEach(() => {
  document.body.innerHTML = `
    <form>
      <input id="field" />
      <textarea></textarea>
      <label for="send">送信</label>
      <button id="send" type="button">送る</button>
    </form>
    <form><input id="search" /></form>
  `;
  button = find("button", HTMLButtonElement);
  field = find("#field", HTMLInputElement);
  label = find("label", HTMLLabelElement);
  button.addEventListener("click", onClick);
});

afterEach(() => {
  release();
  fireEvent.keyDown(document.body, { key: "Enter" });
  document.body.replaceChildren();
  onClick.mockClear();
});

/** 待ちを始める。止めたままの待ちは、ケースの後に終える。 */
function wait(): () => void {
  release = holdPress(button);

  return release;
}

/** ポインターを離したときに届く click。キーや支援技術の click と違い、押した回数を持つ。 */
function clickByPointer(): boolean {
  return fireEvent.click(button, { detail: 1 });
}

/** window に付けた Enter の監視が、付けた順に、まだ続いているか。 */
function enterWatches(listen: MockInstance<typeof window.addEventListener>): boolean[] {
  return listen.mock.calls
    .filter(([type]) => type === "keydown")
    .map(([, , options]) => typeof options === "object" && options.signal?.aborted === false);
}

describe("holdPress", () => {
  // ----- 待つ間 -----
  it.each([
    ["ポインター", 1],
    ["キーや支援技術", 0],
  ])("待つ間は、%sの押下を何度でも取り消し、後の処理へ渡さない", (_, detail) => {
    wait();

    fireEvent.pointerDown(button);
    expect(fireEvent.click(button, { detail })).toBe(false);
    fireEvent.pointerDown(button);
    expect(fireEvent.click(button, { detail })).toBe(false);
    expect(onClick).not.toHaveBeenCalled();
  });

  // ----- 待ちより前か、待つ間に押し始めたとき -----
  it("待つ間に押し始めたポインターは、待ちの後に離しても受け付けない", () => {
    wait();

    fireEvent.pointerDown(button);
    release();

    expect(clickByPointer()).toBe(false);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("待つ前から押していたポインターは、待ちの後に離しても受け付けない", () => {
    fireEvent.pointerDown(button);
    wait()();

    expect(clickByPointer()).toBe(false);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("押し続けているポインターは、待ちの後に別のキーで押してから離しても受け付けない", () => {
    wait();

    fireEvent.pointerDown(button);
    release();
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.keyDown(button, { key: " " });
    expect(fireEvent.keyUp(button, { key: " " })).toBe(true);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();

    expect(clickByPointer()).toBe(false);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("指で押し続けているボタンは、待ちの後にマウスで押しても、指を離したときは受け付けない", () => {
    const [finger, mouse] = [2, 1];
    const clickBy = (pointerId: number) =>
      fireEvent(
        button,
        new PointerEvent("click", { bubbles: true, cancelable: true, detail: 1, pointerId }),
      );
    wait();

    fireEvent.pointerDown(button, { pointerId: finger });
    release();
    fireEvent.pointerDown(button, { pointerId: mouse });

    expect(clickBy(finger)).toBe(false);
    expect(clickBy(mouse)).toBe(true);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("待つ間に押し始めた Space は、待ちの後に離しても受け付けない", () => {
    wait();

    fireEvent.keyDown(button, { key: " " });
    release();
    fireEvent.keyDown(button, { key: " ", repeat: true });

    expect(fireEvent.keyUp(button, { key: " " })).toBe(false);
  });

  it("待つ前から押していた Space は、待ちの後に離しても受け付けない", () => {
    fireEvent.keyDown(button, { key: " " });
    wait()();

    expect(fireEvent.keyUp(button, { key: " " })).toBe(false);
  });

  it("押し続けている Enter の繰り返しは、待ちの後も、ボタンでも同じフォームの入力欄でも受け付けない", () => {
    wait();

    fireEvent.keyDown(field, { key: "Enter" });
    release();

    expect(fireEvent.keyDown(field, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(false);
  });

  it("押し続けている Enter の繰り返しでも、改行や別のフォームの入力は妨げない", () => {
    wait()();

    for (const elsewhere of [
      find("textarea", HTMLTextAreaElement),
      find("#search", HTMLInputElement),
    ]) {
      expect(fireEvent.keyDown(elsewhere, { key: "Enter", repeat: true })).toBe(true);
    }
  });

  // ----- 待ちより後に押し始めたとき -----
  it("待ちの後は、押し始めの知らせを伴わない押下を、1 回目から受け付ける", () => {
    wait();

    fireEvent.pointerDown(button);
    fireEvent.keyDown(button, { key: " " });
    release();

    expect(fireEvent.click(button)).toBe(true);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it.each([
    ["ボタン", () => button],
    ["ボタンの label", () => label],
  ])("待ちの後に%sで押し始めたポインターは、1 回目から受け付ける", (_, target) => {
    wait();

    fireEvent.pointerDown(button);
    release();
    fireEvent.pointerDown(target());

    expect(clickByPointer()).toBe(true);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("待ちの後に押し始めた Space と Enter は、1 回目から受け付ける", () => {
    wait();

    fireEvent.keyDown(button, { key: " " });
    release();
    fireEvent.keyDown(button, { key: " " });
    expect(fireEvent.keyUp(button, { key: " " })).toBe(true);

    expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(field, { key: "Enter", repeat: true })).toBe(true);
  });

  it("押し始めが分からないポインターを受け付けないのは、待ちが続いても、待ちの後の 1 回だけにする", () => {
    wait()();
    wait()();

    expect(clickByPointer()).toBe(false);
    expect(clickByPointer()).toBe(true);
  });

  it("離すところだけが届いた Space を受け付けないのは、待ちの後の 1 回だけにする", () => {
    wait()();

    expect(fireEvent.keyUp(button, { key: " " })).toBe(false);
    expect(fireEvent.keyUp(button, { key: " " })).toBe(true);
  });

  it("押下に使わないキーは、待つ間も妨げない", () => {
    wait();

    expect(fireEvent.keyDown(button, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyUp(button, { key: "Tab" })).toBe(true);
  });

  // ----- ボタンが外れたとき -----
  it("待つ間にボタンが外れたら、画面全体で聞く Enter の監視をやめる", async () => {
    const listen = vi.spyOn(window, "addEventListener");
    onTestFinished(() => listen.mockRestore());
    wait();

    button.remove();
    release();
    await Promise.resolve();

    expect(enterWatches(listen)).toEqual([false]);
  });

  it("待ちが終わった後にボタンが外れても、押し続けている Enter の繰り返しを妨げず、監視をやめる", async () => {
    const listen = vi.spyOn(window, "addEventListener");
    onTestFinished(() => listen.mockRestore());
    const outside = document.createElement("input");
    document.body.append(outside);
    wait()();
    await Promise.resolve();
    expect(enterWatches(listen)).toEqual([true]);

    button.remove();

    expect(fireEvent.keyDown(outside, { key: "Enter", repeat: true })).toBe(true);
    expect(enterWatches(listen)).toEqual([false]);
  });

  // ----- 待ちが続けて起きたとき -----
  it("待ちを繰り返しても、画面全体で聞く Enter の監視は 1 つだけ残す", () => {
    const listen = vi.spyOn(window, "addEventListener");
    onTestFinished(() => listen.mockRestore());

    wait()();
    wait()();
    wait();

    expect(enterWatches(listen)).toEqual([false, false, true]);
  });

  it("2 回目の待ちでも、待つ間に押し始めた押下だけを受け付けない", () => {
    wait()();
    fireEvent.pointerDown(button);
    expect(clickByPointer()).toBe(true);

    wait();
    fireEvent.pointerDown(button);
    release();
    expect(clickByPointer()).toBe(false);

    fireEvent.pointerDown(button);
    expect(clickByPointer()).toBe(true);
    expect(onClick).toHaveBeenCalledTimes(2);
  });
});
