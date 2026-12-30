import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GTM_CONTAINER_ID", () => {
  // ----- 正常系 -----
  it("ブラウザへ渡された容器 ID をそのまま読む", async () => {
    vi.stubEnv("NEXT_PUBLIC_ANALYTICS_GTM_CONTAINER_ID", "GTM-ABC1234");

    const { GTM_CONTAINER_ID } = await import("./analytics.client");

    expect(GTM_CONTAINER_ID).toBe("GTM-ABC1234");
  });

  it("宣言が無ければ、読み込まない指定の空文字にする", async () => {
    vi.stubEnv("NEXT_PUBLIC_ANALYTICS_GTM_CONTAINER_ID", undefined);

    const { GTM_CONTAINER_ID } = await import("./analytics.client");

    expect(GTM_CONTAINER_ID).toBe("");
  });
});
