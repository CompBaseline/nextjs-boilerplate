// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import mermaid, { type RenderResult } from "mermaid";
import { StrictMode, useLayoutEffect, useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { MermaidDiagram } from "./mermaid-diagram";

vi.mock("mermaid", { spy: true });

const initialize = vi.mocked(mermaid.initialize);
const draw = vi.mocked(mermaid.render);

const SOURCE = "flowchart TD\n  A[入力] --> B[出力]";
const NEXT = "flowchart TD\n  C[次] --> D[終わり]";

function drawn(source: string): RenderResult {
  const svg = document.createElement("svg");

  svg.setAttribute("aria-label", source);

  return { svg: svg.outerHTML, diagramType: "flowchart-v2" };
}

function leaveDraft(stage: Element | undefined): void {
  stage?.insertAdjacentHTML("beforeend", "<div><svg></svg></div>");
}

function pending(): {
  finish: (drawing: RenderResult) => Promise<void>;
  fail: () => Promise<void>;
} {
  const { promise, resolve, reject } = Promise.withResolvers<RenderResult>();

  draw.mockImplementationOnce((_id, _source, stage) => {
    leaveDraft(stage);

    return promise;
  });

  const settled = (settle: () => void): Promise<void> =>
    act(async () => {
      settle();
      await Promise.allSettled([promise]);
    });

  return {
    finish: (drawing) => settled(() => resolve(drawing)),
    fail: () => settled(() => reject(new Error("描画できません"))),
  };
}

function diagramIn(container: HTMLElement): HTMLElement {
  const diagram = container.querySelector<HTMLElement>('[data-slot="mermaid-diagram"]');

  if (diagram === null) {
    throw new Error("器が描かれていません");
  }

  return diagram;
}

function expectSource(diagram: HTMLElement, source: string): void {
  expect(diagram).toHaveAttribute("data-state", "source");
  expect(diagram.firstElementChild?.textContent).toBe(source);
  expect(diagram.firstElementChild).toHaveClass("whitespace-pre-wrap");
}

function expectDrawn(diagram: HTMLElement, source: string): void {
  expect(diagram).toHaveAttribute("data-state", "rendered");
  expect(diagram.textContent).toBe("");
  expect(diagram.querySelectorAll("svg")).toHaveLength(1);
  expect(diagram.querySelector("svg")).toHaveAttribute("aria-label", source);
}

type PageProps = { source: string; onCommit: (shown: string | null | undefined) => void };

function Page({ source, onCommit }: PageProps) {
  const page = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    onCommit(page.current?.textContent);
  });

  return (
    <div ref={page}>
      <MermaidDiagram source={source} />
    </div>
  );
}

