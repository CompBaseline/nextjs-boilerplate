import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAppError } from "@/errors/app-error";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";

const { getLogger, warn } = vi.hoisted(() => ({ getLogger: vi.fn(), warn: vi.fn() }));

vi.mock("@/logging/logging.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/logging/logging.server")>()),
  getLogger,
}));

import { reportUnsentFailure, unsentFailureState } from "./unsent-failure";

beforeEach(() => {
  vi.clearAllMocks();
  getLogger.mockReturnValue({ warn });
});

describe("unsentFailureState", () => {
  // ----- 正常系 -----
  it("分類の文言を載せ、分類は載せずに、原因を記録に残す", () => {
    const cause = new TypeError("接続できません");

    expect(
      unsentFailureState("item.create", createAppError(ErrorKind.UNAVAILABLE, { cause })),
    ).toEqual({
      status: "error",
      formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
      fieldErrors: undefined,
      kind: undefined,
    });
    expect(warn).toHaveBeenCalledExactlyOnceWith("送信の前に失敗しました", {
      operation: "item.create",
      cause: "TypeError: 接続できません",
    });
  });

  it("ログインの理由で断られていれば、分類は載せずに、その印だけを残す", () => {
    expect(
      unsentFailureState("item.create", createAppError(ErrorKind.VIEWER_CHANGED)),
    ).toMatchObject({ kind: undefined, viewerRefused: true });
  });

  // ----- 異常系 -----
  it("分類の無いエラーは、そのエラーを原因として記録する", () => {
    expect(unsentFailureState("item.create", new Error("想定外"))).toMatchObject({
      formError: getDefaultErrorMeta(ErrorKind.INTERNAL).message,
      kind: undefined,
    });
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      operation: "item.create",
      cause: "Error: 想定外",
    });
  });

  it("記録に失敗しても、結果を返す", () => {
    getLogger.mockImplementationOnce(() => {
      throw new Error("logger がありません");
    });

    expect(unsentFailureState("item.create", new Error("想定外"))).toMatchObject({
      status: "error",
    });
  });
});

describe("reportUnsentFailure", () => {
  it("操作の名前と、エラーが持つ原因を記録に残す", () => {
    const cause = new TypeError("接続できません");

    reportUnsentFailure("item.create", createAppError(ErrorKind.UNAVAILABLE, { cause }));

    expect(warn).toHaveBeenCalledExactlyOnceWith("送信の前に失敗しました", {
      operation: "item.create",
      cause: "TypeError: 接続できません",
    });
  });
});
