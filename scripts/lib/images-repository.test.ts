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
    "github.com:example/images",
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
    ...[
      "?x=@github.com/example/images.git",
      "#@github.com/example/images",
      "\\@github.com:a/b",
    ].map((rest) => ({
      name: `後ろに ${rest} の付いた別のホスト`,
      text: gitmodules(`https://git.example.test${rest}`),
    })),
    ...["?ref=main", "#main", "/extra", "/../.."].map((rest) => ({
      name: `位置の後ろに ${rest} が付く`,
      text: gitmodules(`https://github.com/example/images${rest}`),
    })),
    { name: "ポートが付く", text: gitmodules("https://github.com:8443/example/images") },
    {
      name: "SSH の綴りで、名前に使えない文字がある",
      text: gitmodules("git@github.com:example/images?x"),
    },
    { name: "GitHub でない", text: gitmodules("https://git.example.test/example/images.git") },
  ])("$name なら読めない", ({ text }) => {
    expect(imagesRepository(text)).toBeUndefined();
  });
});
