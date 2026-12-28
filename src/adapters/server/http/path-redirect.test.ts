import { describe, expect, it } from "vitest";

import { redirectToPath } from "./path-redirect";

describe("redirectToPath", () => {
  // ----- 正常系 -----
  it.each([
    { path: "/", status: 302 },
    { path: "/login?returnUrl=%2Faccount#top", status: 303 },
  ] as const)("$path へ、host を足さずに $status で送る", async ({ path, status }) => {
    const response = redirectToPath(path, status);

    expect(response.status).toBe(status);
    expect(response.headers.get("location")).toBe(path);
    expect(await response.text()).toBe("");
  });

  // ----- 異常系 -----
  it.each([
    "",
    "login",
    "https://evil.example.test/",
    "//evil.example.test",
    "/\\evil.example.test",
    "/\t/evil.example.test",
    "/login\n",
    "/login\u007F",
    "/login\u0085",
  ])("アプリの中のパスでない「%s」では、応答を作らず失敗する", (path) => {
    expect(() => redirectToPath(path, 302)).toThrow("行き先が、アプリの中のパスではありません");
  });
});
