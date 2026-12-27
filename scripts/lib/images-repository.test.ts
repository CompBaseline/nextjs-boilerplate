import { describe, expect, it } from "vitest";

import { imagesRepository } from "./images-repository";

function gitmodules(url: string): string {
  return `[submodule "baseline/images"]\n\tpath = baseline/images\n\turl = ${url}\n`;
}

describe("imagesRepository", () => {
  // ----- 正常系 -----
  it.each([
    "https://github.com/example/images.git",
    "https://github.com/example/images.git \t",
    "https://github.com/example/images",
    "git@github.com:example/images.git",
    "ssh://git@github.com/example/images.git",
  ])("%j から owner/repo を読む", (url) => {
    expect(imagesRepository(gitmodules(url))).toBe("example/images");
  });

  // ----- 異常系 -----
  it.each([
    { name: "url の行が無い", text: '[submodule "baseline/images"]\n' },
    { name: "url が空", text: gitmodules("") },
    {
      name: "末尾だけが github.com の別のホスト",
      text: gitmodules("https://notgithub.com/example/images"),
    },
    {
      name: "github.com をパスに持つ別のホスト",
      text: gitmodules("https://git.example.test/github.com/example/images"),
    },
    { name: "GitHub でない", text: gitmodules("https://git.example.test/example/images.git") },
  ])("$name なら読めない", ({ text }) => {
    expect(imagesRepository(text)).toBeUndefined();
  });
});
