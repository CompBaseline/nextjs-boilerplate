import { describe, expect, it } from "vitest";

import { diffPixels, type Pixels } from "./pixel-diff";

const WHITE = [255, 255, 255, 255] as const;
const BLACK = [0, 0, 0, 255] as const;
const CHANGED = [230, 0, 90, 255];

function pixels(width: number, ...colors: readonly (readonly number[])[]): Pixels {
  return { width, height: colors.length / width, data: new Uint8ClampedArray(colors.flat()) };
}

function colorAt({ width, data }: Pixels, x: number, y: number): number[] {
  const at = (y * width + x) * 4;

  return [...data.slice(at, at + 4)];
}

describe("diffPixels", () => {
  it("違う画素だけを塗って数え、同じ画素は明るさを残して薄くする", () => {
    const diff = diffPixels(pixels(3, WHITE, BLACK, WHITE), pixels(3, WHITE, BLACK, BLACK));

    expect(diff.count).toBe(1);
    expect([0, 1, 2].map((x) => colorAt(diff, x, 0))).toEqual([
      [251, 251, 251, 255],
      [200, 200, 200, 255],
      CHANGED,
    ]);
  });

  it.each([0, 1, 2, 3])("%i 番目の成分だけが 1 違っても見つける", (channel) => {
    const color = WHITE.map((value, index) => (index === channel ? value - 1 : value));

    expect(diffPixels(pixels(1, WHITE), pixels(1, color)).count).toBe(1);
  });

  it("大きさが違えば、広いほうに合わせ、片方にしか無い所だけを違う画素に数える", () => {
    const diff = diffPixels(pixels(2, WHITE, WHITE), pixels(1, WHITE, WHITE));

    expect(diff).toMatchObject({ width: 2, height: 2, count: 2 });
    expect(colorAt(diff, 0, 0)).toEqual([251, 251, 251, 255]);
    expect(colorAt(diff, 1, 0)).toEqual(CHANGED);
    expect(colorAt(diff, 0, 1)).toEqual(CHANGED);
    expect(colorAt(diff, 1, 1)).toEqual([251, 251, 251, 255]);
  });
});
