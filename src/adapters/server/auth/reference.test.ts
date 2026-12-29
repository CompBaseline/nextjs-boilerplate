import { beforeEach, describe, expect, it, vi } from "vitest";

const { getAuthConfig } = vi.hoisted(() => ({ getAuthConfig: vi.fn() }));

vi.mock("@/config/auth/auth.server", () => ({ getAuthConfig }));

import { parseViewer } from "@/model/viewer";

import { deriveReference } from "./reference";

beforeEach(() => {
  getAuthConfig.mockReturnValue({ sessionSecret: "secret" });
});

describe("deriveReference", () => {
  // ----- 正常系 -----
  it("同じ用途の同じ値からは、いつも同じ 22 文字を作る", async () => {
    const reference = await deriveReference("person", ["issuer", "user"]);

    expect(reference).toMatch(/^[\w-]{22}$/);
    expect(await deriveReference("person", ["issuer", "user"])).toBe(reference);
  });

  it("作った値は、画面を開いた人の値として読める", async () => {
    const reference = await deriveReference("person", ["issuer", "user"]);

    expect(parseViewer(reference)).toEqual({ kind: "person", reference });
  });

  it.each([
    { name: "用途", purpose: "guest", parts: ["issuer", "user"] },
    { name: "値", purpose: "person", parts: ["issuer", "other"] },
    { name: "値の区切り", purpose: "person", parts: ["issuerus", "er"] },
  ])("$nameが違えば、別の値を作る", async ({ purpose, parts }) => {
    expect(await deriveReference(purpose, parts)).not.toBe(
      await deriveReference("person", ["issuer", "user"]),
    );
  });

  it("秘密が違えば、別の値を作る", async () => {
    const before = await deriveReference("person", ["user"]);
    getAuthConfig.mockReturnValue({ sessionSecret: "another-secret" });

    expect(await deriveReference("person", ["user"])).not.toBe(before);
  });
});
