import type { Rule } from "eslint";

/**
 * `docs/rules.md#urls-and-search-conditions` の内部リンク規則を検査する。
 *
 * 生の `<a>` で、`/` から始まる綴りを `href` に指定した箇所を報告する。`//` 始まりは外部なので通す。
 */

/** `href` の値として読む節。式の入れ物と、綴りを持つ 2 種のリテラルだけを使う。 */
type HrefValue = {
  readonly type: string;
  readonly value?: unknown;
  readonly expression?: HrefValue;
  readonly quasis?: readonly { readonly value: { readonly cooked?: string | null } }[];
};

/**
 * `href` の先頭の、静的に確定する綴りを返す。
 *
 * @param value - `href` に渡した値の節。値を持たない属性なら null
 * @returns 文字列ならその全部、テンプレートリテラルなら最初の式までの部分。確定しなければ undefined
 */
function leadingSpelling(value: HrefValue | null | undefined): unknown {
  if (value?.type === "JSXExpressionContainer") return leadingSpelling(value.expression);
  if (value?.type === "TemplateLiteral") return value.quasis?.[0]?.value.cooked;

  return value?.type === "Literal" ? value.value : undefined;
}

const noInternalAnchor: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: {
      description: "内部リンクには next/link を使う",
    },
    schema: [],
    messages: {
      noInternalAnchor: "内部リンクには <a> ではなく next/link を使ってください。",
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "a") {
          return;
        }

        for (const attribute of node.attributes) {
          if (attribute.type !== "JSXAttribute" || attribute.name.type !== "JSXIdentifier") {
            continue;
          }

          if (attribute.name.name !== "href") {
            continue;
          }

          const spelling = leadingSpelling(attribute.value);

          if (typeof spelling === "string" && /^\/(?!\/)/.test(spelling)) {
            context.report({ node, messageId: "noInternalAnchor" });
          }

          return;
        }
      },
    };
  },
};

export default noInternalAnchor;
