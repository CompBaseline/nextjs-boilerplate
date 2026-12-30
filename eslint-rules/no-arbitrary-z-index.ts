import type { Rule } from "eslint";

/**
 * 重なりの段を、決まった段の外の値で増やさせないルール。
 *
 * 規約そのものは `docs/rules.md#layout` が持つ。
 *
 * 文字列リテラルだけを見る。式で組んだ class は見送る（`no-raw-font-weight` と同じ線引き）。
 */

/**
 * class 1 つの末尾に在る、重なりの段を値で指定する utility。`z-auto` は値を持たないので当たらない。
 *
 * 前に付くのは変種の接頭辞と `!` だけ。変種の括弧や引用符の中は読まない。
 */
const STACKING_UTILITY = /(?:^|:)!?(-?z-(?:\d+|\[.*\]|\(.*\))|\[z-index:.*\])!?$/;

/** 使ってよい段。帯ごとの意味は `docs/adr/0026-styling-system.md` が持つ。 */
const STEPS: ReadonlySet<string> = new Set(["0", "10", "20", "30", "40", "50"]);

/**
 * 決まった段の外の重なりの段を、class 1 つから取り出す。
 *
 * @param className - 空白で区切った class 1 つ
 * @returns 接頭辞と `!` を除いた utility。段の外の値でなければ undefined。段の負の値は段として扱う
 */
function outsideStepOf(className: string): string | undefined {
  const utility = STACKING_UTILITY.exec(className)?.[1];

  return utility === undefined || STEPS.has(utility.replace(/^-?z-/, "")) ? undefined : utility;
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

      const [utility] = value.split(/\s+/).flatMap((name) => outsideStepOf(name) ?? []);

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
