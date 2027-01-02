// @vitest-environment jsdom

import { render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { usePersonalFocus } from "./personal-layer";
import { hideableArea } from "./personal-layer.fixture";

/** 欄を 2 つ置き、区画の代わりの中で、フォーカスの口を読む。 */
function openArea() {
  const area = hideableArea();
  render(
    <>
      <input aria-label="本文" />
      <input aria-label="外の欄" />
    </>,
  );
  const { runWhenShown, readFocused } = renderHook(usePersonalFocus, {
    wrapper: area.wrapper,
  }).result.current;

  return {
    ...area,
    readFocused,
    runWhenShown,
    field: screen.getByLabelText("本文"),
    outside: screen.getByLabelText("外の欄"),
  };
}

describe("hideableArea", () => {
  it("見えている間は、渡された処理をその場で行い、フォーカスのある要素をそのまま答える", () => {
    const { field, readFocused, runWhenShown } = openArea();
    const move = vi.fn();
    field.focus();
    runWhenShown(move);

    expect(move.mock.calls).toEqual([[false]]);
    expect(readFocused()).toBe(field);
  });

  it("隠すとフォーカスを外し、見せ直すとフォーカスを戻してから、預かった処理を行う", () => {
    const { field, hide, readFocused, runWhenShown, show } = openArea();
    const move = vi.fn((_isDelayed: boolean) => document.activeElement);
    field.focus();
    hide();
    runWhenShown(move);
    expect(document.body).toHaveFocus();
    expect(readFocused()).toBe(field);
    expect(move).not.toHaveBeenCalled();

    show();

    expect(move.mock.calls).toEqual([[true]]);
    expect(move).toHaveReturnedWith(field);
  });

  it("隠れている間に外の欄へ移っていれば、その欄を答え、見せ直しても動かさない", () => {
    const { field, hide, outside, readFocused, show } = openArea();
    field.focus();
    hide();
    outside.focus();
    expect(readFocused()).toBe(outside);

    show();

    expect(outside).toHaveFocus();
  });
});
