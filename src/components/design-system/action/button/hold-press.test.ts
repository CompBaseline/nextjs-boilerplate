// @vitest-environment jsdom

import { fireEvent } from "@testing-library/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdPress } from "./hold-press";

let button: HTMLButtonElement;
const onClick = vi.fn();
let release = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  button = document.createElement("button");
  button.addEventListener("click", onClick);
  document.body.append(button);
});

afterEach(() => {
  release();
  fireEvent.blur(window);
  vi.runAllTimers();
  button.remove();
  onClick.mockClear();
  vi.useRealTimers();
});

/** 待ちを始める。止めたままの待ちは、ケースの後に終える。 */
function wait(): () => void {
  release = holdPress(button);

  return release;
}

const POINTER = {
  press: () => fireEvent.pointerDown(button, { pointerId: 1 }),
  lift: () => fireEvent.pointerUp(button, { pointerId: 1 }),
};
const SPACE = {
  press: () => fireEvent.keyDown(button, { key: " " }),
  lift: () => fireEvent.keyUp(button, { key: " " }),
};

describe("holdPress", () => {
  it("待つ間の押下を取り消し、後の処理へ渡さない", () => {
    wait();

    expect(fireEvent.click(button)).toBe(false);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("待ちが終わったら、次の押下を受け付ける", () => {
    wait()();

    expect(fireEvent.click(button)).toBe(true);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("待つ間に一度押して離し終えても、待つ間は次の押下も取り消す", () => {
    wait();

    POINTER.press();
    POINTER.lift();
    vi.runAllTimers();
    fireEvent.click(button);

    expect(onClick).not.toHaveBeenCalled();
  });

  it.each([
    ["キー", SPACE],
    ["ポインター", POINTER],
  ])("待つ間に始まった%sの押下は、待ちの後に離しても受け付けない", (_, { press, lift }) => {
    wait();

    press();
    release();
    vi.advanceTimersByTime(1000);
    lift();
    fireEvent.click(button);

    expect(onClick).not.toHaveBeenCalled();
  });

  it.each([
    ["キー", SPACE],
    ["ポインター", POINTER],
  ])("待つ前から続く%sの押下は、待ちの後に離しても受け付けない", (_, { press, lift }) => {
    press();
    wait()();
    lift();
    fireEvent.click(button);

    expect(onClick).not.toHaveBeenCalled();
  });

  it.each([
    ["別の要素から focus が移って", () => fireEvent.blur(document.body)],
    [
      "ほかのキーを押して",
      () => {
        fireEvent.keyDown(button, { key: "Shift" });
        fireEvent.keyUp(button, { key: "Shift" });
      },
    ],
  ])("待つ間に始まった押下は、%sも、離すまで受け付けない", (_, interrupt) => {
    wait();

    POINTER.press();
    interrupt();
    vi.runAllTimers();
    release();
    interrupt();
    vi.runAllTimers();
    POINTER.lift();
    fireEvent.click(button);

    expect(onClick).not.toHaveBeenCalled();
  });

  it("離してから遅れて届く click も受け付けない", () => {
    wait();

    POINTER.press();
    POINTER.lift();
    release();
    vi.advanceTimersByTime(299);
    fireEvent.click(button);

    expect(onClick).not.toHaveBeenCalled();
  });

  it("離した直後に押し直して続けている押下は、前に離した時から時間が過ぎても受け付けない", () => {
    wait();

    POINTER.press();
    POINTER.lift();
    POINTER.press();
    release();
    vi.runAllTimers();
    POINTER.lift();
    fireEvent.click(button);

    expect(onClick).not.toHaveBeenCalled();
  });

  it("待つ前から続くキーの繰り返しは、待ちの後も受け付けない", () => {
    wait();

    release();
    fireEvent.keyDown(button, { key: "Enter", repeat: true });
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();

    fireEvent.keyUp(button, { key: "Enter" });
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("押下を離した直後でも、押し直せば受け付ける", () => {
    wait();

    SPACE.press();
    release();
    SPACE.lift();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();

    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it.each([
    ["離した", () => fireEvent.pointerUp(window, { pointerId: 1 })],
    ["取り消された", () => fireEvent.pointerCancel(window, { pointerId: 1 })],
    ["メニューが開いた", () => fireEvent.contextMenu(button)],
    ["窓を離れた", () => fireEvent.blur(window)],
  ])("%s押下の後は、キーやポインターを伴わない押下も受け付ける", (_, finish) => {
    wait();

    POINTER.press();
    release();
    finish();
    vi.runAllTimers();
    fireEvent.click(button);

    expect(onClick).toHaveBeenCalledOnce();
  });

  it("Meta と押した Enter は、離した知らせが届かなくても、Meta を離せば次の押下を受け付ける", () => {
    wait();

    fireEvent.keyDown(button, { key: "Enter", metaKey: true });
    fireEvent.keyUp(button, { key: "Meta" });
    vi.runAllTimers();
    release();
    fireEvent.click(button);

    expect(onClick).toHaveBeenCalledOnce();
  });

  it("待つ間に離し終えた押下は、待ちの後に持ち越さない", () => {
    wait();

    fireEvent.pointerDown(button);
    fireEvent.pointerUp(button);
    vi.runAllTimers();
    release();
    fireEvent.click(button);

    expect(onClick).toHaveBeenCalledOnce();
  });
});
