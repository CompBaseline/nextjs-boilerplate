// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import type { ImagePair } from "../use-image-pair/use-image-pair";
import { ImageStage } from "./image-stage";

const original = HTMLCanvasElement.prototype.getContext;
const getContext = vi.fn();

beforeEach(() => {
  getContext.mockReset().mockReturnValue(null);
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: getContext,
  });
});

afterEach(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: original,
  });
});

const pair: ImagePair = {
  before: { url: "blob:before", width: 100, height: 40 },
  after: { url: "blob:after", width: 200, height: 40 },
  diff: { width: 1, height: 1, data: new Uint8ClampedArray([1, 2, 3, 4]), count: 1 },
};

const BEFORE = "変更前: a";
const AFTER = "変更後: a";
const DIFF = "違う所: a";

function pictureNamed(name: string) {
  return screen.getByRole(name === DIFF ? "figure" : "img", { name });
}

describe("ImageStage", () => {
  it.each([
    { view: "before", shown: BEFORE },
    { view: "after", shown: AFTER },
    { view: "diff", shown: DIFF },
  ] as const)("$view では、3 枚を重ねたまま「$shown」だけを見せる", ({ view, shown }) => {
    render(<ImageStage fit name="a" pair={pair} view={view} />);
    expect(pictureNamed(shown).parentElement).toHaveClass("grid");

    for (const name of [BEFORE, AFTER, DIFF]) {
      const picture = pictureNamed(name);
      expect(picture).toHaveClass("col-start-1", "row-start-1");
      if (name === shown) expect(picture).not.toHaveClass("invisible");
      else expect(picture).toHaveClass("invisible");
    }
  });

  it("違う所を見せるときは、塗る先を隠さない", () => {
    render(<ImageStage fit name="a" pair={pair} view="diff" />);

    expect(pictureNamed(DIFF).querySelector("canvas")).toBeVisible();
  });

  it("幅の違う 2 枚を、広いほうを基準に同じ縮尺で重ねる", () => {
    render(<ImageStage fit name="a" pair={pair} view="after" />);

    expect(screen.getByRole("img", { name: BEFORE })).toHaveStyle({ width: "50%" });
    expect(screen.getByRole("img", { name: AFTER })).toHaveStyle({ width: "100%" });
  });

  it("幅に合わせるときだけ、枠を面の幅に収める", () => {
    const { rerender } = render(<ImageStage fit name="a" pair={pair} view="after" />);
    const frame = screen.getByRole("img", { name: AFTER }).parentElement;

    expect(frame).toHaveStyle({ width: "204px", maxWidth: "100%" });
    rerender(<ImageStage fit={false} name="a" pair={pair} view="after" />);
    expect(frame?.style.maxWidth).toBe("");
  });

  it("画像の面は、縦にも横にも送れる", () => {
    render(<ImageStage fit={false} name="a" pair={pair} view="after" />);

    expect(screen.getByRole("region", { name: "画像" })).toHaveClass("overflow-auto");
  });

  it("片方しか無い画像では、ある 1 枚だけを置く", () => {
    render(<ImageStage fit name="a" pair={{ ...pair, before: null, diff: null }} view="after" />);

    expect(screen.getAllByRole("img").map((picture) => picture.getAttribute("alt"))).toEqual([
      AFTER,
    ]);
  });

  it("アクセシビリティの違反が無い", async () => {
    const { container } = render(<ImageStage fit name="a" pair={pair} view="diff" />);

    expect((await axe(container)).violations).toEqual([]);
  });

  it("違う所の画素を描く", () => {
    const pixels = { data: new Uint8ClampedArray(4) };
    const context = { createImageData: vi.fn(() => pixels), putImageData: vi.fn() };
    getContext.mockReturnValue(context);

    render(<ImageStage fit name="a" pair={pair} view="diff" />);

    expect(context.createImageData).toHaveBeenCalledWith(1, 1);
    expect(context.putImageData).toHaveBeenCalledWith(pixels, 0, 0);
    expect([...pixels.data]).toEqual([1, 2, 3, 4]);
  });
});
