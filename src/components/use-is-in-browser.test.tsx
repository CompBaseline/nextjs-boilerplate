// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, onTestFinished } from "vitest";

import { useIsInBrowser } from "./use-is-in-browser";

const seen: boolean[] = [];

function Probe() {
  const isInBrowser = useIsInBrowser();

  seen.push(isInBrowser);

  return <output>{isInBrowser ? "ブラウザ" : "server"}</output>;
}

describe("useIsInBrowser", () => {
  it("server の描画と、つながる最初の描画では false、その後は true を返す", async () => {
    const container = document.body.appendChild(document.createElement("div"));
    container.append(
      ...new DOMParser().parseFromString(renderToString(<Probe />), "text/html").body.childNodes,
    );
    onTestFinished(() => container.remove());

    expect(screen.getByRole("status")).toHaveTextContent("server");

    seen.length = 0;
    const root = await act(async () => hydrateRoot(container, <Probe />));
    onTestFinished(() => act(() => root.unmount()));

    expect(seen.at(0)).toBe(false);
    expect(screen.getByRole("status")).toHaveTextContent("ブラウザ");
  });

  it("ブラウザで初めて描くときは、最初から true を返す", () => {
    seen.length = 0;
    render(<Probe />);

    expect(seen.at(0)).toBe(true);
  });
});
