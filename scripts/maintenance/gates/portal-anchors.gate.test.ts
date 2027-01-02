import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Nodes } from "hast";
import { describe, expect, it } from "vitest";

import { parseMarkdownDocument } from "../../../docs-viewer/src/markdown/markdown-document";
import { collectAnchors } from "../../lib/markdown-anchor";
import { collectMarkdownFiles } from "../../lib/markdown-files";

const REPOSITORY_ROOT = resolve(import.meta.dirname, "../../..");

const MINIMUM_MARKDOWN = 200;

const MINIMUM_ANCHORS = 2_000;

const TIMEOUT_MS = 300_000;

function anchorsIn(node: Nodes): string[] {
  const own =
    node.type === "element" && node.properties["dataAnchors"] !== undefined
      ? String(node.properties["dataAnchors"]).split(" ")
      : [];

  return "children" in node ? [...own, ...node.children.flatMap(anchorsIn)] : own;
}

function compare(markdown: string) {
  return {
    checked: [...collectAnchors(markdown)].sort(),
    shown: anchorsIn(parseMarkdownDocument(markdown).root).sort(),
  };
}

describe("見出しの錨", () => {
  // ----- 正常系 -----
  it.each([
    ["同じ見出しが 3 つ在る文書", "## 節\n\n## 節\n\n### 節\n", ["節", "節-1", "節-2"]],
    ["連番と同じ綴りの見出しが在る文書", "## A\n\n## A\n\n## A-1\n", ["a", "a-1", "a-1-1"]],
    ["連番より先に同じ綴りの見出しが在る文書", "## A\n\n## A-1\n\n## A\n", ["a", "a-1", "a-2"]],
    ["記号の入った見出し", "## A / B: C (D) & E_F!\n", ["a--b-c-d--e_f"]],
    ["全角の文字と記号の見出し", "## Ａ１（注）・「値」の扱い\n", ["ａ１注値の扱い"]],
    ["コードの入った見出し", "## `<purpose>.schema.ts` と `[id]`\n", ["purposeschemats-と-id"]],
    ["リンクの入った見出し", "## [`cn`](cn.ts) の規約\n", ["cn-の規約"]],
    ["明示の錨を持つ見出し", '<a id="Layers"></a>\n\n## 層の境界\n', ["layers", "層の境界"]],
    ["先頭の設定にコメントが在る文書", "---\na: b\n# c\n---\n\n# 題\n", ["題"]],
    ["タグに見える文字の見出し", "# <feature 名>\n", ["feature-名"]],
  ])("%s で、リンクの検査とビューアーが同じ錨を持つ", (_name, markdown, anchors) => {
    expect(compare(markdown)).toEqual({ checked: anchors, shown: anchors });
  });

  it(
    "すべての文書で、リンクの検査とビューアーが同じ錨を持つ",
    () => {
      const compared = collectMarkdownFiles(REPOSITORY_ROOT).map((file) => ({
        file,
        ...compare(readFileSync(join(REPOSITORY_ROOT, file), "utf8")),
      }));

      expect(compared.length).toBeGreaterThan(MINIMUM_MARKDOWN);
      expect(compared.flatMap(({ shown }) => shown).length).toBeGreaterThan(MINIMUM_ANCHORS);
      expect(
        compared.filter(({ checked, shown }) => JSON.stringify(checked) !== JSON.stringify(shown)),
      ).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
