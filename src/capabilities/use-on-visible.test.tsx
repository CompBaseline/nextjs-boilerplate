// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useOnVisible } from "./use-on-visible";

const noop = () => undefined;

let observed: Element[] = [];
let disconnected = 0;
let options: IntersectionObserverInit | undefined;
let fire: (entries: { isIntersecting: boolean }[]) => void = noop;

beforeEach(() => {
  observed = [];
  disconnected = 0;
  options = undefined;
  fire = noop;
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

function Subject({ onVisible, enabled }: { onVisible: () => void; enabled?: boolean }) {
  const ref = useOnVisible(onVisible, { enabled, rootMargin: "400px" });

  return <div data-testid="sentinel" ref={ref} />;
}

function BareSubject({ onVisible }: { onVisible: () => void }) {
  const ref = useOnVisible(onVisible);

  return <div data-testid="sentinel" ref={ref} />;
}

function CommitSubject({
  onVisible,
  onCommit,
  enabled,
}: {
  onVisible: () => void;
  onCommit: () => void;
  enabled?: boolean;
}) {
  const ref = useOnVisible(onVisible, { enabled });

  useLayoutEffect(() => {
    onCommit();
  }, [onCommit]);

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

  it("まとめて届いた通知の 1 つでも見えていれば、1 回だけ知らせる", () => {
    const onVisible = vi.fn();

    render(<Subject onVisible={onVisible} />);
    fire([{ isIntersecting: false }, { isIntersecting: true }]);

    expect(onVisible).toHaveBeenCalledOnce();
  });

  it("処理が変わっても購読を張り直さず、いちばん新しい処理を呼ぶ", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Subject onVisible={first} />);

    rerender(<Subject onVisible={second} />);
    fire([{ isIntersecting: true }]);

    expect(observed).toHaveLength(1);
    expect(disconnected).toBe(0);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it("描き直した直後に見えても、いちばん新しい処理を呼ぶ", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<CommitSubject onCommit={noop} onVisible={first} />);

    rerender(
      <CommitSubject onCommit={() => fire([{ isIntersecting: true }])} onVisible={second} />,
    );

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it("見張るのをやめた後に届いた通知では、知らせない", () => {
    const onVisible = vi.fn();
    const { unmount } = render(<Subject onVisible={onVisible} />);

    unmount();
    fire([{ isIntersecting: true }]);

    expect(onVisible).not.toHaveBeenCalled();
  });

  it("見張らない指定に変わった直後に見えても、知らせない", () => {
    const onVisible = vi.fn();
    const { rerender } = render(<CommitSubject onCommit={noop} onVisible={onVisible} />);
    expect(observed).toHaveLength(1);

    rerender(
      <CommitSubject
        enabled={false}
        onCommit={() => fire([{ isIntersecting: true }])}
        onVisible={onVisible}
      />,
    );

    expect(onVisible).not.toHaveBeenCalled();
  });

  it("見張らない指定に変わったら購読を解き、戻したら見張り直す", () => {
    const onVisible = vi.fn();
    const { rerender } = render(<Subject onVisible={onVisible} />);

    rerender(<Subject enabled={false} onVisible={onVisible} />);
    expect(disconnected).toBe(1);

    rerender(<Subject onVisible={onVisible} />);
    fire([{ isIntersecting: true }]);
    expect(observed).toHaveLength(2);
    expect(onVisible).toHaveBeenCalledOnce();
  });

  it("見張らない指定では購読を持たない", () => {
    render(<Subject enabled={false} onVisible={noop} />);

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
