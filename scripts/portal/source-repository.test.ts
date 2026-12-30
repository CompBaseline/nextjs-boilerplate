import { describe, expect, it } from "vitest";

import { sourceRepositoryOf } from "./source-repository";

const environment = {
  GITHUB_SERVER_URL: "https://git.example.com",
  GITHUB_REPOSITORY: "owner/name",
  GITHUB_SHA: "0123abc",
};

describe("sourceRepositoryOf", () => {
  // ----- 正常系 -----
  it("GitHub Actions では、動かしているリポジトリと commit を指す", () => {
    expect(sourceRepositoryOf(environment, () => "someone/fork")).toEqual({
      url: "https://git.example.com/owner/name",
      ref: "0123abc",
    });
  });

  it.each(["GITHUB_SERVER_URL", "GITHUB_REPOSITORY", "GITHUB_SHA"])(
    "%s が無ければ、origin のリポジトリの既定の枝を指す",
    (name) => {
      expect(
        sourceRepositoryOf({ ...environment, [name]: undefined }, () => "someone/fork"),
      ).toEqual({ url: "https://github.com/someone/fork", ref: "HEAD" });
    },
  );

  // ----- リポジトリが決まらないとき -----
  it("サーバーが https でなければ、何も返さない", () => {
    expect(
      sourceRepositoryOf(
        { ...environment, GITHUB_SERVER_URL: "http://git.example.com" },
        () => "someone/fork",
      ),
    ).toBeUndefined();
  });

  it("origin も決まらなければ、何も返さない", () => {
    expect(sourceRepositoryOf({}, () => null)).toBeUndefined();
  });
});