describe("MermaidDiagram", () => {
  beforeEach(() => {
    initialize.mockReset();
    initialize.mockImplementation(() => undefined);
    draw.mockReset();
    draw.mockImplementation((_id, source, stage) => {
      leaveDraft(stage);

      return Promise.resolve(drawn(source));
    });
    vi.unstubAllGlobals();
  });

  it("描き終わるまで、描きかけの図を隠して原文を見せる", async () => {
    pending();

    const diagram = diagramIn(render(<MermaidDiagram source={SOURCE} />).container);

    await waitFor(() => expect(draw).toHaveBeenCalledTimes(1));

    expectSource(diagram, SOURCE);
    expect(diagram.lastElementChild).toHaveClass("invisible");
  });

  it("原文とは別の要素を渡し、原文どおりに描かせる", async () => {
    const diagram = diagramIn(render(<MermaidDiagram source={SOURCE} />).container);

    await waitFor(() => expectDrawn(diagram, SOURCE));

    expect(draw).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^mermaid-[\w-]+$/),
      SOURCE,
      diagram.lastElementChild,
    );
    expect(initialize).toHaveBeenCalledTimes(1);
  });

  it("図を縮めずに実寸で置き、keyboard で届く領域の中で送る", async () => {
    draw.mockResolvedValue({
      svg: '<svg width="100%" style="max-width: 1200px;"><svg style="width: 10px;"></svg></svg>',
      diagramType: "sequence",
    });

    render(<MermaidDiagram source={SOURCE} />);

    const area = screen.getByRole("group", { name: "Diagram" });

    await waitFor(() => expect(area).toHaveAttribute("data-state", "rendered"));

    expect(area).toHaveAttribute("tabindex", "0");
    expect(area).toHaveClass("overflow-x-auto");
    expect([...area.querySelectorAll<SVGSVGElement>("svg")].map((svg) => svg.style.width)).toEqual([
      "1200px",
      "10px",
    ]);
  });

  it("並んだ図に、それぞれ違う id を渡す", async () => {
    render(
      <>
        <MermaidDiagram source={SOURCE} />
        <MermaidDiagram source={SOURCE} />
      </>,
    );

    await waitFor(() => expect(draw).toHaveBeenCalledTimes(2));

    expect(new Set(draw.mock.calls.map(([id]) => id)).size).toBe(2);
  });

  it("先頭の空行だけを除き、字下げを残して描かせる", async () => {
    const indented = `  ---\n  title: 題\n  ---\n${SOURCE}\n`;

    render(<MermaidDiagram source={`\n \n${indented}`} />);

    await waitFor(() => expect(draw).toHaveBeenCalledTimes(1));

    expect(draw.mock.calls[0]?.[1]).toBe(indented);
  });

  it("図に付ける操作を、置いた後の図へつなぐ", async () => {
    const bound: (string | null | undefined)[] = [];

    draw.mockResolvedValue({
      ...drawn(SOURCE),
      bindFunctions: (element) => {
        bound.push(element.querySelector("svg")?.getAttribute("aria-label"));
      },
    });

    const diagram = diagramIn(render(<MermaidDiagram source={SOURCE} />).container);

    await waitFor(() => expectDrawn(diagram, SOURCE));

    expect(bound).toEqual([SOURCE]);
  });

  it("暗い面では暗い配色を選ぶ", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("dark") }));

    render(<MermaidDiagram source={SOURCE} />);

    await waitFor(() => expect(initialize).toHaveBeenCalledTimes(1));

    expect(initialize.mock.calls[0]?.[0]?.theme).toBe("dark");
  });

  it("明るい面では明るい配色を選ぶ", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));

    render(<MermaidDiagram source={SOURCE} />);

    await waitFor(() => expect(initialize).toHaveBeenCalledTimes(1));

    expect(initialize.mock.calls[0]?.[0]?.theme).toBe("default");
  });

  it("描けなかった場合は、描きかけの図を消して原文を残す", async () => {
    const drawing = pending();
    const diagram = diagramIn(render(<MermaidDiagram source={SOURCE} />).container);

    await waitFor(() => expect(diagram.querySelector("svg")).toBeInTheDocument());
    await drawing.fail();
    await waitFor(() => expect(diagram.querySelector("svg")).not.toBeInTheDocument());

    expectSource(diagram, SOURCE);
  });

  it("effect が 2 度走っても、1 度だけ描かせる", async () => {
    const drawing = pending();
    const { container } = render(<MermaidDiagram source={SOURCE} />, { wrapper: StrictMode });

    await waitFor(() => expect(draw).toHaveBeenCalledTimes(1));
    expectSource(diagramIn(container), SOURCE);

    await drawing.finish(drawn(SOURCE));
    await waitFor(() => expectDrawn(diagramIn(container), SOURCE));
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("描いている間に外れたら、描けた図に操作をつながない", async () => {
    const bindFunctions = vi.fn<(element: Element) => void>();
    const drawing = pending();
    const { unmount } = render(<MermaidDiagram source={SOURCE} />);

    await waitFor(() => expect(draw).toHaveBeenCalledTimes(1));
    unmount();
    await drawing.finish({ ...drawn(SOURCE), bindFunctions });

    expect(bindFunctions).not.toHaveBeenCalled();
  });

  it("原文が変わったら、描き終えた図を同じ commit で新しい原文に替える", async () => {
    const onCommit = vi.fn<(shown: string | null | undefined) => void>();
    const { container, rerender } = render(<Page onCommit={onCommit} source={SOURCE} />);

    await waitFor(() => expectDrawn(diagramIn(container), SOURCE));
    pending();
    rerender(<Page onCommit={onCommit} source={NEXT} />);

    expect(onCommit.mock.calls).toEqual([[SOURCE], [NEXT]]);
    expectSource(diagramIn(container), NEXT);
  });

  it("描いた原文へ戻っても、次に描けるまで原文を見せる", async () => {
    const { container, rerender } = render(<MermaidDiagram source={SOURCE} />);

    await waitFor(() => expectDrawn(diagramIn(container), SOURCE));

    draw.mockRejectedValue(new Error("描画できません"));
    rerender(<MermaidDiagram source={NEXT} />);
    await waitFor(() => expect(draw).toHaveBeenCalledTimes(2));
    expectSource(diagramIn(container), NEXT);

    rerender(<MermaidDiagram source={SOURCE} />);
    await waitFor(() => expect(draw).toHaveBeenCalledTimes(3));
    expectSource(diagramIn(container), SOURCE);
  });

  it.each([
    ["結果", (first: ReturnType<typeof pending>) => first.finish(drawn(SOURCE))],
    ["失敗", (first: ReturnType<typeof pending>) => first.fail()],
  ])("描いている間に原文が変わったら、前の原文の%sを使わない", async (_what, settle) => {
    const first = pending();
    const second = pending();
    const { container, rerender } = render(<MermaidDiagram source={SOURCE} />);

    await waitFor(() => expect(draw).toHaveBeenCalledTimes(1));
    rerender(<MermaidDiagram source={NEXT} />);
    await waitFor(() => expect(draw).toHaveBeenCalledTimes(2));

    await settle(first);
    expectSource(diagramIn(container), NEXT);
    expect(diagramIn(container).querySelector("svg")).toBeInTheDocument();

    await second.finish(drawn(NEXT));
    await waitFor(() => expectDrawn(diagramIn(container), NEXT));
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<MermaidDiagram source={SOURCE} />);

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
