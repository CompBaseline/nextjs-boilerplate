// 複数の窓の所見を関心へ畳む判定。issue の作成と close は
// 入口([weekly/index.ts](weekly/index.ts))が持つ。
//
// **畳み込みの入力は、既にモデルが書いた所見である。**順位付けと測り直しは決定的な集計だけで
// 済んでおり、畳み込みが落ちても週次は成立する。

import { drawModelProse } from "../lib/issue-body.js";
import { looksSecret } from "./candidates.js";
import { issueRefs } from "./format.js";
import type { Observation } from "./observation.js";
import { BODY_SECTIONS, findingIn, IMPROVEMENT_SECTION } from "./summarize.js";

/** 畳んだ先の issue に付けるラベル。 */
export const INTEGRATION_LABEL = "feedback-integration";

/** 畳んだ大元を閉じるときの理由。着地（完了）と区別する。 */
export const ROLLED_UP_REASON = "not planned";

/** 畳む対象になった 1 件。 */
export type RollupSource = {
  readonly number: number;
  readonly observation: Observation;
  readonly sections: Readonly<Record<string, string>>;
};

/** モデルが切り出した関心 1 つ。 */
export type Concern = {
  readonly title: string;
  readonly body: string;
  /** この関心の根拠になった issue の番号 */
  readonly sources: readonly number[];
};

/** 関心の見出し。閉じの記号だけでは、題にならない。 */
const HEADING = /^##[ \t]+(?!#+$)(\S.*)$/;

/** 根拠の行。番号だけを `,` で並べる。 */
const SOURCES_LINE = /^sources:[ \t]*#?\d+(?:[ \t]*[,、][ \t]*#?\d+)*$/i;

