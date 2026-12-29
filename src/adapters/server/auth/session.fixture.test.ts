import { describe, expect, it } from "vitest";

import { SCREEN_PERSON } from "@/model/viewer.fixture";

import { signedInAs } from "./session.fixture";

describe("signedInAs", () => {
  it("資格情報があれば、画面を開いた人としてログインしている", async () => {
    const session = signedInAs(async () => "access-token");
    const { reference } = SCREEN_PERSON;

    expect(await session.identifyPerson()).toEqual({ kind: "identified", reference });
    expect(await session.readRequester()).toEqual({
      kind: "identified",
      reference,
      accessToken: "access-token",
    });
  });

  it("資格情報が無ければ、ログインしていない", async () => {
    const session = signedInAs(async () => null);

    expect(await session.identifyPerson()).toEqual({ kind: "signed-out" });
    expect(await session.readRequester()).toEqual({ kind: "signed-out" });
  });
});
