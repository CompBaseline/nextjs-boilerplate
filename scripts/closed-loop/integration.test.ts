import { describe, expect, it } from "vitest";

import {
  buildConcernPrompt,
  holdsSecret,
  INTEGRATION_LABEL,
  parseConcerns,
  ROLLED_UP_REASON,
  type RollupSource,
  renderIntegrationBody,
  renderRollupComment,
  rollupDestinations,
  rollupTargets,
} from "./integration";
import type { Observation } from "./observation";
import { DROPPED_NOTICE, UNWRITTEN_NOTICE } from "./summarize";

const OBSERVATION: Observation = { windowId: "w1-x", openedAt: 0, closedAt: 100, phases: [] };

function sourceOf(number: number, sections: Record<string, string>): RollupSource {
  return { number, observation: OBSERVATION, sections };
}

describe("INTEGRATION_LABEL", () => {
  // ----- 正常系 -----
  it("所見そのもののラベルと衝突しない", () => {
    expect(INTEGRATION_LABEL).not.toBe("feedback");
  });
});

describe("ROLLED_UP_REASON", () => {
  // ----- 正常系 -----
  it("着地を表す理由と区別できる", () => {
    expect(ROLLED_UP_REASON).not.toBe("completed");
  });
});

describe("rollupTargets", () => {
  // ----- 正常系 -----
  it("改善案を持つものだけを通す", () => {
    const targets = rollupTargets([
      sourceOf(1, { 改善案: "commit スキルへ寄せる" }),
      sourceOf(2, { 摩擦: "重かった" }),
    ]);

    expect(targets.map((target) => target.number)).toEqual([1]);
  });

  // ----- 異常系 -----
  it("「該当なし」を改善案として扱わない", () => {
    expect(rollupTargets([sourceOf(1, { 改善案: "該当なし" })])).toEqual([]);
    expect(rollupTargets([sourceOf(2, { 改善案: "" })])).toEqual([]);
  });

  it.each([DROPPED_NOTICE, UNWRITTEN_NOTICE])(
    "告知文「%s」だけの改善案を対象にしない",
    (notice) => {
      expect(rollupTargets([sourceOf(1, { 改善案: notice })])).toEqual([]);
    },
  );
});

describe("buildConcernPrompt", () => {
  // ----- 正常系 -----
  it("所見の番号と中身を並べる", () => {
    const prompt = buildConcernPrompt([sourceOf(7, { 改善案: "commit スキルへ寄せる" })]);

    expect(prompt).toContain("## 所見 #7");
    expect(prompt).toContain("### 改善案");
    expect(prompt).toContain("commit スキルへ寄せる");
  });

  it("まとめる軸が窓ではないことを述べる", () => {
    expect(buildConcernPrompt([])).toContain("「どの窓で起きたか」ではなく「何が問題か」");
  });

  // ----- 異常系 -----
  it("空と「該当なし」の節を材料に載せない", () => {
    const prompt = buildConcernPrompt([sourceOf(7, { 摩擦: "該当なし", 改善案: "x" })]);

    expect(prompt).not.toContain("### 摩擦");
  });

  it("告知文を材料に載せず、その後に人が足した文は載せる", () => {
    const prompt = buildConcernPrompt([
      sourceOf(7, {
        摩擦: UNWRITTEN_NOTICE,
        根拠: DROPPED_NOTICE,
        改善案: `${DROPPED_NOTICE}\n\n手順を 1 つにする`,
      }),
    ]);

    expect(prompt).not.toContain(UNWRITTEN_NOTICE);
    expect(prompt).not.toContain(DROPPED_NOTICE);
    expect(prompt).toContain("### 改善案\n手順を 1 つにする");
  });
});

const KNOWN = Array.from({ length: 200_000 }, (_, at) => at + 1);

