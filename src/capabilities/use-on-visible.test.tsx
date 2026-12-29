// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useOnVisible } from "./use-on-visible";

let observed: Element[] = [];
let disconnected = 0;
let options: IntersectionObserverInit | undefined;
let fire: (entries: { isIntersecting: boolean }[]) => void = () => undefined;

beforeEach(() => {
  observed = [];
  disconnected = 0;
  options = undefined;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(
        callback: (entries: { isIntersecting: boolean }[]) => void,
        init?: IntersectionObserverInit,
      ) {
        options = init;
        fire = callback;
      }
      observe(target: Element): void {
        observed.push(target);
      }
      disconnect(): void {
        disconnected += 1;
      }
    },
  );
});

const noop = () => undefined;

function Subject({ onVisible, next }: { onVisible: () => void; next?: string | null }) {
  const ref = useOnVisible(onVisible, { next, rootMargin: "400px" });

  return <div data-testid="sentinel" ref={ref} />;
}

function BareSubject({ onVisible }: { onVisible: () => void }) {
  const ref = useOnVisible(onVisible);

  return <div data-testid="sentinel" ref={ref} />;
}

describe("useOnVisible", () => {
  // ----- 正常系 -----
  it("渡した要素を見張る", () => {
    const { getByTestId } = render(<Subject onVisible={noop} />);

    expect(observed).toEqual([getByTestId("sentinel")]);
    expect(options).toEqual({ rootMargin: "400px" });
  });

  it("指定を省くと、余白なしで見張る", () => {
    const { getByTestId } = render(<BareSubject onVisible={noop} />);

    expect(observed).toEqual([getByTestId("sentinel")]);
    expect(options?.rootMargin).toBeUndefined();
  });

  it("見えたら知らせる", () => {
    const onVisible = vi.fn();

    render(<Subject onVisible={onVisible} />);
    fire([{ isIntersecting: true }]);

    expect(onVisible).toHaveBeenCalledOnce();
  });

  it("いちばん新しい処理を呼ぶ", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Subject onVisible={first} />);

    rerender(<Subject onVisible={second} />);
    fire([{ isIntersecting: true }]);

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it("始めることが変わったら、前の見張りを解いて、同じ要素を見張り直す", () => {
    const { getByTestId, rerender } = render(<Subject next="1" onVisible={noop} />);

    rerender(<Subject next="2" onVisible={noop} />);

    expect(disconnected).toBe(1);
    expect(observed).toEqual([getByTestId("sentinel"), getByTestId("sentinel")]);
  });

  it("始めることが同じなら、処理が変わっても見張り直さない", () => {
    const { rerender } = render(<Subject next="1" onVisible={vi.fn()} />);

    rerender(<Subject next="1" onVisible={vi.fn()} />);

    expect(disconnected).toBe(0);
    expect(observed).toHaveLength(1);
  });

  it("見張るのをやめた後に届いた通知では、知らせない", () => {
    const onVisible = vi.fn();
    const { unmount } = render(<Subject onVisible={onVisible} />);

    unmount();
    fire([{ isIntersecting: true }]);

    expect(onVisible).not.toHaveBeenCalled();
  });

  it("見張らない指定では購読を持たない", () => {
    render(<Subject next={null} onVisible={noop} />);

    expect(observed).toEqual([]);
  });

  // ----- 異常系 -----
  it("交差していない知らせでは呼ばない", () => {
    const onVisible = vi.fn();

    render(<Subject onVisible={onVisible} />);
    fire([{ isIntersecting: false }]);

    expect(onVisible).not.toHaveBeenCalled();
  });

  it("外れるときに購読を解く", () => {
    const { unmount } = render(<Subject onVisible={noop} />);

    unmount();

    expect(disconnected).toBe(1);
  });
});
