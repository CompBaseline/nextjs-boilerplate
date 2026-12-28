// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useScrollEdges } from "./use-scroll-edges";

const observed: Element[] = [];
const disconnect = vi.fn();
let resize: () => void = () => undefined;

beforeEach(() => {
  observed.length = 0;
  disconnect.mockReset();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe(element: Element) {
        observed.push(element);
      }
      disconnect = disconnect;
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function Area({ mounted = true }: { readonly mounted?: boolean }) {
  const area = useRef<HTMLDivElement>(null);
  const { above, below } = useScrollEdges(area);

  return (
    <>
      <output>{`上 ${above} 下 ${below}`}</output>
      {mounted ? (
        <div data-testid="area" ref={area}>
          <p>中身</p>
        </div>
      ) : null}
    </>
  );
}

function setSizes(scrollTop: number, scrollHeight: number): HTMLElement {
  const area = screen.getByTestId("area");
  for (const [name, value] of Object.entries({ scrollTop, scrollHeight, clientHeight: 100 })) {
    Object.defineProperty(area, name, { configurable: true, value });
  }

  return area;
}

describe("useScrollEdges", () => {
  it.each([
    { scrollTop: 12, scrollHeight: 124, edges: "上 false 下 false" },
    { scrollTop: 13, scrollHeight: 126, edges: "上 true 下 true" },
    { scrollTop: 0, scrollHeight: 100, edges: "上 false 下 false" },
  ])(
    "$scrollTop まで送り、中身が $scrollHeight なら「$edges」と答える",
    ({ scrollTop, scrollHeight, edges }) => {
      render(<Area />);

      fireEvent.scroll(setSizes(scrollTop, scrollHeight));

      expect(screen.getByRole("status")).toHaveTextContent(edges);
    },
  );

  it("送らなくても、面か中身の大きさが変われば測り直す", () => {
    render(<Area />);
    const area = setSizes(0, 300);

    act(() => resize());

    expect(screen.getByRole("status")).toHaveTextContent("上 false 下 true");
    expect(observed).toEqual([area, screen.getByText("中身")]);
  });

  it("画面を離れたら、測るのをやめる", () => {
    const added = vi.spyOn(HTMLElement.prototype, "addEventListener");
    const { unmount } = render(<Area />);
    const area = screen.getByTestId("area");
    const measure = added.mock.calls.find(
      ([type], index) => type === "scroll" && added.mock.contexts[index] === area,
    )?.[1];
    added.mockRestore();
    const removed = vi.spyOn(area, "removeEventListener");

    unmount();

    expect(disconnect).toHaveBeenCalledOnce();
    expect(removed).toHaveBeenCalledWith("scroll", measure);
    expect(measure).toBeInstanceOf(Function);
  });

  it("測る面が無ければ、どちらにも続きは無いと答える", () => {
    render(<Area mounted={false} />);

    expect(screen.getByRole("status")).toHaveTextContent("上 false 下 false");
    expect(observed).toEqual([]);
  });
});
