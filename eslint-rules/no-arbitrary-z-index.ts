import type { Rule } from "eslint";

/**
 * 重なりの段を、決まった段の外の値で増やさせないルール。
 *
 * 規約そのものは `docs/rules.md#layout` が持つ。
 *
 * 文字列リテラルだけを見る。式で組んだ class は見送る（`no-raw-font-weight` と同じ線引き）。
 */

/** 重なりの段を値で指定する utility。`z-auto` は値を持たないので当たらない。 */
const STACKING_UTILITY = /^(?:-?z-(?:\d+|\[.*\]|\(.*\))|\[z-index:.*\])$/;

/** class の中の、引用符で囲んだ文字列と、`\` で逃がした 1 文字。 */
const QUOTED = /\\.|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g;

/** 使ってよい段。帯ごとの意味は `docs/adr/0026-styling-system.md` が持つ。 */
const STEPS: ReadonlySet<string> = new Set(["0", "10", "20", "30", "40", "50"]);

/**
 * class 1 つから、変種の接頭辞と `!` を除いた utility を取り出す。
 *
 * @param className - 空白で区切った class 1 つ
 * @returns utility。引用符と括弧の中の `:` は、接頭辞の区切りとして扱わない
 */
function utilityOf(className: string): string {
  const unquoted = className.replace(QUOTED, (quoted) => "_".repeat(quoted.length));
  let depth = 0;
  let start = 0;

  for (let index = 0; index < unquoted.length; index += 1) {
    const character = unquoted.charAt(index);

    if ("[(".includes(character)) depth += 1;
    if ("])".includes(character)) depth -= 1;
    if (character === ":" && depth === 0) start = index + 1;
  }

  return className.slice(start).replace(/^!/, "").replace(/!$/, "");
}

/**
 * 決まった段の外の重なりの段か。
 *
 * @param utility - 接頭辞を除いた utility
 * @returns 重なりの段を値で指定し、その値が段に無ければ true。段の負の値は段として扱う
 */
function isOutsideSteps(utility: string): boolean {
  return STACKING_UTILITY.test(utility) && !STEPS.has(utility.replace(/^-?z-/, ""));
}

const noArbitraryZIndex: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: {
      description: "重なりの段は Tailwind の段階値だけを使う",
    },
    schema: [],
    messages: {
      noArbitraryZIndex:
        "重なりの段を段階値の外の値で書かないでください（{{ utility }}）。段階値（`z-10` / `z-20` …）だけを使います。外の値は既存の段の間に割り込み、どれが上かを画面全体から読まないと決められなくなります。",
    },
  },
  create(context) {
    /**
     * 文字列の値に段階値の外の重なりの段が含まれていれば報告する。
     *
     * @param node - 報告先のノード
     * @param value - 検査する値。文字列でなければ何もしない
     */
    function check(node: Rule.Node, value: unknown): void {
      if (typeof value !== "string") {
        return;
      }

      const utility = value.split(/\s+/).map(utilityOf).find(isOutsideSteps);

      if (utility !== undefined) {
        context.report({ node, messageId: "noArbitraryZIndex", data: { utility } });
      }
    }

    return {
      Literal(node) {
        check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.cooked);
      },
    };
  },
};

export default noArbitraryZIndex;
