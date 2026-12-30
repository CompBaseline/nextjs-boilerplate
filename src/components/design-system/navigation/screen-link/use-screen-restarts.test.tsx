// @vitest-environment jsdom

import { act, render, renderHook, screen } from "@testing-library/react";
import { Activity } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  ownKeysOf,
  restartOnNextRender,
  restartScreen,
  restartsOf,
  useScreenRestarts,
} from "./use-screen-restarts";

function Restarts({ path }: { path: string }) {
  return <output>{useScreenRestarts(path)}</output>;
}

describe("restartScreen", () => {
  it("数えている部品が無い間に求めた分も、後から描いた部品が数える", () => {
    restartScreen("/later");

    const { result } = renderHook(() => useScreenRestarts("/later"));

    expect(result.current).toBe(1);
  });
});

describe("restartOnNextRender", () => {
  it("いまの姿は変えず、次に描かれたときに数える", () => {
    const { rerender, result } = renderHook(() => useScreenRestarts("/waiting"));

    act(() => restartOnNextRender("/waiting"));
    expect(result.current).toBe(0);

    rerender();
    expect(result.current).toBe(1);
  });
});

describe("restartsOf", () => {
  it("求められた回数を、画面ごとに返す", () => {
    restartOnNextRender("/read");

    expect(restartsOf("/read")).toBe(1);
    expect(restartsOf("/never")).toBe(0);
  });
});

describe("ownKeysOf", () => {
  it("部品が伝えた条件の名前を、その画面のものとして返す", () => {
    const keys = ["count"];
    renderHook(() => useScreenRestarts("/owned", keys));

    expect(ownKeysOf("/owned")).toEqual(["count"]);
    expect(ownKeysOf("/other")).toEqual([]);
  });
});

describe("useScreenRestarts", () => {
  it("その画面に求められるたびに 1 つ増え、ほかの画面の分は数えない", () => {
    const { result } = renderHook(() => useScreenRestarts("/counted"));
    expect(result.current).toBe(0);

    act(() => restartScreen("/counted"));
    expect(result.current).toBe(1);

    act(() => restartScreen("/elsewhere"));
    expect(result.current).toBe(1);

    act(() => restartScreen("/counted"));
    expect(result.current).toBe(2);
  });

  it("隠れている間に求められた分は、見えたときに数え、その後も数え続ける", () => {
    const inMode = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Restarts path="/kept" />
      </Activity>
    );
    const { rerender } = render(inMode("visible"));
    rerender(inMode("hidden"));
    act(() => restartScreen("/kept"));

    rerender(inMode("visible"));
    expect(screen.getByText("1")).toBeVisible();

    act(() => restartScreen("/kept"));
    expect(screen.getByText("2")).toBeVisible();
  });

  it("求められていなければ、隠れてから戻っても増えない", () => {
    const inMode = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Restarts path="/untouched" />
      </Activity>
    );
    const { rerender } = render(inMode("visible"));

    rerender(inMode("hidden"));
    rerender(inMode("visible"));

    expect(screen.getByText("0")).toBeVisible();
  });

  it("サーバーで描くときは、求められた回数によらず 0 にする", () => {
    restartScreen("/server");

    expect(renderToString(<Restarts path="/server" />)).toBe("<output>0</output>");
  });
});
