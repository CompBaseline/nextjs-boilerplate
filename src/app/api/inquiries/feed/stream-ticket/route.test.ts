import { beforeEach, describe, expect, it, vi } from "vitest";

import type { issueInquiryFeedStreamConnection as issueType } from "@/adapters/server/api/inquiries-stream";
import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

const { issueInquiryFeedStreamConnection } = vi.hoisted(() => ({
  issueInquiryFeedStreamConnection: vi.fn<typeof issueType>(),
}));

vi.mock("@/adapters/server/api/inquiries-stream", () => ({ issueInquiryFeedStreamConnection }));

import { SCREEN_VIEWER_HEADER } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";
import { POST } from "./route";

const CONNECTION = {
  url: "https://api.example.test/v1/streams/inquiry-feed?ticket=raw",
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
  issueInquiryFeedStreamConnection.mockReset();
  issueInquiryFeedStreamConnection.mockResolvedValue(CONNECTION);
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

    expect(issueInquiryFeedStreamConnection).toHaveBeenCalledWith(SCREEN_PERSON);
  });

  // ----- 異常系 -----
  it("ヘッダーが無ければ、読めない人として発券へ渡す", async () => {
    await POST(request({}));

    expect(issueInquiryFeedStreamConnection).toHaveBeenCalledWith({ kind: "unreadable" });
  });

  it("画面を開いた人が変わった発券を 412 で返す", async () => {
    issueInquiryFeedStreamConnection.mockRejectedValue(createAppError(ErrorKind.VIEWER_CHANGED));

    expect((await POST(request())).status).toBe(412);
  });

  it("役割が足りない発券を 403 で返す", async () => {
    issueInquiryFeedStreamConnection.mockRejectedValue(createAppError(ErrorKind.PERMISSION_DENIED));

    expect((await POST(request())).status).toBe(403);
  });

  it("session が切れた発券を 401 で返す", async () => {
    issueInquiryFeedStreamConnection.mockRejectedValue(createAppError(ErrorKind.UNAUTHENTICATED));

    expect((await POST(request())).status).toBe(401);
  });

  it("分類の付いていない失敗を 500 へ矯正する", async () => {
    issueInquiryFeedStreamConnection.mockRejectedValue(new Error("unexpected"));

    expect((await POST(request())).status).toBe(500);
  });
});
