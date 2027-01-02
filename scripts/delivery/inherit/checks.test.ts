import { describe, expect, it } from "vitest";

import { INHERITED, inheritedMark, outOfScopeMark } from "./checks";

describe("INHERITED", () => {
  it.each([
    {
      id: "app-build",
      steps: ["Verify that every check has a verdict", "Compared the bundle with the base build"],
    },
    { id: "test", steps: ["Run this machine's share of the suite"] },
    { id: "dast", steps: ["Run the DAST gate"] },
  ])("$id は、走ったことを決まった step で確かめる", ({ id, steps }) => {
    expect(INHERITED.find((check) => check.id === id)?.steps).toEqual(steps);
  });
});

describe("outOfScopeMark", () => {
  it("検査の id を名前に入れる", () => {
    expect(outOfScopeMark("test")).toBe("Leave out test");
  });
});

describe("inheritedMark", () => {
  it("検査の id を名前に入れる", () => {
    expect(inheritedMark("test")).toBe("Inherit test");
  });
});
