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

describe("parseConcerns", () => {
  // ----- 正常系 -----
  it("見出し・根拠・本文を読み分ける", () => {
    const { concerns, unread } = parseConcerns(
      "## skill: commit が重い\nsources: #1, 2\n説明の本文\n\n## doc: 索引が古い\nsources: 2\nもう 1 つ",
      [1, 2],
    );

    expect(concerns).toEqual([
      { title: "skill: commit が重い", body: "説明の本文", sources: [1, 2] },
      { title: "doc: 索引が古い", body: "もう 1 つ", sources: [2] },
    ]);
    expect(unread).toBe(0);
  });

  it.each([
    "sources: 1、2",
    "sources: #1 #2",
    "sources: 1，2",
    "sources：#1、#2",
    "**sources**: 1, 2",
    "- Sources: 1, 2。",
  ])("番号の並べ方が違う「%s」でも、根拠を落とさない", (line) => {
    const { concerns, unread } = parseConcerns(`## x\n${line}\n本文`, [1, 2]);

    expect(concerns).toEqual([{ title: "x", body: "本文", sources: [1, 2] }]);
    expect(unread).toBe(0);
  });

  it("別の語の終わりにある sources を、根拠の行と読まない", () => {
    expect(parseConcerns("## x\nsources: 1\nresources: 本文", [1])).toEqual({
      concerns: [{ title: "x", body: "resources: 本文", sources: [1] }],
      unread: 0,
    });
  });

  it("関心の見出しと読めない行の後でも、次の関心の根拠は読む", () => {
    expect(parseConcerns("## x\nsources: 1\n### 補足\n本文\n## y\nsources: 2", [1, 2])).toEqual({
      concerns: [
        { title: "x", body: "### 補足\n本文", sources: [1] },
        { title: "y", body: "", sources: [2] },
      ],
      unread: 0,
    });
  });

  it("issue の番号で始まる行を、見出しらしい行とみなさない", () => {
    expect(parseConcerns("## x\n#12 の続き\nsources: 1", [1])).toEqual({
      concerns: [{ title: "x", body: "#12 の続き", sources: [1] }],
      unread: 0,
    });
  });

  // ----- 異常系 -----
  it("根拠を持たない関心を捨てる", () => {
    expect(parseConcerns("## 根拠の無い関心\n本文だけ", [1])).toEqual({ concerns: [], unread: 1 });
  });

  it("知らない番号を根拠にせず、根拠を言い切れない所として数える", () => {
    expect(parseConcerns("## x\nsources: 1, 99\n本文", [1])).toEqual({
      concerns: [{ title: "x", body: "本文", sources: [1] }],
      unread: 1,
    });
  });

  it.each([
    "sources: 1（2 回観測）",
    "sources: 1 から 2",
    "sources: なし",
    "1. sources: 1（2 回観測）",
    "| sources: 1 |",
    "`sources`: 1",
  ])("番号だけを並べていない根拠の行「%s」を、根拠にせず数える", (line) => {
    expect(parseConcerns(`## x\n${line}\n本文\n\n## y\nsources: 2`, [1, 2])).toEqual({
      concerns: [{ title: "y", body: "", sources: [2] }],
      unread: 1,
    });
  });

  it("読めない根拠の行と読める行が並んでも、根拠を言い切れない所として 1 つ数える", () => {
    expect(parseConcerns("## x\nsources: 1\n2. sources: 2 など\n本文", [1, 2])).toEqual({
      concerns: [{ title: "x", body: "本文", sources: [1] }],
      unread: 1,
    });
  });

  it("根拠の行が 2 つあっても、先に読んだ番号を失わない", () => {
    expect(
      parseConcerns("## x\nsources: 1, 2\n本文\nsources: 2, 3", [1, 2, 3]).concerns[0]?.sources,
    ).toEqual([1, 2, 3]);
  });

  it.each([
    "### 別の関心",
    "###別の関心",
    "###2. 別の関心",
    "####### 別の関心",
    "############ 別の関心",
    "##",
    "# 別の関心",
  ])("関心の見出しと読めない「%s」の後の根拠を、前の関心の根拠にしない", (heading) => {
    expect(parseConcerns(`## x\nsources: 1\n本文\n${heading}\nsources: 2`, [1, 2])).toEqual({
      concerns: [{ title: "x", body: `本文\n${heading}`, sources: [1] }],
      unread: 1,
    });
  });

  it("見出しが無ければ何も返さない", () => {
    expect(parseConcerns("前置き\n本文", [1])).toEqual({ concerns: [], unread: 0 });
  });

  it("H3 を関心の見出しと見なさない", () => {
    expect(parseConcerns("### x\nsources: 1\n本文", [1])).toEqual({ concerns: [], unread: 1 });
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
