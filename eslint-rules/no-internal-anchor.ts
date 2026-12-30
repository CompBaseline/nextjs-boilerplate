import type { Rule } from "eslint";

/**
 * `docs/rules.md#urls-and-search-conditions` の内部リンク規則を検査する。
 *
 * 生の `<a>` で、`/` から始まる綴りを `href` に指定した箇所を報告する。`//` 始まりは外部なので通す。
 */

/** `href` に書いた節のうち、綴りを読むのに使う分。 */
type WrittenHref = {
  readonly type: string;
  readonly value?: unknown;
  readonly quasis?: readonly { readonly value: { readonly cooked?: string | null } }[];
};

/**
 * `href` に書いた節が、内部リンクの綴りで始まるかを返す。
 *
 * @param written - `href` に書いた節。値を持たない属性なら null
 * @returns 文字列か、テンプレートリテラルの最初の式までの部分が、`//` でない `/` で始まるなら true
 */
function startsInternal(written: WrittenHref | null | undefined): boolean {
  const spelling = written?.type === "Literal" ? written.value : written?.quasis?.[0]?.value.cooked;

  return typeof spelling === "string" && /^\/(?!\/)/.test(spelling);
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

          const written =
            attribute.value?.type === "JSXExpressionContainer"
              ? attribute.value.expression
              : attribute.value;

          if (startsInternal(written)) {
            context.report({ node, messageId: "noInternalAnchor" });
          }

          return;
        }
      },
    };
  },
};

export default noInternalAnchor;
