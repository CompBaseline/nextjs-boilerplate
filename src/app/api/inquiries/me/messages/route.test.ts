import { beforeEach, describe, expect, it, vi } from "vitest";

import type { getMyEarlierMessages as getType } from "@/adapters/server/api/inquiries";
import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { INQUIRY_AUTHOR_KIND } from "@/model/inquiry/inquiry";
import { SCREEN_VIEWER_HEADER, type ScreenViewer } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { assertViewer, getMyEarlierMessages } = vi.hoisted(() => ({
  assertViewer: vi.fn<(viewer: ScreenViewer) => Promise<void>>(),
  getMyEarlierMessages: vi.fn<typeof getType>(),
}));

vi.mock("@/adapters/server/api/inquiries", () => ({ getMyEarlierMessages }));
vi.mock("@/adapters/server/auth/viewer", () => ({ assertViewer }));

import { GET } from "./route";

const MESSAGES = [
  {
    id: "m1",
    authorKind: INQUIRY_AUTHOR_KIND.user,
    body: "本文",
    sequence: 1,
    createdAt: new Date("2026-09-01T00:00:00.000Z"),
  },
];

function request(query: string, headers?: Record<string, string>): Request {
  return new Request(`https://app.example.test/api/inquiries/me/messages${query}`, {
    headers: headers ?? { [SCREEN_VIEWER_HEADER]: SCREEN_PERSON.reference },
  });
}

beforeEach(() => {
  assertViewer.mockReset().mockResolvedValue();
  getMyEarlierMessages.mockReset().mockResolvedValue(MESSAGES);
});

describe("GET", () => {
  // ----- 正常系 -----
  it("位置より前の分を返す", async () => {
    const response = await GET(request("?before=51"));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      messages: [{ ...MESSAGES[0], createdAt: "2026-09-01T00:00:00.000Z" }],
    });
    expect(getMyEarlierMessages).toHaveBeenCalledExactlyOnceWith(51);
  });

  it("ヘッダーの値を、画面を開いた人としていまの人と比べる", async () => {
    await GET(request("?before=51"));

    expect(assertViewer).toHaveBeenCalledExactlyOnceWith(SCREEN_PERSON);
  });

  // ----- 異常系 -----
  it.each([
    "",
    "?before=",
    "?before=1",
    "?before=0",
    "?before=abc",
    "?before=1.5",
    "?before=51&before=101",
  ])("位置として使えない %j を 400 で断り、取得しない", async (query) => {
    expect((await GET(request(query))).status).toBe(400);
    expect(assertViewer).not.toHaveBeenCalled();
    expect(getMyEarlierMessages).not.toHaveBeenCalled();
  });

  it("ヘッダーが無ければ、読めない人として比べる", async () => {
    await GET(request("?before=51", {}));

    expect(assertViewer).toHaveBeenCalledExactlyOnceWith({ kind: "unreadable" });
  });

  it("画面を開いた人が替わっていたら 412 で断り、取得しない", async () => {
    assertViewer.mockRejectedValue(createAppError(ErrorKind.VIEWER_CHANGED));

    expect((await GET(request("?before=51"))).status).toBe(412);
    expect(getMyEarlierMessages).not.toHaveBeenCalled();
  });

  it("session が切れた取得を 401 で返す", async () => {
    getMyEarlierMessages.mockRejectedValue(createAppError(ErrorKind.UNAUTHENTICATED));

    expect((await GET(request("?before=51"))).status).toBe(401);
  });
});
