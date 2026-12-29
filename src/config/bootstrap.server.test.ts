import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.doUnmock("./load-environment");
  vi.doUnmock("./validate-environment.server");
});

describe("bootstrapConfig", () => {
  it("ENV を読み込んでから全 server Config の検証 module を評価する", async () => {
    const steps: string[] = [];
    vi.doMock("./load-environment", () => ({ loadEnvironment: () => steps.push("読み込み") }));
    vi.doMock("./validate-environment.server", () => {
      steps.push("検証");
      return {};
    });

    const { bootstrapConfig } = await import("./bootstrap.server");

    await expect(bootstrapConfig()).resolves.toBeUndefined();
    expect(steps).toEqual(["読み込み", "検証"]);
  });

  it("ENV 読み込みの失敗をそのまま返す", async () => {
    const error = new Error("invalid environment");
    vi.doMock("./load-environment", () => ({
      loadEnvironment: vi.fn(() => {
        throw error;
      }),
    }));

    const { bootstrapConfig } = await import("./bootstrap.server");

    await expect(bootstrapConfig()).rejects.toBe(error);
  });
});
