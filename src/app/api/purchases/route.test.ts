import { beforeEach, describe, expect, it, vi } from "vitest";

import type { getMyPurchases as getMyPurchasesType } from "@/adapters/server/api/purchases";
import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { SCREEN_VIEWER_HEADER, type ScreenViewer } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { assertViewer, getMyPurchases } = vi.hoisted(() => ({
  assertViewer: vi.fn<(viewer: ScreenViewer) => Promise<void>>(),
  getMyPurchases: vi.fn<typeof getMyPurchasesType>(),
}));

vi.mock("@/adapters/server/api/purchases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/server/api/purchases")>()),
  getMyPurchases,
}));

vi.mock("@/adapters/server/auth/viewer", () => ({ assertViewer }));

import { PURCHASE_STATUS } from "@/model/purchase/purchase-status";

import { GET } from "./route";

const page = {
  items: [
    {
      code: "0195f0c2-0000-7000-9000-000000000001",
      totalAmount: 21_287,
      statusCode: PURCHASE_STATUS.UNPROCESSED,
      statusName: "未処理",
      orderedAt: new Date("2026-08-17T10:30:00+09:00"),
    },
  ],
  nextCursor: "next",
};

function request(query: string): Request {
  return new Request(`https://app.example.test/api/purchases?${query}`, {
    headers: { [SCREEN_VIEWER_HEADER]: SCREEN_PERSON.reference },
  });
}

beforeEach(() => {
  assertViewer.mockReset().mockResolvedValue();
  getMyPurchases.mockReset().mockResolvedValue(page);
});

describe("GET", () => {
  // ----- 正常系 -----
  it("取得した次ページのカーソルを返す", async () => {
    const response = await GET(request("first=20"));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ nextCursor: "next" });
  });

  it("読み取った条件を取得口へ渡す", async () => {
    await GET(
      request(
        `first=20&orderedAfter=${encodeURIComponent("2026-07-01T00:00:00+09:00")}&after=cursor`,
      ),
    );

    expect(getMyPurchases).toHaveBeenCalledWith(
      expect.objectContaining({
        first: 20,
        orderedAfter: "2026-07-01T00:00:00+09:00",
        after: "cursor",
      }),
    );
  });

  it("ヘッダーの値を、画面を開いた人として確かめる", async () => {
    await GET(request("first=20"));

    expect(assertViewer).toHaveBeenCalledWith(SCREEN_PERSON);
  });

  // ----- 異常系 -----
  it.each(["first=20", "first=20&after=cursor"])(
    "画面を開いた人が変わっていたら、%s の取得を始めずに 412 で返す",
    async (query) => {
      assertViewer.mockRejectedValue(createAppError(ErrorKind.VIEWER_CHANGED));

      const response = await GET(request(query));

      expect(response.status).toBe(412);
      expect(getMyPurchases).not.toHaveBeenCalled();
    },
  );

  it("画面を開いた人の値が無ければ、読めない値として確かめる", async () => {
    await GET(new Request("https://app.example.test/api/purchases?first=20&after=cursor"));

    expect(assertViewer).toHaveBeenCalledExactlyOnceWith({ kind: "unreadable" });
  });

  it("契約の範囲を外れた条件は取得を始めずに拒む", async () => {
    const response = await GET(request("first=0"));

    expect(response.status).toBe(400);
    expect(getMyPurchases).not.toHaveBeenCalled();
  });

  it("オフセットの無い時刻も取得を始めずに拒む", async () => {
    const response = await GET(request("orderedAfter=2026-07-01T00:00:00"));

    expect(response.status).toBe(400);
    expect(getMyPurchases).not.toHaveBeenCalled();
  });

  it("資格情報が無い取得は、そのまま認証の必要として返す", async () => {
    getMyPurchases.mockRejectedValue(createAppError(ErrorKind.UNAUTHENTICATED));

    expect((await GET(request("first=20"))).status).toBe(401);
  });

  it("分類の付いていない失敗は internal へ矯正する", async () => {
    getMyPurchases.mockRejectedValue(new Error("想定外"));

    expect((await GET(request("first=20"))).status).toBe(500);
  });

  it("内側の事情を応答の本文へ出さない", async () => {
    getMyPurchases.mockRejectedValue(new Error("接続文字列が不正です"));

    await expect((await GET(request("first=20"))).json()).resolves.not.toMatchObject({
      message: expect.stringContaining("接続文字列"),
    });
  });
});
