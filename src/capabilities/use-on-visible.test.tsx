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

const fireVisible = () => fire([{ isIntersecting: true }]);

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

function Subject({ onVisible, next }: { onVisible: () => void; next?: string | null }) {
  const ref = useOnVisible(onVisible, { next, rootMargin: "400px" });

  return <div data-testid="sentinel" ref={ref} />;
}

function BareSubject({ onVisible }: { onVisible: () => void }) {
  const ref = useOnVisible(onVisible);

  return <div data-testid="sentinel" ref={ref} />;
}

function CommitSubject({
  onVisible,
  onCommit,
  next,
}: {
  onVisible: () => void;
  onCommit: () => void;
  next?: string | null;
}) {
  const ref = useOnVisible(onVisible, { next });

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

    rerender(<CommitSubject onCommit={fireVisible} onVisible={second} />);

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it("始めることが変わったら、前の見張りを解いて、同じ要素を見張り直す", () => {
    const { getByTestId, rerender } = render(<Subject next="1" onVisible={noop} />);

    rerender(<Subject next="2" onVisible={noop} />);

    expect(disconnected).toBe(1);
    expect(observed).toEqual([getByTestId("sentinel"), getByTestId("sentinel")]);
  });

  it("始めることが変わった直後に、前の見張りの知らせが届いても呼ばず、見張り直してから 1 回だけ呼ぶ", () => {
    const onVisible = vi.fn();
    const { rerender } = render(<CommitSubject next="1" onCommit={noop} onVisible={onVisible} />);

    rerender(<CommitSubject next="2" onCommit={fireVisible} onVisible={onVisible} />);
    expect(onVisible).not.toHaveBeenCalled();

    fireVisible();
    expect(onVisible).toHaveBeenCalledOnce();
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

  it("見張らない指定に変わった直後に見えても、知らせない", () => {
    const onVisible = vi.fn();
    const { rerender } = render(<CommitSubject onCommit={noop} onVisible={onVisible} />);
    expect(observed).toHaveLength(1);

    rerender(<CommitSubject next={null} onCommit={fireVisible} onVisible={onVisible} />);

    expect(onVisible).not.toHaveBeenCalled();
  });

  it("見張らない指定に変わったら購読を解き、戻したら見張り直す", () => {
    const onVisible = vi.fn();
    const { rerender } = render(<Subject onVisible={onVisible} />);

    rerender(<Subject next={null} onVisible={onVisible} />);
    expect(disconnected).toBe(1);

    rerender(<Subject onVisible={onVisible} />);
    fire([{ isIntersecting: true }]);
    expect(observed).toHaveLength(2);
    expect(onVisible).toHaveBeenCalledOnce();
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
