import { beforeEach, describe, expect, it, vi } from "vitest";

import type { issueMyInquiryStreamConnection as issueType } from "@/adapters/server/api/inquiries-stream";
import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

const { issueMyInquiryStreamConnection } = vi.hoisted(() => ({
  issueMyInquiryStreamConnection: vi.fn<typeof issueType>(),
}));

vi.mock("@/adapters/server/api/inquiries-stream", () => ({ issueMyInquiryStreamConnection }));

import { SCREEN_VIEWER_HEADER } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";
import { POST } from "./route";

const CONNECTION = {
  url: "https://api.example.test/v1/streams/s1?ticket=raw",
  expiresAt: new Date("2026-09-01T12:39:56.000Z"),
};

/** 画面を開いた人の値を添えた要求。 */
function request(
  headers: Record<string, string> = { [SCREEN_VIEWER_HEADER]: SCREEN_PERSON.reference },
) {
  return new Request("https://app.example.test/api/inquiries/stream-ticket", {
    method: "POST",
    headers,
  });
}

beforeEach(() => {
  issueMyInquiryStreamConnection.mockReset();
  issueMyInquiryStreamConnection.mockResolvedValue(CONNECTION);
});

describe("POST", () => {
  // ----- 正常系 -----
  it("繋ぎ先と期限を JSON で返す", async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      url: CONNECTION.url,
      expiresAt: CONNECTION.expiresAt.toISOString(),
    });
  });

  it("ヘッダーの値を、画面を開いた人として発券へ渡す", async () => {
    await POST(request());

    expect(issueMyInquiryStreamConnection).toHaveBeenCalledWith(SCREEN_PERSON);
  });

  // ----- 異常系 -----
  it("ヘッダーが無ければ、読めない人として発券へ渡す", async () => {
    await POST(request({}));

    expect(issueMyInquiryStreamConnection).toHaveBeenCalledWith({ kind: "unreadable" });
  });

  it("画面を開いた人が変わった発券を 412 で返す", async () => {
    issueMyInquiryStreamConnection.mockRejectedValue(createAppError(ErrorKind.VIEWER_CHANGED));

    expect((await POST(request())).status).toBe(412);
  });

  it("session が切れた発券を 401 で返す", async () => {
    issueMyInquiryStreamConnection.mockRejectedValue(createAppError(ErrorKind.UNAUTHENTICATED));

    expect((await POST(request())).status).toBe(401);
  });

  it("購読する対象が無い主体へ 404 を返す", async () => {
    issueMyInquiryStreamConnection.mockRejectedValue(createAppError(ErrorKind.NOT_FOUND));

    expect((await POST(request())).status).toBe(404);
  });

  it("分類の付いていない失敗を 500 へ矯正する", async () => {
    issueMyInquiryStreamConnection.mockRejectedValue(new Error("unexpected"));

    expect((await POST(request())).status).toBe(500);
  });
});
