import { describe, expect, it } from "vitest";

import { EARPHONE_LINE, ORDERABLE_CART } from "./checkout.fixture";
import { linesDigestOf } from "./lines-digest";

const LINES = ORDERABLE_CART.lines;

describe("linesDigestOf", () => {
  // ----- 正常系 -----
  it("明細の並び順が違っても、同じ値にする", async () => {
    const digest = await linesDigestOf(LINES);

    expect(LINES.length).toBeGreaterThan(1);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await linesDigestOf(LINES.toReversed())).toBe(digest);
  });

  it.each([
    ["数量", { quantity: EARPHONE_LINE.quantity + 1 }],
    ["単価", { unitPrice: "0.01" }],
  ])("%sが違えば、別の値にする", async (_, change) => {
    expect(await linesDigestOf([{ ...EARPHONE_LINE, ...change }])).not.toBe(
      await linesDigestOf([EARPHONE_LINE]),
    );
  });

  it("明細が減れば、別の値にする", async () => {
    expect(await linesDigestOf(LINES.slice(1))).not.toBe(await linesDigestOf(LINES));
  });
});
