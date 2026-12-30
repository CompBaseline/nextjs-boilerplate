import { describe, expect, it } from "vitest";

import {
  ANSWER_SCHEMA,
  buildConcernPrompt,
  foldedSources,
  holdsSecret,
  INTEGRATION_LABEL,
  INTEGRATION_NOTICE,
  parseConcerns,
  ROLLED_UP_REASON,
  type RollupSource,
  renderIntegrationBody,
  renderRollupComment,
  rollupDestinations,
  rollupTargets,
} from "./integration";
import { type Observation, parseObservation, renderObservation } from "./observation";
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
  it("定期起票では各根拠を一案に限るよう指示する", () => {
    const prompt = buildConcernPrompt([], false);
    expect(prompt).toContain("各 Issue は統合案 1 件までの根拠に使います");
    expect(prompt).not.toContain("別々の問題が出ているなら分けます");
  });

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

const SOUND = { title: "skill: 手順", sources: [1], body: "説明" };

function answer(concerns: unknown, outer: object = {}): string {
  return JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    result: "",
    structured_output: { concerns },
    ...outer,
  });
}

describe("ANSWER_SCHEMA", () => {
  // ----- 正常系 -----
  it("読む側が求める項目を、モデルにも求める", () => {
    const { items } = ANSWER_SCHEMA.properties.concerns;

    expect(items.required).toEqual(Object.keys(SOUND));
    expect(Object.keys(items.properties)).toEqual(Object.keys(SOUND));
    expect([ANSWER_SCHEMA, items].map((part) => part.additionalProperties)).toEqual([false, false]);
  });
});

describe("parseConcerns", () => {
  // ----- 正常系 -----
  it("題・説明・根拠を、書かれたとおりに読む", () => {
    const concerns = [
      { title: "skill: 手順", sources: [1, 2], body: "説明\n\n- 対応 #3\n## 見出し" },
      { title: "doc: 文書", sources: [2, 3], body: "sources: 9\n```" },
    ];

    expect(parseConcerns(answer(concerns), [1, 2, 3])).toEqual(concerns);
  });

  it("同じ番号を 2 回挙げた根拠を、1 つにまとめる", () => {
    expect(parseConcerns(answer([{ ...SOUND, sources: [1, 1] }]), [1])).toEqual([SOUND]);
  });

  it("上限ちょうどの題と、タブを含む説明を読む", () => {
    const concern = { ...SOUND, title: "𠮷".repeat(256), body: "説明\tと\r\n対応" };

    expect(parseConcerns(answer([concern]), [1])).toEqual([concern]);
  });

  it("見えない文字を含む題と説明も、中身があれば読む", () => {
    const concern = { ...SOUND, title: "手\u200b順", body: "\u200b説明" };

    expect(parseConcerns(answer([concern]), [1])).toEqual([concern]);
  });

  // ----- 異常系 -----
  it.each([
    ["GitHub が受け取れない長さの題", answer([{ ...SOUND, title: "題".repeat(257) }])],
    ["NUL を含む説明", answer([{ ...SOUND, body: "説明\u0000" }])],
    ["端末の制御文字を含む説明", answer([{ ...SOUND, body: "説明\u001b[0m" }])],
    ["空の出力", ""],
    ["JSON でない出力", "説明だけ"],
    ["JSON の後に文が続く出力", `${answer([SOUND])}\n補足`],
    ["失敗と書かれた結果", answer([SOUND], { is_error: true })],
    ["失敗の有無が無い結果", answer([SOUND], { is_error: undefined })],
    ["成功でない種類の結果", answer([SOUND], { subtype: "error_max_turns" })],
    ["別の種類の出力", answer([SOUND], { type: "assistant" })],
    [
      "文でだけ答えた結果",
      answer([SOUND], { structured_output: undefined, result: answer([SOUND]) }),
    ],
    ["関心の無い答え", answer([])],
    ["知らない項目のある答え", answer([SOUND], { structured_output: { concerns: [SOUND], x: 1 } })],
    ["知らない項目のある関心", answer([{ ...SOUND, issue: 1 }])],
    ["題の無い関心", answer([{ sources: [1], body: "説明" }])],
    ["説明の無い関心", answer([{ title: "x", sources: [1] }])],
    ["根拠の無い関心", answer([{ ...SOUND, sources: [] }])],
    ["整数でない根拠", answer([{ ...SOUND, sources: [1.5] }])],
    ["文字列の根拠", answer([{ ...SOUND, sources: ["1"] }])],
    ["知らない番号", answer([{ ...SOUND, sources: [1, 9] }])],
    [
      "後の関心だけが知らない番号を挙げる答え",
      answer([SOUND, { ...SOUND, title: "y", sources: [9] }]),
    ],
  ])("%sなら、何も返さない", (_, output) => {
    expect(parseConcerns(output, [1])).toBeUndefined();
  });

  it.each(["", " ", "\u200b", "\u3164", "\u2060\ufeff", "## ##", "---", "<!---->"])(
    "読める文字の無い題か説明「%s」があれば、何も返さない",
    (text) => {
      expect(parseConcerns(answer([{ ...SOUND, title: text }]), [1])).toBeUndefined();
      expect(parseConcerns(answer([{ ...SOUND, body: text }]), [1])).toBeUndefined();
    },
  );

  it.each(["該当なし", " \u200b該当なし。", UNWRITTEN_NOTICE])(
    "所見が無いと書いた説明「%s」があれば、何も返さない",
    (body) => {
      expect(parseConcerns(answer([{ ...SOUND, body }]), [1])).toBeUndefined();
    },
  );

  it.each([
    "1 行目\n2 行目",
    "題\u0007",
    "[feedback] 開発の窓 w1",
    "\u200b［feedback］ 開発の窓 w1",
  ])("1 行でないか、所見の題と紛れる題 %j があれば、何も返さない", (title) => {
    expect(parseConcerns(answer([{ ...SOUND, title }]), [1])).toBeUndefined();
  });

  it.each([
    "skill: 手順",
    " skill:  手順 ",
    "Skill: 手順",
    "skill: 手\u200b順",
    "ｓｋｉｌｌ: 手順",
  ])("同じに見える題「%s」が 2 つあれば、何も返さない", (title) => {
    expect(parseConcerns(answer([SOUND, { ...SOUND, title }]), [1])).toBeUndefined();
  });
});

