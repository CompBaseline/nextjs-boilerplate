import { describe, expect, it } from "vitest";

import { approvalBarrier, imageChanges, pointerMovement } from "./comparison";

describe("pointerMovement", () => {
  it.each([
    { name: "分岐から動かしていない", base: "a", mergeBase: "a", head: "a" },
    { name: "取り込み先だけが動いた", base: "b", mergeBase: "a", head: "a" },
    { name: "取り込み先と同じ画像へ揃った", base: "b", mergeBase: "a", head: "b" },
    { name: "どこにも置き場が無い", base: null, mergeBase: null, head: null },
  ])("$name なら、動いていない", (pointers) => {
    expect(pointerMovement(pointers)).toBe("unmoved");
  });

  it.each([
    { name: "PR だけが動かした", base: "a", mergeBase: "a", head: "b" },
    { name: "PR が置き場を足した", base: null, mergeBase: null, head: "a" },
  ])("$name なら、動いた", (pointers) => {
    expect(pointerMovement(pointers)).toBe("moved");
  });

  it("PR と取り込み先が別々に動かしたら、分かれた", () => {
    expect(pointerMovement({ base: "b", mergeBase: "a", head: "c" })).toBe("diverged");
  });
});

describe("imageChanges", () => {
  it("足した画像、変えた画像、消した画像を、位置の順に並べる", () => {
    const before = new Map([
      ["story/changed.png", "1"],
      ["screen/removed.png", "2"],
    ]);
    const after = new Map([
      ["story/changed.png", "3"],
      ["story/added.png", "4"],
    ]);

    expect(imageChanges(before, after)).toEqual([
      { path: "screen/removed.png", kind: "removed", before: "2", after: null },
      { path: "story/added.png", kind: "added", before: null, after: "4" },
      { path: "story/changed.png", kind: "changed", before: "1", after: "3" },
    ]);
  });

  it("中身が同じ画像と、画像でないファイルは並べない", () => {
    const before = new Map([
      ["story/same.png", "1"],
      ["README.md", "2"],
    ]);
    const after = new Map([
      ["story/same.png", "1"],
      ["README.md", "3"],
    ]);

    expect(imageChanges(before, after)).toEqual([]);
  });
});

describe("approvalBarrier", () => {
  const approvable = { merged: false, open: true, movement: "moved" } as const;

  it("開いている PR が画像を動かしていれば、承認を妨げない", () => {
    expect(approvalBarrier(approvable)).toBeNull();
  });

  it.each([
    { change: { merged: true, open: false }, reason: "merge 済みの PR のため" },
    { change: { open: false }, reason: "閉じた PR のため" },
    { change: { movement: "diverged" }, reason: "取り込み先の基準画像も動いているため" },
    { change: { movement: "unmoved" }, reason: "基準画像が動いていないため" },
  ] as const)("$reason、承認を妨げる", ({ change, reason }) => {
    expect(approvalBarrier({ ...approvable, ...change })).toBe(reason);
  });
});
