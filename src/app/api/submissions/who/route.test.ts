import { describe, expect, it, vi } from "vitest";

const identifyPerson = vi.hoisted(() => vi.fn());
vi.mock("@/adapters/server/auth/session", () => ({ identifyPerson }));

import { GET } from "./route";

describe("GET", () => {
  // ----- 正常系 -----
  it("ログイン中の人の照合値だけを、保存させずに返す", async () => {
    identifyPerson.mockResolvedValue({ kind: "identified", reference: "person-1" });

    const response = await GET();

    expect(await response.json()).toEqual({ person: "person-1" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each(["signed-out", "unidentified"])("%s なら、誰でもないと返す", async (kind) => {
    identifyPerson.mockResolvedValue({ kind });

    expect(await (await GET()).json()).toEqual({ person: null });
  });
});