describe("renderIntegrationBody", () => {
  const drawn = (body: string) =>
    renderIntegrationBody({ title: "x", body, sources: [1, 2] })
      .split("\n\n")
      .slice(1, -2)
      .join("\n\n");

  // ----- 正常系 -----
  it("目印、説明、根拠の順に並べる", () => {
    expect(renderIntegrationBody({ title: "x", body: "説明", sources: [1, 2] })).toBe(
      `${INTEGRATION_NOTICE}\n\n説明\n\n## 根拠\n\n- #1\n- #2`,
    );
  });

  it("行と段落の切れ目、同じリポジトリの番号、語の中のハイフンを残す", () => {
    expect(drawn("前 #12 の pre-commit\r\n次\r\n\r\n別の段落")).toBe(
      "前 #12 の pre-commit\n次\n\n別の段落",
    );
  });

  it("行頭の字下げを外す", () => {
    expect(drawn("説明\n\n    make x")).toBe("説明\n\nmake x");
  });

  // ----- 異常系 -----
  it("記法として読まれる記号を打ち消す", () => {
    expect(drawn("<!-- x\n```md\n# 題\n- 項目\n1. 番号\n[a]: b\n&lt;")).toBe(
      String.raw`\<\!\-\- x
\`\`\`md
\# 題
\- 項目
1\. 番号
\[a\]\: b
\&lt\;`,
    );
  });

  it("窓の記録に似せた説明を、窓の記録として読ませない", () => {
    const body = renderIntegrationBody({
      title: "x",
      body: renderObservation(OBSERVATION),
      sources: [1],
    });

    expect(parseObservation(renderObservation(OBSERVATION))).toBeDefined();
    expect(parseObservation(body)).toBeUndefined();
  });

  it("どこに書かれた名前にも通知を出さない", () => {
    expect(drawn("@octocat と `@some-user`、(@a/b)")).toBe(
      "`@octocat` と \\``@some-user`\\`、\\(`@a/b`\\)",
    );
    expect(drawn("@a@b-c と")).toBe("`@a@b-c` と");
    expect(drawn("dev@example")).toBe("dev\\@example");
  });

  it("ほかのスレッドを指す短縮形を、読めるままコードの囲みに入れる", () => {
    expect(drawn(String.raw`PR\#12`)).toBe("`PR\\#12`");
    expect(drawn("`vercel/next.js#1` と o/r#2@octocat、#12")).toBe(
      "\\``vercel/next.js#1`\\` と `o/r#2@octocat`、#12",
    );
  });

  it("ほかのスレッドへのリンクを、逆参照を残さない形にする", () => {
    expect(drawn("https://github.com/o/r/issues/1").replaceAll("\\", "")).toBe(
      "https://redirect.github.com/o/r/issues/1",
    );
  });
});

describe("foldedSources", () => {
  const bodyOf = (sources: readonly number[], body = "説明") =>
    renderIntegrationBody({ title: "x", body, sources });

  // ----- 正常系 -----
  it("大元ごとに、根拠に挙げている issue をすべて集める", () => {
    const folded = foldedSources([
      { number: 10, body: bodyOf([1, 2]) },
      { number: 11, body: bodyOf([2]).replaceAll("\n", "\r\n") },
    ]);

    expect([...folded]).toEqual([
      [1, [10]],
      [2, [10, 11]],
    ]);
  });

  it("同じ根拠を何度挙げていても、畳み先は 1 つと数える", () => {
    const body = bodyOf(Array.from({ length: 5_000 }, () => 1));

    expect([...foldedSources([{ number: 10, body }])]).toEqual([[1, [10]]]);
  });

  it("説明の中の、根拠に似た行は数えない", () => {
    const body = bodyOf([1]).replace("説明", "x\n\n## 根拠\n\n- #9");

    expect([...foldedSources([{ number: 10, body }]).keys()]).toEqual([1]);
    expect([...foldedSources([{ number: 10, body: bodyOf([1], "## 根拠\n- #9") }]).keys()]).toEqual(
      [1],
    );
  });

  it("根拠の無い本文と、統合の目印で始まらない本文からは、何も集めない", () => {
    const bodies = [`${INTEGRATION_NOTICE}\n\n説明`, `手で書いた\n\n${bodyOf([1])}`];

    expect(foldedSources(bodies.map((body) => ({ number: 10, body }))).size).toBe(0);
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
