// @vitest-environment jsdom

import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useScreenRecheck, useViewerRecheck } from "./personal-content";
import { createRefusalRegion } from "./personal-content.fixture";

describe("createRefusalRegion", () => {
  it("区画の中から断られたと伝えるたびに数える", () => {
    const { countRefusals, wrapper } = createRefusalRegion();
    const { result } = renderHook(useViewerRecheck, { wrapper });
    expect(countRefusals()).toBe(0);

    result.current();
    expect(countRefusals()).toBe(1);

    result.current();
    expect(countRefusals()).toBe(2);
  });

  it("区画の無い画面では、画面から伝えた分だけを数える", () => {
    const { countRefusals, screen } = createRefusalRegion();
    const inRegion = renderHook(useViewerRecheck, { wrapper: screen });
    const onScreen = renderHook(useScreenRecheck, { wrapper: screen });

    inRegion.result.current();
    expect(countRefusals()).toBe(0);

    onScreen.result.current();
    expect(countRefusals()).toBe(1);
  });

  it("作るたびに、別に数える", () => {
    const first = createRefusalRegion();
    const second = createRefusalRegion();
    renderHook(useViewerRecheck, { wrapper: first.wrapper }).result.current();

    expect(first.countRefusals()).toBe(1);
    expect(second.countRefusals()).toBe(0);
  });
});