/** 説明に置けない行の始まり。見出し、囲み、HTML は、引用や箇条書きの中でも関心の区切りと紛れる。 */
const AMBIGUOUS_LINE = /^(?:[\s>*+-]|\d+[.)]\s|\[[ xX]\]\s)*(?:[#＃<]|`{3}|~{3})/;

/** 根拠を書く語。 */
const SOURCES_WORD = /(?<![A-Za-z])sources?(?![A-Za-z])/i;

/**
 * 畳む対象を選ぶ。
 *
 * @remarks
 * **改善案を持たない窓は畳みません。**畳み込みの目的は議題を作ることで、対応の当てが無い
 * 観測を束ねても議題にはなりません。それらは大元のまま残り、次に同じ鍵が増えたときに
 * 順位付けの側で浮きます。
 *
 * @param sources - 畳む候補の所見
 * @returns 改善案の節に中身がある所見
 */
export function rollupTargets(sources: readonly RollupSource[]): readonly RollupSource[] {
  return sources.filter((source) => findingIn(source.sections[IMPROVEMENT_SECTION]) !== undefined);
}

/** 畳んだ先の issue の、本文の先頭。所見の issue と見分ける目印でもある。 */
export const INTEGRATION_NOTICE = "<!-- 週次の統合が作成した。根拠は下の所見である -->";

/**
 * 関心への分解をモデルへ求める問いを組み立てる。
 *
 * @remarks
 * 分解の軸を**「窓」でも「ブランチ」でもなく関心**に置くことを明示します。窓で切ると、同じ
 * 問題が別の窓に現れたときに別々の課題として並び、**同じ議論を 2 回する**ことになります。
 *
 * @param targets - 畳む対象の所見
 * @returns モデルへ渡す問いの本文
 */
export function buildConcernPrompt(targets: readonly RollupSource[]): string {
  const lines: string[] = [
    "以下は、開発セッションごとに記録された所見です。",
    "これらを**関心ごと**にまとめ直してください。",
    "",
    "まとめる軸は「どの窓で起きたか」ではなく「何が問題か」です。同じ問題が別の窓に",
    "現れているなら 1 つにまとめ、1 つの窓から別々の問題が出ているなら分けます。",
    "",
  ];

  for (const target of targets) {
    lines.push(`## 所見 #${target.number}`);

    for (const name of BODY_SECTIONS) {
      const text = findingIn(target.sections[name]);

      if (text === undefined) {
        continue;
      }

      lines.push(`### ${name}`, text);
    }

    lines.push("");
  }

  lines.push(
    "## 出力",
    "",
    "関心ごとに次の形で並べてください。関心の数は決めうちせず、材料から素直に切れる数にします。",
    "",
    "## <関心を一行で言い表した見出し>",
    "sources: <根拠にした所見の番号をカンマ区切りで。見出しの直後に 1 行だけ>",
    "<その関心の説明と、取りうる対応。日本語で>",
    "",
    "書き方:",
    "- 見出しは対象（skill / rule / doc / ci / tool）が分かる言い方にする。",
    "- 材料から読み取れないことは書かない。1 件にしか根拠が無い関心も、それはそれで 1 つ。",
    "- 無理にまとめない。関係の無いものを 1 つにすると、どちらにも着手できなくなる。",
    "- 前置き、後書き、全体を囲むコードブロックは付けない。最初の行から見出しを書く。",
    "- 説明の中では見出しとコードブロックを使わず、行を `#` や `<` で始めない。source や sources という語も書かない。",
  );

  return lines.join("\n");
}

/**
 * モデルの出力を関心の一覧として読む。
 *
 * @remarks
 * 出力の全体が決めた形のときだけ読みます。1 か所でも外れていれば、どの所見がどの関心の根拠かを
 * 言い切れず、大元を閉じる根拠になりません。読めた関心だけを返すと、残りを読み直した回に同じ関心が
 * もう一度作られます。
 *
 * 決めた形は、`##` の見出しから始まり、どの見出しにも、渡した番号だけを並べた根拠の行が続き、
 * 説明が空でなく、見出しや囲みと紛れる行と、根拠を書く語が説明に無いことです。
 *
 * @param output - モデルの出力
 * @param known - 畳む対象として渡した issue の番号
 * @returns 関心の一覧。決めた形でなければ undefined
 */
export function parseConcerns(
  output: string,
  known: readonly number[],
): readonly Concern[] | undefined {
  const numbers = new Set(known);
  const concerns: { title: string; sources: readonly number[]; body: string[] }[] = [];
  let title: string | undefined;

  for (const line of output.split(/\r\n?|\n/).map((text) => text.trimEnd())) {
    const heading = HEADING.exec(line)?.[1];
    const current = concerns.at(-1);

    if (title !== undefined && SOURCES_LINE.test(line)) {
      const sources = [...new Set(Array.from(line.matchAll(/\d+/g), ([digits]) => Number(digits)))];
      if (sources.some((number) => !numbers.has(number))) return undefined;

      concerns.push({ title, sources, body: [] });
      title = undefined;
    } else if (SOURCES_WORD.test(line)) {
      return undefined;
    } else if (title === undefined && heading !== undefined) {
      title = heading;
    } else if (title === undefined && current !== undefined && !AMBIGUOUS_LINE.test(line)) {
      current.body.push(line);
    } else if (line !== "") {
      return undefined;
    }
  }

  const read = concerns.map(({ body, ...concern }) => ({
    ...concern,
    body: body.join("\n").trim(),
  }));

  return title === undefined && read.length > 0 && read.every(({ body }) => body !== "")
    ? read
    : undefined;
}

/**
 * 畳んだ先の issue の本文。
 *
 * @remarks
 * **根拠を必ず置きます。**畳んだ先は「読解の読解」で、大元より 1 段抽象が上がっているぶん、
 * どの観測から来たのかを辿れないと**検証できない主張**になります。
 *
 * @param concern - 畳んだ先の関心
 * @returns 本文と根拠の一覧を並べた issue の本文
 */
export function renderIntegrationBody(concern: Concern): string {
  return [
    INTEGRATION_NOTICE,
    "",
    drawModelProse(concern.body),
    "",
    "## 根拠",
    "",
    ...concern.sources.map((number) => `- #${number}`),
  ].join("\n");
}

/**
 * 関心が、投稿してはいけない秘密らしい形を含むか。
 *
 * @remarks
 * 投稿する形にした本文も見ます。前後に文が付くと、モデルの文だけでは当たらない形が現れるためです。
 *
 * @param concern - 投稿する前の関心
 * @returns 題か本文に秘密らしい形があれば true
 */
export function holdsSecret(concern: Concern): boolean {
  return [concern.title, concern.body, renderIntegrationBody(concern)].some(looksSecret);
}

/**
 * 畳んだ大元へ残すコメント。
 *
 * @remarks
 * 畳み先は 1 つとは限りません。**1 つの窓が別々の関心を同時に含むことは普通にあり**、そのとき
 * 複数の関心から根拠として参照されます。1 つだけ書くと、残りの関心へ辿れなくなります。
 *
 * @param integrationIssues - 畳み先の issue 番号
 * @returns 畳み先をすべて挙げたコメントの本文
 */
export function renderRollupComment(integrationIssues: readonly number[]): string {
  const refs = issueRefs(integrationIssues);

  return `週次の統合で ${refs} へ畳んだ。この所見はそちらで扱う。`;
}

/** 畳んだ先のある大元。鍵は大元の番号、値は畳み先の issue 番号。 */
type RollupDestinations = {
  /** 閉じてよい大元。 */
  readonly closable: ReadonlyMap<number, readonly number[]>;
  /** issue にならなかった関心の根拠でもあるため、開いたままにする大元。 */
  readonly kept: ReadonlyMap<number, readonly number[]>;
};

/**
 * どの大元が、どの関心へ畳まれたかを引けるようにする。
 *
 * @remarks
 * 関心ごとに閉じると、複数の関心が同じ大元を指したとき 2 回目以降が「既に閉じている」に
 * なります。実害はありませんが、**コメントも 1 本ずつ増えて辿り先が散らばる**ので、大元を鍵に
 * 反転させてから 1 回だけ閉じます。
 *
 * @param created - 作った関心の issue と、その根拠の番号
 * @param held - issue にならなかった関心の根拠の番号。閉じると根拠を失う
 * @returns 閉じてよい大元と、開いたままにする大元の、畳み先への対応
 */
export function rollupDestinations(
  created: readonly { readonly issue: number; readonly sources: readonly number[] }[],
  held: readonly number[],
): RollupDestinations {
  const bySource = new Map<number, number[]>();

  for (const concern of created) {
    for (const source of concern.sources) {
      bySource.set(source, [...(bySource.get(source) ?? []), concern.issue]);
    }
  }

  const entries = [...bySource];

  return {
    closable: new Map(entries.filter(([source]) => !held.includes(source))),
    kept: new Map(entries.filter(([source]) => held.includes(source))),
  };
}
