import type { Rule, Scope } from "eslint";

import { spelledProperty } from "./property-key";

/**
 * 自分のアプリの中への行き先を、要求の URL を基準に組んだ箇所を検査するルール。
 *
 * 規約そのものは `src/app/README.md` の Audit Criteria が持つ。
 *
 * `new URL(行き先, 基準)` の基準が、`request` の `url` か `nextUrl` のとき、それを `new URL(...)` で
 * 読んだもの、その `origin` か `href`、それを入れた `const` のときに挙げる。
 *
 * 引数や分割代入で受け取った値と、再代入できる変数は、綴りがその場で決まらないので見ない。
 */

const REQUEST_URL_KEYS = new Set<string | undefined>(["url", "nextUrl"]);
const SAME_HOST_KEYS = new Set<string | undefined>(["origin", "href"]);

/**
 * `new URL(...)` に渡された引数を読む。
 *
 * @param node - 調べるノード
 * @returns 渡された引数。`new URL(...)` でなければ空
 */
function urlArguments(node: Rule.Node): Rule.Node[] {
  return node.type === "NewExpression" &&
    node.callee.type === "Identifier" &&
    node.callee.name === "URL"
    ? (node.arguments as Rule.Node[])
    : [];
}

/**
 * 識別子が指す `const` の初期値を探す。
 *
 * @param scope - 識別子を読む場所のスコープ
 * @param name - 識別子の名前
 * @returns 初期値。`const name = 値` の形でなければ `undefined`
 */
function constantInitializer(scope: Scope.Scope, name: string): Rule.Node | undefined {
  for (let current: Scope.Scope | null = scope; current !== null; current = current.upper) {
    const definition = current.set.get(name)?.defs[0];

    if (definition === undefined) {
      continue;
    }

    return definition.type === "Variable" &&
      definition.parent.kind === "const" &&
      definition.node.id.type === "Identifier"
      ? ((definition.node.init ?? undefined) as Rule.Node | undefined)
      : undefined;
  }

  return undefined;
}

const noRequestUrlBase: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: {
      description: "アプリの中への行き先を、要求の URL を基準に組まない",
    },
    schema: [],
    messages: {
      requestUrlBase:
        "行き先を、要求の URL を基準に組まないでください。プロキシの後ろでは、内側の host へ送ります。アプリの中へ送るときは、`redirectToPath` にパスを渡します。",
    },
  },
  create(context) {
    const readsRequestUrl = (node: Rule.Node | undefined, seen: Set<Rule.Node>): boolean => {
      if (node === undefined || seen.has(node)) {
        return false;
      }

      seen.add(node);

      if (node.type === "Identifier") {
        return readsRequestUrl(
          constantInitializer(context.sourceCode.getScope(node), node.name),
          seen,
        );
      }

      if (node.type === "MemberExpression") {
        const key = spelledProperty(node.property, node.computed);

        return node.object.type === "Identifier" && node.object.name === "request"
          ? REQUEST_URL_KEYS.has(key)
          : SAME_HOST_KEYS.has(key) && readsRequestUrl(node.object as Rule.Node, seen);
      }

      return readsRequestUrl(urlArguments(node)[0], seen);
    };

    return {
      NewExpression(node) {
        if (readsRequestUrl(urlArguments(node)[1], new Set())) {
          context.report({ node, messageId: "requestUrlBase" });
        }
      },
    };
  },
};

export default noRequestUrlBase;
