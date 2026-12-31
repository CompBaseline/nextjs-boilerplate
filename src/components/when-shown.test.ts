// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { whenShown } from "./when-shown";

type Seen = Pick<IntersectionObserverEntry, "isIntersecting"> & {
  readonly shown: number;
  readonly whole?: number;
};

let report: (...entries: readonly Seen[]) => void;
const observe = vi.fn();
const disconnect = vi.fn();
let visibility: DocumentVisibilityState;
let stopLast: () => void = () => undefined;

function setVisibility(next: DocumentVisibilityState) {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

function start() {
  const element = document.createElement("h1");
  const onShown = vi.fn();
  const stop = whenShown(element, "/here", onShown);
  stopLast = stop;

  return { element, onShown, stop };
}

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  window.history.replaceState(null, "", "/here");
  observe.mockReset();
  disconnect.mockReset();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe = observe;
      disconnect = disconnect;

      constructor(callback: (entries: readonly object[]) => void) {
        report = (...entries) =>
          callback(
            entries.map(({ isIntersecting, shown, whole = 100 }) => ({
              isIntersecting,
              boundingClientRect: { height: whole },
              intersectionRect: { height: shown },
            })),
          );
      }
    },
  );
});

afterEach(() => {
  stopLast();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("whenShown", () => {
  // ----- 正常系 -----
  it("要素の高さの 9 割が見えたら、描いた後に 1 回だけ呼び、見るのをやめる", () => {
    const { element, onShown } = start();

    expect(observe).toHaveBeenCalledExactlyOnceWith(element);

    report({ isIntersecting: true, shown: 90 });

    expect(onShown).not.toHaveBeenCalled();

    vi.runAllTimers();
    setVisibility("visible");
    vi.runAllTimers();

    expect(onShown).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("知らせた後に、見えたという知らせが遅れて届いても、もう呼ばない", () => {
    const { onShown } = start();
    report({ isIntersecting: true, shown: 100 });
    vi.runAllTimers();

    report({ isIntersecting: true, shown: 100 });
    vi.runAllTimers();

    expect(onShown).toHaveBeenCalledOnce();
  });

  it("隠れているあいだに見える位置へ来ても、前面に戻るまで待つ", () => {
    visibility = "hidden";
    const { onShown } = start();
    report({ isIntersecting: true, shown: 100 });
    vi.runAllTimers();

    expect(onShown).not.toHaveBeenCalled();

    setVisibility("visible");
    vi.runAllTimers();

    expect(onShown).toHaveBeenCalledOnce();
  });

  // ----- 異常系 -----
  it.each<[string, readonly Seen[]]>([
    ["高さの 9 割に届かなければ", [{ isIntersecting: true, shown: 89 }]],
    ["交わっていなければ", [{ isIntersecting: false, shown: 100 }]],
    [
      "いちばん新しい知らせで見えなくなっていれば",
      [
        { isIntersecting: true, shown: 100 },
        { isIntersecting: false, shown: 0 },
      ],
    ],
    ["知らせが空なら", []],
  ])("%s、呼ばない", (_, entries) => {
    const { onShown } = start();
    report(...entries);
    vi.runAllTimers();

    expect(onShown).not.toHaveBeenCalled();
  });

  it("描き終わる前に見えなくなったら、呼ばない", () => {
    const { onShown } = start();
    report({ isIntersecting: true, shown: 100 });
    report({ isIntersecting: false, shown: 0 });
    vi.runAllTimers();

    expect(onShown).not.toHaveBeenCalled();
  });

  it("描き終わる前に別の画面へ移ったら、呼ばない", () => {
    const { onShown } = start();
    report({ isIntersecting: true, shown: 100 });
    window.history.replaceState(null, "", "/there");
    vi.runAllTimers();

    expect(onShown).not.toHaveBeenCalled();
  });

  it("やめた後は、見えたという知らせが遅れて届いても、前面に戻っても呼ばない", () => {
    const { onShown, stop } = start();
    report({ isIntersecting: true, shown: 100 });
    stop();
    report({ isIntersecting: true, shown: 100 });
    setVisibility("visible");
    vi.runAllTimers();

    expect(onShown).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