describe("parseConcerns", () => {
  // ----- 正常系 -----
  it("見出し・根拠・本文を読み分ける", () => {
    const output =
      "## skill: 手順\nsources: 1, #2\n説明\n\n- 対応 #3\n1. `make` を使う\n\n## doc: 文書\nSources: 2、3\n説明\n";

    expect(parseConcerns(output, [1, 2, 3])).toEqual([
      { title: "skill: 手順", body: "説明\n\n- 対応 #3\n1. `make` を使う", sources: [1, 2] },
      { title: "doc: 文書", body: "説明", sources: [2, 3] },
    ]);
  });

  it("行末の改行の書き方と、行の間の空行に依らずに読む", () => {
    for (const end of ["\n", "\r\n", "\r"]) {
      const output = ["", "## x", "", "sources: 1", "", "説明", ""].join(end);

      expect(parseConcerns(output, [1])).toEqual([{ title: "x", body: "説明", sources: [1] }]);
    }
  });

  it("同じ番号を 2 回挙げた根拠を、1 つにまとめる", () => {
    expect(parseConcerns("## x\nsources: 1, 1\n説明", [1])).toEqual([
      { title: "x", body: "説明", sources: [1] },
    ]);
  });

  it("別の語の一部を、根拠を書く語と読まない", () => {
    expect(parseConcerns("## x\nsources: 1\nresources と datasource", [1])).toEqual([
      { title: "x", body: "resources と datasource", sources: [1] },
    ]);
  });

  // ----- 異常系 -----
  it.each([
    ["空の答え", ""],
    ["見出しの無い答え", "説明だけ"],
    ["前置き", "次のとおりです\n## x\nsources: 1\n説明"],
    ["全体を囲んだ答え", "```\n## x\nsources: 1\n説明\n```"],
    ["説明の無い関心", "## x\nsources: 1\n\n## y\nsources: 1\n説明"],
    ["説明の無い最後の関心", "## x\nsources: 1"],
    ["根拠の無い見出し", "## x\n説明"],
    ["根拠の無い最後の見出し", "## x\nsources: 1\n説明\n## y"],
    ["根拠の無い途中の見出し", "## x\nsources: 1\n説明\n## y\n## z\nsources: 1\n説明"],
    ["見出しから離れた根拠", "## x\n説明\nsources: 1\n説明"],
    ["見出しの無い根拠", "sources: 1\n説明"],
    ["2 つ目の根拠", "## x\nsources: 1\n説明\nsources: 1"],
    ["本文の中の根拠", "## x\nsources: 1\n説明（sources 1）"],
    ["見出しの中の根拠", "## x sources: 1\nsources: 1\n説明"],
    ["知らない番号", "## x\nsources: 1, 9\n説明"],
    ["題の無い見出し", "## ##\nsources: 1\n説明"],
    ["番号の無い根拠", "## x\nsources: なし\n説明"],
    ["番号のほかに文のある根拠", "## x\nsources: 1（2 回観測）\n説明"],
    ["飾りの付いた根拠", "## x\n- **sources**: 1\n説明"],
  ])("%sがあれば、何も返さない", (_, output) => {
    expect(parseConcerns(output, [1])).toBeUndefined();
  });

  it.each([
    "##y",
    "＃＃ y",
    "# y",
    "### y",
    "  ## y",
    "> ## y",
    "- ## y",
    "1. ## y",
    "> - ##y",
    "```",
    "~~~",
    "  ```md",
    "> ~~~",
    "- ```",
    "- [ ] ```",
    "1. [x] ~~~",
    "> * [X] ## y",
    "<!-- 例",
    "<pre>",
    "> <!--",
  ])("説明に、区切りと紛れる行 %s があれば、何も返さない", (line) => {
    expect(parseConcerns(`## x\nsources: 1\n説明\n${line}\n続き`, [1])).toBeUndefined();
  });

  it("説明の中に囲んだ関心の例があれば、何も返さない", () => {
    const example = "## y\nsources: 2\n例";
    const bodies = [
      ["```md", "```"],
      ["<!--", "-->"],
    ].flatMap(([open, close]) =>
      ["\n", "\r\n", "\r"].map((end) => ["説明", open, example, close].join(end)),
    );

    for (const body of bodies) {
      expect(parseConcerns(`## x\nsources: 1\n${body}`, [1, 2])).toBeUndefined();
    }
  });

  it.each([
    ["空白の続く見出し", `## x${" ".repeat(200_000)}x\nsources: 1\n説明`],
    ["異なる番号の続く根拠", `## x\nsources: ${KNOWN.join(", ")}\n説明`],
    ["空白の続く説明", `## x\nsources: 1\n${" ".repeat(200_000)}x`],
    ["箇条書きの印の続く説明", `## x\nsources: 1\n${"1. - ".repeat(50_000)}x`],
  ])("%sも、制限時間の内に読む", (_, output) => {
    expect(parseConcerns(output, KNOWN)).toHaveLength(1);
  });
});

describe("renderIntegrationBody", () => {
  // ----- 正常系 -----
  it("根拠を必ず並べる", () => {
    const body = renderIntegrationBody({ title: "x", body: "説明", sources: [1, 2] });

    expect(body).toContain("## 根拠");
    expect(body).toContain("- #1");
    expect(body).toContain("- #2");
  });
});

describe("holdsSecret", () => {
  const secret = "Ab3".repeat(20);

  // ----- 正常系 -----
  it("秘密らしい形の無い関心は、投稿できると答える", () => {
    expect(holdsSecret({ title: "手順が重い", body: "説明", sources: [1] })).toBe(false);
  });

  // ----- 異常系 -----
  it.each([
    ["題", { title: secret, body: "説明" }],
    ["本文", { title: "手順が重い", body: `値は ${secret}` }],
    ["投稿する形にした本文", { title: "手順が重い", body: ["-u", "name:@abc"].join(" ") }],
  ])("%sだけに秘密らしい形があっても見つける", (_, concern) => {
    expect(holdsSecret({ ...concern, sources: [1] })).toBe(true);
  });
});

describe("renderRollupComment", () => {
  // ----- 正常系 -----
  it("畳み先を全部書く", () => {
    expect(renderRollupComment([10, 11])).toContain("#10 #11");
  });
});

describe("rollupDestinations", () => {
  // ----- 正常系 -----
  it("大元を鍵に、畳み先を集める", () => {
    const { closable, kept } = rollupDestinations(
      [
        { issue: 10, sources: [1, 2] },
        { issue: 11, sources: [2] },
      ],
      [],
    );

    expect(closable.get(1)).toEqual([10]);
    expect(closable.get(2)).toEqual([10, 11]);
    expect(kept.size).toBe(0);
  });

  it("issue にならなかった関心の根拠は、別の関心に畳まれていても、閉じてよい大元に含めない", () => {
    const { closable, kept } = rollupDestinations([{ issue: 10, sources: [1, 2] }], [1, 3]);

    expect([...closable]).toEqual([[2, [10]]]);
    expect([...kept]).toEqual([[1, [10]]]);
  });

  // ----- 異常系 -----
  it("作られた関心が無ければ空にする", () => {
    const { closable, kept } = rollupDestinations([], [1]);

    expect(closable.size).toBe(0);
    expect(kept.size).toBe(0);
  });
});
