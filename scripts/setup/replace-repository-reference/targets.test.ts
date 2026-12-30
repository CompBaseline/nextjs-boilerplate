import { describe, expect, it } from "vitest";

import { isTargetFile } from "./targets";

describe("isTargetFile", () => {
  // ----- 正常系 -----
  it.each([
    "package.json",
    "Makefile",
    "src/config/site.ts",
    ".github/workflows/ci.yaml",
    "sonar-project.properties",
    ".github/release-next/notes.md",
    "examples/.github/release/notes.md",
    "examples/scripts/setup/index.ts",
  ])("%s を対象にする", (file) => {
    expect(isTargetFile(file)).toBe(true);
  });

  it.each([
    "public/logo.svg",
    "pnpm-lock.yaml",
    "scripts/setup/lib/runtime.ts",
    ".github/release/v0.8.0.md",
    "examples/sonar-project.properties",
  ])("%s を対象にしない", (file) => {
    expect(isTargetFile(file)).toBe(false);
  });
});
