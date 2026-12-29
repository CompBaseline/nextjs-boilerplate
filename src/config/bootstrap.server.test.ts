import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { stubValidEnvironment } from "./environment.fixture";

beforeEach(() => {
  vi.resetAllMocks();
  vi.resetModules();
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllEnvs();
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

  it("有効な環境変数なら起動できる", async () => {
    stubValidEnvironment();
    vi.stubEnv("APP_ENV", "local");
    const { bootstrapConfig } = await import("./bootstrap.server");

    await expect(bootstrapConfig()).resolves.toBeUndefined();
  });

  it("不正な環境変数があれば、変数名を示して失敗する", async () => {
    stubValidEnvironment();
    vi.stubEnv("APP_ENV", "local");
    vi.stubEnv("MEDIA_ORIGIN", "ftp://media.example.test");
    const { bootstrapConfig } = await import("./bootstrap.server");

    await expect(bootstrapConfig()).rejects.toThrow(
      new Error("環境変数が不足しているか不正です: MEDIA_ORIGIN"),
    );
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
