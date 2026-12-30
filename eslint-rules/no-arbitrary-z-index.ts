import type { Rule } from "eslint";

/**
 * 重なりの段を、決まった段の外の値で増やさせないルール。
 *
 * 規約そのものは `docs/rules.md#layout` が持つ。
 *
 * 文字列リテラルだけを見る。式で組んだ class は見送る（`no-raw-font-weight` と同じ線引き）。
 */

/** 重なりの段を値で指定する綴り。`z-auto` は値を持たないので当たらない。 */
const STACKING_UTILITY = /(?<![\w-])-?z-(?:\d+(?![\w-])|\[[^\]]*\]|\([^)]*\))|\[z-index:[^\]]*\]/g;

/** 使ってよい段。帯ごとの意味は `docs/adr/0026-styling-system.md` が持つ。 */
const STEPS: ReadonlySet<string> = new Set(["0", "10", "20", "30", "40", "50"]);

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

      const utility = value
        .match(STACKING_UTILITY)
        ?.find((found) => !STEPS.has(found.replace(/^-?z-/, "")));

      if (utility !== undefined) {
        context.report({ node, messageId: "noArbitraryZIndex", data: { utility } });
      }
    }

    return {
      Literal(node) {
        check(node, node.value);
      },
      TemplateElement(node) {
        check(node as unknown as Rule.Node, node.value.cooked);
      },
    };
  },
};

export default noArbitraryZIndex;
