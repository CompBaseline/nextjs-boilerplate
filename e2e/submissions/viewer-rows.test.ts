import { existsSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { toEntryUrl } from "../../scripts/lib/viewer-content";
import { VIEWER_ENTRIES } from "../../scripts/lib/viewer-entries";
import { SCREENS } from "../lib/screens";
import { CHECKED_ELSEWHERE, VIEWER_ROWS } from "./viewer-rows";

describe("VIEWER_ROWS", () => {
  it("人ごとの中身を持つ入口には、確かめる画面か試験がちょうど 1 つずつある", () => {
    const personal = Object.entries(VIEWER_ENTRIES)
      .filter(([, { kind }]) => kind === "personal" || kind === "enclosed")
      .map(([path]) => path);
    const checked = [
      ...VIEWER_ROWS.flatMap(({ entries }) => entries),
      ...Object.keys(CHECKED_ELSEWHERE),
    ];

    expect(checked.toSorted()).toEqual(personal.toSorted());
  });

  it("どの画面も開き方が宣言されていて、確かめる入口は、開く画面の物だけ", () => {
    const routes = new Map(
      SCREENS.flatMap((screen) => ("name" in screen ? [[screen.name, screen.route]] : [])),
    );
    const strays = VIEWER_ROWS.flatMap(({ screen, entries }) =>
      entries.filter((entry) => toEntryUrl(entry) !== routes.get(screen)),
    );

    expect(strays).toEqual([]);
  });
});

describe("CHECKED_ELSEWHERE", () => {
  it("指す試験のファイルが在る", () => {
    expect(Object.values(CHECKED_ELSEWHERE).filter((file) => !existsSync(file))).toEqual([]);
  });
});
