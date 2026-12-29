// @vitest-environment jsdom

import { act, render, renderHook, screen } from "@testing-library/react";
import { Activity } from "react";
import { describe, expect, it } from "vitest";

import { restartScreen, useScreenRestarts } from "./use-screen-restarts";

function Restarts() {
  return <output>{useScreenRestarts()}</output>;
}

describe("restartScreen", () => {
  it("数えている部品が無くても、何も起こさない", () => {
    expect(() => restartScreen()).not.toThrow();
  });
});

describe("useScreenRestarts", () => {
  it("求められるたびに 1 つ増える", () => {
    const { result } = renderHook(() => useScreenRestarts());
    expect(result.current).toBe(0);

    act(() => restartScreen());
    act(() => restartScreen());

    expect(result.current).toBe(2);
  });

  it("隠れている間に求められた分は、戻っても数えない", () => {
    const inMode = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Restarts />
      </Activity>
    );
    const { rerender } = render(inMode("visible"));
    act(() => restartScreen());

    rerender(inMode("hidden"));
    act(() => restartScreen());
    rerender(inMode("visible"));

    expect(screen.getByText("1")).toBeVisible();
  });
});
