// 複数の窓の所見を関心へ畳む判定。issue の作成と close は
// 入口([weekly/index.ts](weekly/index.ts))が持つ。
//
// **畳み込みの入力は、既にモデルが書いた所見である。**順位付けと測り直しは決定的な集計だけで
// 済んでおり、畳み込みが落ちても週次は成立する。

import { z } from "zod";

import { redirectThreadLinks, THREAD_SHORTHAND } from "../lib/issue-body.js";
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

/** モデルに守らせる答えの形。 */
const ANSWER = z.strictObject({
  concerns: z
    .array(
      z.strictObject({
        title: z.string(),
        sources: z.array(z.int()).min(1),
        body: z.string(),
      }),
    )
    .min(1),
});

/** 答えの形を、モデルの CLI へ渡す JSON Schema で書いたもの。 */
export const ANSWER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["concerns"],
  properties: {
    concerns: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "sources", "body"],
        properties: {
          title: { type: "string" },
          sources: { type: "array", minItems: 1, items: { type: "integer" } },
          body: { type: "string" },
        },
      },
    },
  },
} as const;

/** 成功を言い切っている、モデルの CLI の結果。 */
const RESULT = z.object({
  type: z.literal("result"),
  subtype: z.literal("success"),
  is_error: z.literal(false),
  structured_output: ANSWER,
});

/** GitHub が受け取る題の長さの上限。 */
const TITLE_CHARS = 256;

/** 改行とタブのほかの制御文字。 */
const CONTROL = /[^\P{Cc}\n\r\t]/u;

/** 所見の issue の題の始まり。 */
const RESERVED_TITLE = /^\[feedback\]/;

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

/** 畳んだ先の issue で、根拠の一覧を始める見出し。 */
const SOURCES_HEADING = "## 根拠";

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
    "関心の一覧を、指定された JSON の形で返してください。関心の数は決めうちせず、材料から素直に切れる数にします。",
    "",
    "- title: 関心を一行で言い表した見出し。対象（skill / rule / doc / ci / tool）が分かる言い方にする。ほかの関心と同じ題にしない。",
    "- sources: 根拠にした所見の番号。上に挙げた番号だけを使う。",
    "- body: その関心の説明と、取りうる対応。日本語で、書式の無い文として書く。改行は使ってよい。Markdown の記号は、記号のまま表示される。",
    "",
    "書き方:",
    "- 材料から読み取れないことは書かない。1 件にしか根拠が無い関心も、それはそれで 1 つ。",
    "- 無理にまとめない。関係の無いものを 1 つにすると、どちらにも着手できなくなる。",
  );

  return lines.join("\n");
}

/**
 * 読み手に見えない文字を外し、書き方の違いをそろえる。
 *
 * @param text - 題か説明
 * @returns 見える文字だけの、比べられる形
 */
function visibleText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 関心が、起票できて、読んで分かる題と説明を持つか。
 *
 * @param concern - モデルが切り出した関心
 * @returns 題が長すぎず 1 行で、所見の題と紛れず、題と説明の両方に中身があれば true
 */
function isReadable({ title, body }: Concern): boolean {
  const [head, text] = [visibleText(title), visibleText(body)];

  return (
    !/\p{Cc}/u.test(title) &&
    [...title].length <= TITLE_CHARS &&
    !CONTROL.test(body) &&
    !RESERVED_TITLE.test(head) &&
    [head, text].every((part) => /[\p{L}\p{N}]/u.test(part)) &&
    findingIn(text) !== undefined
  );
}

/**
 * モデルの CLI の結果を、関心の一覧として読む。
 *
 * @remarks
 * 答えの全体を確かめられたときだけ読みます。読めた関心だけを返すと、残りを読み直した回に同じ関心が
 * もう一度作られます。
 *
 * CLI が書き出した JSON の書式は信頼し、中の文と番号は信頼しません。
 *
 * @param output - モデルの CLI の標準出力
 * @param known - 畳む対象として渡した issue の番号
 * @returns 関心の一覧。1 つでも確かめられなければ undefined
 */
export function parseConcerns(
  output: string,
  known: readonly number[],
): readonly Concern[] | undefined {
  let concerns: readonly Concern[];

  try {
    concerns = RESULT.parse(JSON.parse(output)).structured_output.concerns;
  } catch {
    return undefined;
  }

  const numbers = new Set(known);
  const titles = new Set(concerns.map(({ title }) => visibleText(title).toLowerCase()));
  const sound =
    titles.size === concerns.length &&
    concerns.every(
      (concern) => isReadable(concern) && concern.sources.every((number) => numbers.has(number)),
    );

  return sound
    ? concerns.map((concern) => ({ ...concern, sources: [...new Set(concern.sources)] }))
    : undefined;
}

/** 通知になる名前か、ほかのスレッドを指す短縮形。続けて書かれた語まで含める。 */
const REFERENCE = new RegExp(
  `((?<!\\w)@[A-Za-z\\d](?:[\\w@./#-]*\\w)?|${THREAD_SHORTHAND.source})`,
);

/** Markdown が記法として読みうる記号。同じリポジトリの番号への参照と、語の中のハイフンは残す。 */
const MARKUP = /(?!#\d|(?<=\w)-\w)[!-/:-@[-`{-~]/g;

/**
 * モデルの文を、書いたとおりに見える形にする。
 *
 * @remarks
 * 記法として読ませると、説明の書き方しだいで、後に続く根拠が隠れたり、中身の無い説明に見えたりします。
 *
 * @param text - 説明
 * @returns 記号を打ち消し、通知と、ほかのスレッドへの逆参照を起こさない形
 */
function drawPlainText(text: string): string {
  return redirectThreadLinks(text)
    .split(/\r\n?|\n/)
    .map((line) =>
      line
        .trim()
        .split(REFERENCE)
        .map((part, at) => (at % 2 === 1 ? `\`${part}\`` : part.replace(MARKUP, "\\$&")))
        .join(""),
    )
    .join("\n")
    .trim();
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
    drawPlainText(concern.body),
    "",
    SOURCES_HEADING,
    "",
    ...concern.sources.map((number) => `- #${number}`),
  ].join("\n");
}

/**
 * 既に畳まれた大元と、その畳み先を集める。
 *
 * @param issues - 統合のラベルが付いた issue。統合の目印で始まらない本文は数えない
 * @returns 大元の番号から、根拠に挙げている issue の番号への対応
 */
export function foldedSources(
  issues: Iterable<{ readonly number: number; readonly body: string }>,
): ReadonlyMap<number, readonly number[]> {
  const folded = new Map<number, Set<number>>();

  for (const { number, body } of issues) {
    if (!body.startsWith(INTEGRATION_NOTICE)) continue;

    const lines = body.split(/\r?\n/);
    const cited = lines.slice(lines.lastIndexOf(SOURCES_HEADING) + 1);

    for (const source of cited.flatMap((line) => /^- #(\d+)$/.exec(line)?.[1] ?? [])) {
      const destinations = folded.get(Number(source)) ?? new Set();
      folded.set(Number(source), destinations.add(number));
    }
  }

  return new Map([...folded].map(([source, destinations]) => [source, [...destinations]]));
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
