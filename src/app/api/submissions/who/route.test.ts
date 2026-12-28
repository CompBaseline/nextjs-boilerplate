import { describe, expect, it, vi } from "vitest";
import { SCREEN_VIEWER_HEADER } from "@/model/submission-record";

const identifyPerson = vi.hoisted(() => vi.fn());
vi.mock("@/adapters/server/auth/session", () => ({ identifyPerson }));

import { GET } from "./route";

const ask = (person?: string) =>
  GET(
    new Request("http://localhost/", {
      headers: person === undefined ? {} : { [SCREEN_VIEWER_HEADER]: person },
    }),
  );

describe("GET", () => {
  // ----- 正常系 -----
  it("画面を開いた人のままなら、本文を持たせずに 204 を返し、保存させない", async () => {
    identifyPerson.mockResolvedValue({ kind: "identified", reference: "person-1" });

    const response = await ask("person-1");

    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each(["person-2", undefined])("別の人なら 412 だけを返す: %s", async (person) => {
    identifyPerson.mockResolvedValue({ kind: "identified", reference: "person-1" });

    const response = await ask(person);

    expect(response.status).toBe(412);
    expect(await response.text()).toBe("");
  });

  it.each(["signed-out", "unidentified"])("%s なら 412 を返す", async (kind) => {
    identifyPerson.mockResolvedValue({ kind });

    expect((await ask("person-1")).status).toBe(412);
  });
});
