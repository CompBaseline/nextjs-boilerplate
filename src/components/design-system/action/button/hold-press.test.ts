// @vitest-environment jsdom

import { fireEvent } from "@testing-library/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdPress } from "./hold-press";

let button: HTMLButtonElement;
const onClick = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  button = document.createElement("button");
  button.addEventListener("click", onClick);
  document.body.append(button);
});

afterEach(() => {
  button.remove();
  onClick.mockClear();
  vi.useRealTimers();
});

describe("holdPress", () => {
  it("待つ間の押下を取り消し、後の処理へ渡さない", () => {
    holdPress(button);

    expect(fireEvent.click(button)).toBe(false);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("待ちが終わったら、次の押下を受け付ける", () => {
    holdPress(button)();

    expect(fireEvent.click(button)).toBe(true);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "キー",
      () => fireEvent.keyDown(button, { key: " " }),
      () => fireEvent.keyUp(button, { key: " " }),
    ],
    ["ポインター", () => fireEvent.pointerDown(button), () => fireEvent.pointerUp(button)],
  ])("待つ間に始まった%sの押下は、待ちの後に離しても受け付けない", (_, press, lift) => {
    const release = holdPress(button);

    press();
    release();
    lift();
    fireEvent.click(button);

    expect(onClick).not.toHaveBeenCalled();
  });

  it("待つ前から続くキーの繰り返しは、待ちの後も受け付けない", () => {
    const release = holdPress(button);

    release();
    fireEvent.keyDown(button, { key: "Enter", repeat: true });
    fireEvent.click(button);

    expect(onClick).not.toHaveBeenCalled();
  });

  it("押下を離した直後でも、押し直せば受け付ける", () => {
    const release = holdPress(button);

    fireEvent.keyDown(button, { key: " " });
    release();
    fireEvent.keyUp(button, { key: " " });
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.click(button);

    expect(onClick).toHaveBeenCalledOnce();
  });

  it.each([
    ["離した", () => fireEvent.pointerUp(window)],
    ["取り消された", () => fireEvent.pointerCancel(window)],
    ["窓を離れた", () => fireEvent.blur(window)],
  ])("%s押下の後は、キーやポインターを伴わない押下も受け付ける", (_, finish) => {
    const release = holdPress(button);

    fireEvent.pointerDown(button);
    release();
    finish();
    vi.runAllTimers();
    fireEvent.click(button);

    expect(onClick).toHaveBeenCalledOnce();
  });

  it("待つ間に離し終えた押下は、待ちの後に持ち越さない", () => {
    const release = holdPress(button);

    fireEvent.pointerDown(button);
    fireEvent.pointerUp(button);
    vi.runAllTimers();
    release();
    fireEvent.click(button);

    expect(onClick).toHaveBeenCalledOnce();
  });
});
