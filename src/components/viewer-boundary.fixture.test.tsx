// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SCREEN_PERSON } from "@/model/viewer.fixture";

import { ViewerField } from "./viewer-boundary";
import { ScreenPersonBoundary, viewersToSend } from "./viewer-boundary.fixture";

describe("ScreenPersonBoundary", () => {
  it("中身のフォームに、画面を開いた人の値を配る", () => {
    render(
      <form>
        <ViewerField />
      </form>,
      { wrapper: ScreenPersonBoundary },
    );

    expect(viewersToSend()).toEqual([SCREEN_PERSON.reference]);
  });
});

describe("viewersToSend", () => {
  it("値を載せないフォームは null にする", () => {
    render(
      <>
        <form />
        <form>
          <ViewerField />
        </form>
      </>,
    );

    expect(viewersToSend()).toEqual([null, ""]);
  });
});
