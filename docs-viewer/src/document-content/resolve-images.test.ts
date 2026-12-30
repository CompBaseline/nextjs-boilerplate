import { describe, expect, it } from "vitest";

import { SanitizedDocument } from "../sanitize/sanitized-document";
import { resolveImages } from "./resolve-images";

describe("resolveImages", () => {
  // ----- 正常系 -----
  it("入れ子の画像の src を、解決した場所へ置き換える", () => {
    const { root } = SanitizedDocument.from('<p><img src="a.png" alt="図"></p>');

    expect(resolveImages(root, (src) => `../adr/${src}`)).toMatchObject({
      children: [
        { children: [{ tagName: "img", properties: { src: "../adr/a.png", alt: "図" } }] },
      ],
    });
  });

  it("受け取った木は書き換えない", () => {
    const { root } = SanitizedDocument.from('<img src="a.png" alt="図">');

    resolveImages(root, () => "b.png");

    expect(root).toMatchObject({ children: [{ properties: { src: "a.png" } }] });
  });

  // ----- 場所が決まらないとき -----
  it("場所が決まらない画像は、代替の文字に替える", () => {
    const { root } = SanitizedDocument.from('<img src="a.png" alt="図">');

    expect(resolveImages(root, () => null)).toMatchObject({
      children: [{ tagName: "span", properties: {}, children: [{ type: "text", value: "図" }] }],
    });
  });

  it("src を持たない画像は、代替の文字に替える", () => {
    const { root } = SanitizedDocument.from('<img alt="図">');

    expect(resolveImages(root, () => "b.png")).toMatchObject({
      children: [{ tagName: "span", children: [{ value: "図" }] }],
    });
  });
});
