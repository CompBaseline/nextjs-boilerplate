// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";

import { idleActionState, succeededActionState } from "@/model/action-state";

const { getProductCategories, getProductStatuses } = vi.hoisted(() => ({
  getProductCategories: vi.fn(),
  getProductStatuses: vi.fn(),
}));

vi.mock("@/adapters/server/api/product-masters", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/server/api/product-masters")>()),
  getProductCategories,
  getProductStatuses,
}));

vi.mock("./view", () => ({ AdminProductCreateView: () => null }));

import { AdminProductCreatePageContent } from "./page-content";
import { AdminProductCreateView } from "./view";

beforeEach(() => {
  vi.clearAllMocks();
  getProductCategories.mockResolvedValue([{ id: "category-1", name: "電子機器", code: 1 }]);
  getProductStatuses.mockResolvedValue([{ id: "status-1", name: "在庫あり", code: 1 }]);
});

function renderContent() {
  return AdminProductCreatePageContent({
    createAction: () => Promise.resolve(idleActionState()),
    maxUploadBytes: 4 * 1024 * 1024,
    uploadAction: () => Promise.resolve(succeededActionState("products/a.png")),
  });
}

describe("AdminProductCreatePageContent", () => {
  it("分類と状態のマスタを、それぞれの選択肢として渡す", async () => {
    const element = await renderContent();

    expect(element.type).toBe(AdminProductCreateView);
    expect(element.props.categoryOptions).toEqual([{ value: "category-1", label: "電子機器" }]);
    expect(element.props.statusOptions).toEqual([{ value: "status-1", label: "在庫あり" }]);
  });

  it("分類と状態のマスタをそれぞれ 1 回取得する", async () => {
    await renderContent();

    expect(getProductCategories).toHaveBeenCalledTimes(1);
    expect(getProductStatuses).toHaveBeenCalledTimes(1);
  });

  it("取得の失敗は握り潰さず、境界へ渡す", async () => {
    getProductCategories.mockRejectedValue(new Error("取得に失敗しました"));

    await expect(renderContent()).rejects.toThrow("取得に失敗しました");
  });
});
