import { describe, expect, it } from "vitest";

import { versionAt } from "./review-comment";

describe("versionAt", () => {
  it("ポインターと中身がそろっていれば、版にまとめる", () => {
    expect(versionAt("p", "s")).toEqual({ pointer: "p", sha: "s" });
  });

  it.each([
    { pointer: null, sha: "s" },
    { pointer: "p", sha: null },
  ])("片方が無い %o は、画像が無いとみなす", ({ pointer, sha }) => {
    expect(versionAt(pointer, sha)).toBeNull();
  });
});
