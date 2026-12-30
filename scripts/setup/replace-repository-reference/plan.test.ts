import { describe, expect, it } from "vitest";

import { planReplacement } from "./plan";

/** 置換前の木が持つ形。有効側が汎用リンク、退避側が portal のリンク。 */
const MARKED_SOURCE = [
  "// portal:replace-begin",
  'const detailsLink = { href: "https://github.com/", label: "GitHub" };',
  "// portal:replace-with",
  '// = const detailsLink = { href: "__PORTAL_URL__", label: "ドキュメントポータル" };',
  "// portal:replace-end",
  "",
].join("\n");

describe("planReplacement", () => {
  // ----- 正常系 -----
  it("リポジトリ参照の置換と portal の差し替えを両方適用する", () => {
    const planned = planReplacement(
      "story.tsx",
      `// Tomy-ch/nextjs-boilerplate\n${MARKED_SOURCE}`,
      "nextjs-boilerplate",
      "example-org/example-app",
      "https://example-org.github.io/example-app/",
    );

    expect(planned).toEqual({
      content:
        '// example-org/example-app\nconst detailsLink = { href: "https://example-org.github.io/example-app/", label: "ドキュメントポータル" };\n',
      occurrences: 6,
    });
  });

  it("テンプレートからリポジトリ名を据え置いて作った場合でも、差し込んだ URL の host を壊さない", () => {
    const planned = planReplacement(
      "story.tsx",
      MARKED_SOURCE,
      "nextjs-boilerplate",
      "example-org/nextjs-boilerplate",
      "https://example-org.github.io/nextjs-boilerplate/",
    );

    expect(planned?.content).toBe(
      'const detailsLink = { href: "https://example-org.github.io/nextjs-boilerplate/", label: "ドキュメントポータル" };\n',
    );
  });

  it("2 回目は、前に差し込んだ URL を host ごと新しい物へ替える", () => {
    const planned = planReplacement(
      "story.tsx",
      'const href = "https://old-org.github.io/app/"; // old-org/app\n',
      "app",
      "example-org/shop",
      "https://example-org.github.io/shop/",
    );

    expect(planned).toEqual({
      content: 'const href = "https://example-org.github.io/shop/"; // example-org/shop\n',
      occurrences: 2,
    });
  });

  it("差し込んだ URL の中の名前は、書き換えも数えもしない", () => {
    expect(
      planReplacement(
        "story.tsx",
        "__PORTAL_URL__ と app\n",
        "app",
        "example-org/shop",
        "https://docs.example.com/app/",
      ),
    ).toEqual({ content: "https://docs.example.com/app/ と shop\n", occurrences: 2 });
  });

  it("戻した URL が同じ値に戻るだけなら null を返す", () => {
    expect(
      planReplacement(
        "story.tsx",
        '"https://example-org.github.io/shop/"\n',
        "shop",
        "example-org/shop",
        "https://example-org.github.io/shop/",
      ),
    ).toBeNull();
  });

  it("解析設定では識別子だけを替え、名前と同じ語を含むパスを残す", () => {
    const planned = planReplacement(
      "sonar-project.properties",
      "sonar.projectKey=old-org_app\nsonar.exclusions=src/app/**\n",
      "app",
      "example-org/shop",
      "https://example-org.github.io/shop/",
    );

    expect(planned).toEqual({
      content: "sonar.projectKey=example-org_shop\nsonar.exclusions=src/app/**\n",
      occurrences: 1,
    });
  });

  it("識別子が既に新しい解析設定は null を返す", () => {
    expect(
      planReplacement(
        "sonar-project.properties",
        "sonar.projectKey=example-org_shop\n",
        "app",
        "example-org/shop",
        "https://example-org.github.io/shop/",
      ),
    ).toBeNull();
  });

  it("どちらも当たらない本文は null を返す", () => {
    expect(
      planReplacement(
        "story.tsx",
        "何も無い本文\n",
        "nextjs-boilerplate",
        "example-org/example-app",
        "https://example-org.github.io/example-app/",
      ),
    ).toBeNull();
  });
});
