import { describe, expect, it } from "vitest";

import { toRoutePattern } from "./route-pattern";

describe("toRoutePattern", () => {
  // ----- 正常系 -----
  it("動的セグメントを持たないパスをそのまま返す", () => {
    expect(toRoutePattern("/docs", {})).toBe("/docs");
  });

  it("動的セグメントの値を名前へ戻す", () => {
    expect(toRoutePattern("/docs/42", { id: "42" })).toBe("/docs/[id]");
  });

  it("動的セグメントが複数あるとき、すべて名前へ戻す", () => {
    expect(toRoutePattern("/teams/7/docs/42", { teamId: "7", id: "42" })).toBe(
      "/teams/[teamId]/docs/[id]",
    );
  });

  it("catch-all の値をまとめて 1 つの名前へ戻す", () => {
    expect(
      toRoutePattern("/docs/guides/install/body", { slug: ["guides", "install", "body"] }),
    ).toBe("/docs/[...slug]");
  });

  it("符号化されたパスでも名前へ戻す", () => {
    expect(toRoutePattern("/docs/%E8%A8%98%E4%BA%8B", { id: "記事" })).toBe("/docs/[id]");
  });

  it("catch-all のセグメントが符号化されていても名前へ戻す", () => {
    expect(toRoutePattern("/docs/%E8%A8%AD%E8%A8%88/adr", { slug: ["設計", "adr"] })).toBe(
      "/docs/[...slug]",
    );
  });

  it("末尾のセグメントが続くパスでも、値の位置だけを名前へ戻す", () => {
    expect(toRoutePattern("/docs/42/edit", { id: "42" })).toBe("/docs/[id]/edit");
  });

  it.each([
    ["/purchases/p", { code: "p" }, "/purchases/[code]"],
    ["/admin/users/ad", { id: "ad" }, "/admin/users/[id]"],
    ["/shops/12/items/1", { itemId: "1", shopId: "12" }, "/shops/[shopId]/items/[itemId]"],
  ])(
    "値がほかのセグメントの先頭と重なる %s でも、値のセグメントだけを戻す",
    (path, params, route) => {
      expect(toRoutePattern(path, params)).toBe(route);
    },
  );

  it("値が手前の固定のセグメントと同じでも、後ろの値を名前へ戻す", () => {
    expect(toRoutePattern("/products/products", { id: "products" })).toBe("/products/[id]");
  });

  it("同じ値の動的セグメントが並ぶとき、params の順に名前を当てる", () => {
    expect(toRoutePattern("/teams/7/docs/7", { teamId: "7", id: "7" })).toBe(
      "/teams/[teamId]/docs/[id]",
    );
  });

  it("catch-all の値は、並びのすべてが揃う位置だけを名前へ戻す", () => {
    expect(toRoutePattern("/docs/guides/docs/guides", { slug: ["docs", "guides"] })).toBe(
      "/docs/guides/[...slug]",
    );
    expect(toRoutePattern("/docs/foo/bar/foo", { slug: ["foo", "bar", "foo"] })).toBe(
      "/docs/[...slug]",
    );
  });

  it("値の無いセグメントを名前へ戻さない", () => {
    expect(toRoutePattern("/docs", { id: undefined })).toBe("/docs");
  });

  it("空の値を名前へ戻さない", () => {
    expect(toRoutePattern("/docs", { id: "" })).toBe("/docs");
    expect(toRoutePattern("/docs", { slug: [] })).toBe("/docs");
  });

  // ----- 異常系 -----
  it("パスに現れない値では何も置き換えない", () => {
    expect(toRoutePattern("/docs/42", { id: "99" })).toBe("/docs/42");
  });

  it("上限を超えたパスを切り詰める", () => {
    const pathname = `/${"a".repeat(300)}`;

    expect(toRoutePattern(pathname, {})).toHaveLength(200);
  });
});
