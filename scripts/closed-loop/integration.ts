// 複数の窓の所見を関心へ畳む判定。issue の作成と close は
// 入口([weekly/index.ts](weekly/index.ts))が持つ。
//
// **畳み込みの入力は、既にモデルが書いた所見である。**順位付けと測り直しは決定的な集計だけで
// 済んでおり、畳み込みが落ちても週次は成立する。

import { drawModelProse } from "../lib/issue-body.js";
import { looksSecret } from "./candidates.js";
import { issueRefs } from "./format.js";
import type { Observation } from "./observation.js";
import { BODY_SECTIONS, IMPROVEMENT_SECTION } from "./summarize.js";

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

/** 根拠の行らしいもの。決めた形から外れた行も数えるため、行のどこにあっても当てる。 */
const SOURCES_LINE = /(?<![A-Za-z0-9])sources[*_`"\s]*[:：]/i;

/** 見出しらしい行。関心の見出しと読めなくても、別の関心の始まりかもしれない。 */
const HEADING_LINE = /^\s*(?:#(?![\d#])|#{2,})/;

/** 番号だけを並べた根拠の行。ほかの数字を根拠と取り違えないよう、行の全体で確かめる。 */
const SOURCES_NUMBERS = /^[\s\-*_>]*sources[*_]*\s*[:：][*_\s]*#?\d+(?:[\s,、，]+#?\d+)*[\s。.]*$/i;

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
  return sources.filter((source) => {
    const improvement = source.sections[IMPROVEMENT_SECTION];

    return improvement !== undefined && improvement !== "" && !improvement.startsWith("該当なし");
  });
}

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
      const text = target.sections[name];

      if (text === undefined || text === "" || text.startsWith("該当なし")) {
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
    "sources: <根拠にした所見の番号をカンマ区切りで>",
    "<その関心の説明と、取りうる対応。日本語で>",
    "",
    "書き方:",
    "- 見出しは対象（skill / rule / doc / ci / tool）が分かる言い方にする。",
    "- 材料から読み取れないことは書かない。1 件にしか根拠が無い関心も、それはそれで 1 つ。",
    "- 無理にまとめない。関係の無いものを 1 つにすると、どちらにも着手できなくなる。",
  );

  return lines.join("\n");
}

/** モデルの出力から読んだ関心。 */
export type ParsedConcerns = {
  readonly concerns: readonly Concern[];
  /** 根拠を言い切れない所の数。根拠の行が無いか読めない関心、知らない番号を挙げた関心、どの関心のものか分からない根拠の行を数える。 */
  readonly unread: number;
};

/**
 * モデルの出力を関心の一覧として読む。
 *
 * @remarks
 * `sources` を持たない見出しは捨てます。**根拠の無い関心は、後から「なぜこれが挙がったか」を
 * 辿れず、大元を閉じる根拠にもなりません。**既知の番号だけを残すのも同じ理由です。
 *
 * 捨てたものも含めて、根拠を言い切れない所は数えます。何を根拠にしたかが分からないまま、その所見を
 * 閉じないためです。
 *
 * @param output - モデルの出力
 * @param known - 畳む対象として渡した issue の番号
 * @returns 既知の根拠を 1 つ以上持つ関心と、根拠を言い切れない所の数
 */
export function parseConcerns(output: string, known: readonly number[]): ParsedConcerns {
  const valid = new Set(known);
  const concerns: Concern[] = [];
  let title: string | undefined;
  let sources: number[] = [];
  let buffer: string[] = [];
  let readable = true;
  let detached = false;
  let unread = 0;

  /** 読みかけの関心を、根拠が残るときだけ確定させて次へ進む。 */
  const flush = (): void => {
    const body = buffer.join("\n").trim();
    const kept = sources.filter((number) => valid.has(number));

    if (title !== undefined && kept.length > 0) {
      concerns.push({ title, body, sources: kept });
    }

    if (title !== undefined && !(readable && kept.length > 0 && kept.length === sources.length)) {
      unread += 1;
    }

    title = undefined;
    sources = [];
    buffer = [];
    readable = true;
    detached = false;
  };

  for (const raw of output.split("\n")) {
    const line = raw.trimEnd();
    const heading = /^##(?!#)(.*)$/.exec(line)?.[1]?.trim();

    if (heading) {
      flush();
      title = heading;

      continue;
    }

    if (SOURCES_LINE.test(line)) {
      if (title === undefined) {
        unread += 1;

        continue;
      }

      if (detached || !SOURCES_NUMBERS.test(line)) {
        readable = false;

        continue;
      }

      const cited = [...line.matchAll(/\d+/g)].map(([digits]) => Number(digits));
      sources = [...new Set([...sources, ...cited])];

      continue;
    }

    detached ||= HEADING_LINE.test(line);

    if (title !== undefined) {
      buffer.push(line);
    }
  }

  flush();

  return { concerns, unread };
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
    "<!-- 週次の統合が作成した。根拠は下の所見である -->",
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
