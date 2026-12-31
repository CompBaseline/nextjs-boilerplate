import { describe, expect, it } from "vitest";

import { SCREEN_PERSON } from "@/model/viewer.fixture";

import { failedAddition } from "./add-to-cart.fixture";

const SENT_BY = {
  viewer: SCREEN_PERSON.reference,
  viewedAs: "person",
  attempt: null,
  pair: "x",
  renderId: "render-1",
  startsHidden: false,
};

describe("failedAddition", () => {
  it("断られた理由と、操作した人の既定の値を返す", () => {
    expect(failedAddition("理由")).toEqual({
      status: "error",
      formError: "理由",
      sentBy: SENT_BY,
    });
  });

  it("操作した人のうち、渡した分だけを替える", () => {
    expect(failedAddition(null, { renderId: "render-2", startsHidden: true })).toEqual({
      status: "error",
      formError: null,
      sentBy: { ...SENT_BY, renderId: "render-2", startsHidden: true },
    });
  });
});
