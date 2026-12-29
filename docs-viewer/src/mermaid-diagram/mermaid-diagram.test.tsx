// @vitest-environment jsdom

import { render, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { MermaidDiagram } from "./mermaid-diagram";

const initialize = vi.fn<(options: { theme: string }) => void>();
const run = vi.fn<(options: { nodes: readonly Element[] }) => Promise<void>>();

vi.mock("mermaid", () => ({
  default: { initialize: (o: never) => initialize(o), run: (o: never) => run(o) },
}));

const SOURCE = "flowchart TD\n  A[入力] --> B[出力]";

async function draw({ nodes }: { nodes: readonly Element[] }): Promise<void> {
  for (const node of nodes) {
    const source = node.textContent;

    node.innerHTML = "<svg></svg>";
    await Promise.resolve();
    node.firstElementChild?.setAttribute("aria-label", source);
  }
}

async function fail({ nodes }: { nodes: readonly Element[] }): Promise<void> {
  for (const node of nodes) node.innerHTML = "<svg><text>Syntax error</text></svg>";

  await Promise.reject(new Error("描画できません"));
}

function renderDiagram(): HTMLElement {
  const { container } = render(<MermaidDiagram source={SOURCE} />);
  const diagram = container.querySelector<HTMLElement>('[data-slot="mermaid-diagram"]');

  if (diagram === null) {
    throw new Error("器が描かれていません");
  }

  return diagram;
}

describe("MermaidDiagram", () => {
  beforeEach(() => {
    initialize.mockClear();
    run.mockClear();
    run.mockImplementation(draw);
    vi.unstubAllGlobals();
  });

  it("描き終わるまで原文を見せる", () => {
    run.mockReturnValue(new Promise(() => undefined));

    const diagram = renderDiagram();

    expect(diagram).toHaveAttribute("data-state", "source");
    expect(diagram).toHaveTextContent("A[入力] --> B[出力]");
  });

  it("原文を入れた要素を、器の外で mermaid へ渡して描かせる", async () => {
    const handed: { source: string | null; connected: boolean; inside: boolean }[] = [];

    run.mockImplementation(async (options) => {
      const [node] = options.nodes;

      handed.push({
        source: node?.textContent ?? null,
        connected: node?.isConnected ?? false,
        inside: node?.closest('[data-slot="mermaid-diagram"]') !== null,
      });
      await draw(options);
    });

    renderDiagram();

    await waitFor(() =>
      expect(handed).toEqual([{ source: SOURCE, connected: true, inside: false }]),
    );
    expect(initialize).toHaveBeenCalledTimes(1);
  });

  it("暗い面では暗い配色を選ぶ", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("dark") }));

    renderDiagram();

    await waitFor(() => expect(initialize).toHaveBeenCalledTimes(1));

    expect(initialize.mock.calls[0]?.[0]?.theme).toBe("dark");
  });

  it("明るい面では明るい配色を選ぶ", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));

    renderDiagram();

    await waitFor(() => expect(initialize).toHaveBeenCalledTimes(1));

    expect(initialize.mock.calls[0]?.[0]?.theme).toBe("default");
  });

  it("描き終わったら、原文を図に差し替えて状態で示す", async () => {
    const diagram = renderDiagram();

    await waitFor(() => expect(diagram).toHaveAttribute("data-state", "rendered"));

    expect(diagram.innerHTML).toBe(`<svg aria-label="${SOURCE.replace(">", "&gt;")}"></svg>`);
    expect(document.querySelectorAll("svg")).toHaveLength(1);
  });

  it("描画が 2 度走っても、図は 1 つだけ残る", async () => {
    const { container } = render(<MermaidDiagram source={SOURCE} />, { wrapper: StrictMode });

    await waitFor(() =>
      expect(container.querySelector('[data-slot="mermaid-diagram"]')).toHaveAttribute(
        "data-state",
        "rendered",
      ),
    );

    expect(run).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(document.querySelectorAll("svg")).toHaveLength(1));
  });

  it("原文が変わったら、新しい原文で描き直す", async () => {
    const next = "flowchart TD\n  C[次] --> D[終わり]";
    const { container, rerender } = render(<MermaidDiagram source={SOURCE} />);
    const diagram = container.querySelector('[data-slot="mermaid-diagram"]');

    await waitFor(() => expect(diagram).toHaveAttribute("data-state", "rendered"));

    rerender(<MermaidDiagram source={next} />);

    expect(diagram).toHaveAttribute("data-state", "source");
    expect(diagram?.textContent).toBe(next);
    await waitFor(() => expect(diagram).toHaveAttribute("data-state", "rendered"));
    expect(diagram?.querySelector("svg")).toHaveAttribute("aria-label", next);
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<MermaidDiagram source={SOURCE} />);

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  it("描けなかった場合は原文を残し、描きかけの図を残さない", async () => {
    run.mockImplementation(fail);

    const diagram = renderDiagram();

    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector("svg")).not.toBeInTheDocument());

    expect(diagram).toHaveAttribute("data-state", "source");
    expect(diagram.textContent).toBe(SOURCE);
  });
});
