import { beforeEach, describe, expect, it, vi } from "vitest";

import type { getEarlierMessages as getType } from "@/adapters/server/api/inquiries";
import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { INQUIRY_AUTHOR_KIND } from "@/model/inquiry/inquiry";
import { SESSION_ROLE, type Session, type SessionRole } from "@/model/session";
import { SCREEN_VIEWER_HEADER, type ScreenViewer } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { assertViewer, getEarlierMessages, verifySession } = vi.hoisted(() => ({
  assertViewer: vi.fn<(viewer: ScreenViewer) => Promise<void>>(),
  getEarlierMessages: vi.fn<typeof getType>(),
  verifySession: vi.fn<() => Promise<Session | null>>(),
}));

vi.mock("@/adapters/server/api/inquiries", () => ({ getEarlierMessages }));
vi.mock("@/adapters/server/auth/session", () => ({ verifySession }));
vi.mock("@/adapters/server/auth/viewer", () => ({ assertViewer }));

import { GET } from "./route";

const INQUIRY_ID = "0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a60";

const MESSAGES = [
  {
    id: "m1",
    authorKind: INQUIRY_AUTHOR_KIND.user,
    body: "本文",
    sequence: 1,
    createdAt: new Date("2026-09-01T00:00:00.000Z"),
  },
];

function session(role: SessionRole): Session {
  return {
    userId: "0195f0c2-0000-7000-9000-0000000000a1",
    role,
    expiresAt: new Date("2099-01-01T00:00:00.000Z"),
  };
}

function get(query = "?before=51", inquiryId = INQUIRY_ID): Promise<Response> {
  return GET(
    new Request(`https://app.example.test/api/inquiries/${inquiryId}/messages${query}`, {
      headers: { [SCREEN_VIEWER_HEADER]: SCREEN_PERSON.reference },
    }),
    { params: Promise.resolve({ inquiryId }) },
  );
}

beforeEach(() => {
  assertViewer.mockReset().mockResolvedValue();
  verifySession.mockReset().mockResolvedValue(session(SESSION_ROLE.admin));
  getEarlierMessages.mockReset().mockResolvedValue(MESSAGES);
});

describe("GET", () => {
  // ----- 正常系 -----
  it("管理者に、指した問い合わせの、位置より前の分を返す", async () => {
    const response = await get();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      messages: [{ ...MESSAGES[0], createdAt: "2026-09-01T00:00:00.000Z" }],
    });
    expect(getEarlierMessages).toHaveBeenCalledExactlyOnceWith(INQUIRY_ID, 51);
  });

  it("ヘッダーの値を、画面を開いた人としていまの人と比べる", async () => {
    await get();

    expect(assertViewer).toHaveBeenCalledExactlyOnceWith(SCREEN_PERSON);
  });

  // ----- 異常系 -----
  it.each(["", "?before=1", "?before=abc", "?before=51&before=101"])(
    "位置として使えない %j を 400 で断り、取得しない",
    async (query) => {
      expect((await get(query)).status).toBe(400);
      expect(assertViewer).not.toHaveBeenCalled();
      expect(getEarlierMessages).not.toHaveBeenCalled();
    },
  );

  it("識別子の形をしていない問い合わせを 400 で断り、取得しない", async () => {
    expect((await get("?before=51", "me")).status).toBe(400);
    expect(getEarlierMessages).not.toHaveBeenCalled();
  });

  it("管理の役割を持たない人を 403 で断り、取得しない", async () => {
    verifySession.mockResolvedValue(session(SESSION_ROLE.user));

    expect((await get()).status).toBe(403);
    expect(getEarlierMessages).not.toHaveBeenCalled();
  });

  it("session が無ければ 401 で断り、取得しない", async () => {
    verifySession.mockResolvedValue(null);

    expect((await get()).status).toBe(401);
    expect(getEarlierMessages).not.toHaveBeenCalled();
  });

  it("画面を開いた人が替わっていたら、役割を持たない人にも 412 で断る", async () => {
    assertViewer.mockRejectedValue(createAppError(ErrorKind.VIEWER_CHANGED));
    verifySession.mockResolvedValue(session(SESSION_ROLE.user));

    expect((await get()).status).toBe(412);
    expect(verifySession).not.toHaveBeenCalled();
    expect(getEarlierMessages).not.toHaveBeenCalled();
  });

  it("存在しない問い合わせを 404 で返す", async () => {
    getEarlierMessages.mockRejectedValue(createAppError(ErrorKind.NOT_FOUND));

    expect((await get()).status).toBe(404);
  });
});
