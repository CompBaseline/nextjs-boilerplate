// テスト実行系の JSON レポートから、失敗だけを取り出して報告の本文へ組む。
//
// **語彙で選り分けない。** 失敗行を文字列で拾う要約器は、分類が語彙に依存するぶん失敗の理由そのものを
// 通過行として捨てうる（[README](../README.md)）。ここが読むのは
// 実行系が自分で分けた出口（vitest の `status` / `failureMessages`、Playwright の `ok` / `error`）なので、
// 選別は実行系が行っている。
//
// **何件のうち何件を出したかを必ず書く。** 出力を見た人が「これで全部か」を判断できないと、部分読みと
// 同じことになる。

import { drawToolOutputInline } from "../lib/issue-body";
import {
  asArray,
  isFailed,
  type JSONResult,
  type JSONSpec,
  type JSONTest,
  parseSpecs,
} from "../lib/playwright-report";
import { type CoverageShortfall, formatCoverageShortfall } from "./coverage-shortfall";

/** 失敗 1 件。どのファイルのどのケースが、何を言って落ちたか。 */
export type Failure = {
  readonly file: string;
  readonly name: string;
  readonly message: string;
};

/** 実行系によらない、報告に要るだけの形。 */
export type Summary = {
  /** 走った総数。母数を書けないと「これで全部か」に答えられない。 */
  readonly total: number;
  readonly failures: readonly Failure[];
  /** テストの失敗以外で実行が落ちたか（カバレッジの閾値割れ、実行系そのもの）。 */
  readonly failedWithoutTestFailure: boolean;
};

/** 実行そのものの結果。JSON レポートには載らない。 */
type RunResult = {
  readonly exitCode: number;
  readonly shortfalls: readonly CoverageShortfall[];
};

/** Vitest の JSON レポートのうち、報告に要る部分だけ。 */
export type VitestReport = {
  readonly numTotalTests?: number;
  readonly success?: boolean;
  readonly testResults?: readonly {
    readonly name?: string;
    readonly status?: string;
    readonly message?: string;
    readonly assertionResults?: readonly {
      readonly fullName?: string;
      readonly status?: string;
      readonly failureMessages?: readonly string[];
    }[];
  }[];
};

/**
 * Playwright のレポートのうち、spec の一覧以外に読むもの。
 *
 * @remarks
 * **spec の辿り方と「落ちた」の判定は [lib/playwright-report](../lib/playwright-report.ts) が持ちます。**
 * 同じ形を読む先例が既にあり（`scripts/vrt` と `scripts/e2e`）、ここで判定を書き直すと先例と
 * 割れます —— spec の `ok` だけで足切りすると **flaky（再試行で通ったが 1 度落ちた）を
 * 取りこぼします**。
 */
export type PlaywrightReport = {
  /** spec の一覧はここでは読まない。`parseSpecs` が持つ。 */
  readonly suites?: unknown;
  readonly errors?: readonly { readonly message?: string }[];
  readonly stats?: {
    readonly expected?: number;
    readonly unexpected?: number;
    readonly flaky?: number;
    readonly skipped?: number;
  };
};

const NO_REASON = "(理由の記録なし)";

/**
 * 端末の色付けだけを外す。
 *
 * @remarks
 * Playwright は `error.message` に SGR のエスケープを埋めたまま JSON へ書きます。端末なら色に
 * なりますが、コメントや issue の本文では `[2m` という字面で出て、失敗の文言に混ざります。
 *
 * **落とすのは制御文字だけで、テストの文言は 1 文字も落としません。**
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: 落とす対象そのものが制御文字である。
const ANSI = /\u001B\[[0-9;]*m/g;

/**
 * 色の制御列を落とす。
 *
 * @param text - 実行系が吐いた文字列
 * @returns SGR のエスケープを除いた文字列
 */
function decolour(text: string): string {
  return text.replace(ANSI, "");
}

/**
 * 1 つの塊に載せる上限。
 *
 * @remarks
 * 失敗 1 件だけで本文を埋めさせないため、{@link BODY_BUDGET} より十分に小さく取ります。切り出しの
 * 大きい表明や、長い call log を持つ 1 件がこれに当たります。
 */
const BLOCK_BUDGET = 8_000;

/**
 * 長すぎる塊を、落とした量を書いた上で切る。
 *
 * @remarks
 * **落としたことと落とした量を本文に残します。** 黙って切ると、読み手には短い失敗と区別が付きません
 * （[README](../README.md)）。全文は artifact のレポートに
 * あります。
 *
 * @param text - 切る対象
 * @param limit - 載せる文字数の上限
 * @returns 上限以内ならそのまま、超えれば先頭と落とした量の注記
 */
function clamp(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n\n... (この文言は ${text.length} 文字あり、先頭 ${limit} 文字だけを載せています。全文は JSON レポートにあります)`;
}

/**
 * 道具が吐いた文字列を、色の制御列を落として 1 行のコードスパンにする。
 *
 * @remarks
 * **見出しとファイル名も素通しにしません。** ケース名（`it` の説明文・story 名）とファイル名は
 * 失敗の文言と同じく**このリポジトリが書いたものではなく**、PR を出した側が決めます。素で
 * `### ${name}` に入れると、`@利用者` の通知と偽の見出し・偽のリンクが CI の名義で公開の面に
 * 載り、取り消せません。
 *
 * @param text - 実行系が吐いた文字列
 * @returns コードスパン
 */
export function codeSpan(text: string): string {
  return drawToolOutputInline(decolour(text));
}

/**
 * 道具が吐いた文字列を、記法として読まれない塊にする。
 *
 * @remarks
 * **フェンスの長さを中身から決めます。** 失敗の文言はこのリポジトリが書いたものではなく、
 * バッククォート 3 つの行を含みうる —— 固定長のフェンスだとそこで閉じ、残りが markdown として
 * 描かれます。本文は issue やコメントへ `authored` として渡るので、閉じ損なうと道具の出力が
 * そのまま記法になります（`scripts/lib/issue-body.ts`）。
 *
 * @param text - 実行系が吐いた文字列
 * @param limit - 塊に載せる文字数の上限
 * @returns 開きのフェンス・本文・閉じのフェンスの 3 行
 */
export function codeBlock(text: string, limit = BLOCK_BUDGET): readonly string[] {
  const plain = clamp(decolour(text), limit);
  const longest = Math.max(0, ...[...plain.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return [`${fence}text`, plain, fence];
}

/** 記録が 1 文字増えたときに、囲みまで含めて増えうる文字数。囲みの記号が続くと、開きと閉じも伸びる。 */
const GROWTH = 3;

/**
 * 記録の終わりの側を塊にする。落ちた理由は終わりに出るので、長ければ先頭を落とし、全体の長さを書く。
 *
 * @param tailLog - 実行の記録
 * @param room - 囲みと注記を含めて使える文字数
 * @param limit - 塊に載せる記録の文字数の上限
 * @returns 塊の行。切ったときは、その旨の文が前に付く。1 文字も入らなければ、その文だけを返す
 */
export function tailBlock(tailLog: string, room: number, limit = room): readonly string[] {
  const plain = decolour(tailLog).trim();
  let kept = Math.max(0, Math.min(room, limit, plain.length));
  let block = tailOf(plain, kept);

  while (kept > 0 && sizeOf(block) > room + 1) {
    kept = Math.max(0, kept - Math.ceil((sizeOf(block) - room - 1) / GROWTH));
    block = tailOf(plain, kept);
  }

  return block;
}

/**
 * 記録の末尾を、決まった文字数だけ塊にする。
 *
 * @param plain - 色の制御列を落とした記録
 * @param kept - 載せる文字数
 * @returns 塊の行。全部を載せないときは、その旨の文が前に付く
 */
function tailOf(plain: string, kept: number): readonly string[] {
  if (plain.length <= kept) return codeBlock(plain, kept);

  const notice = `記録は ${plain.length} 文字あり、末尾の ${kept} 文字だけを載せています。`;

  return kept === 0 ? [notice] : [notice, "", ...codeBlock(plain.slice(-kept), kept)];
}

/**
 * 文の後ろに、記録の末尾を添える。
 *
 * @param lines - 先に置く行
 * @param tailLog - 実行の記録
 * @param budget - 全体の上限
 * @returns 本文
 */
function withTail(lines: readonly string[], tailLog: string, budget: number): string {
  return [...lines, ...tailBlock(tailLog, budget - sizeOf(lines), BLOCK_BUDGET)].join("\n");
}

/**
 * レポートから何が起きたかを決められないときの本文を組む。
 *
 * @param reasons - 決められない理由の行
 * @param tailLog - 実行の記録
 * @param budget - 本文の上限。既定は {@link BODY_BUDGET}
 * @returns 報告の本文
 */
export function formatUndecided(
  reasons: readonly string[],
  tailLog: string,
  budget = BODY_BUDGET,
): string {
  return withTail([...reasons, "末尾のログを添えます。", ""], tailLog, budget);
}

/**
 * カバレッジの不足を述べる節を組む。
 *
 * @param total - 走ったテストの総数
 * @param shortfalls - 足りないファイルの一覧
 * @param budget - 節の文字数の上限。超える分の行は落とし、載せた数を書く
 * @returns 節の行
 */
function describeShortfalls(
  total: number,
  shortfalls: readonly CoverageShortfall[],
  budget: number,
): readonly string[] {
  const leadOf = (shown: number) => {
    const lead =
      `テストは全 ${total} 件が通りましたが、**カバレッジがしきい値に届いていません**。` +
      `足りないのは ${shortfalls.length} ファイルです。`;

    return shown === shortfalls.length
      ? lead
      : `${lead}本文の長さの上限に達したため、以下はそのうち ${shown} ファイルです。`;
  };
  const rows: string[] = [];

  for (const shortfall of shortfalls) {
    const row = formatCoverageShortfall(shortfall, codeSpan);
    if (sizeOf([leadOf(rows.length + 1), "", ...rows, row]) > budget) break;
    rows.push(row);
  }

  return [leadOf(rows.length), "", ...rows];
}

/**
 * Vitest のレポートから失敗を全件取り出す。
 *
 * @remarks
 * ケース単位の失敗（`assertionResults`）に加えて、**ケースへ到達しなかったファイル**（import が落ちた、
 * suite の外で throw した）も拾います。前者だけを見ると、1 件も走らなかったファイルが「失敗 0 件」として
 * 報告されます。
 *
 * @param report - Vitest の JSON レポート
 * @returns 失敗の一覧
 */
export function collectVitestFailures(report: VitestReport): readonly Failure[] {
  const failures: Failure[] = [];

  for (const file of asArray<NonNullable<VitestReport["testResults"]>[number]>(
    report.testResults,
  )) {
    const name = file.name ?? "(不明なファイル)";
    const cases = asArray<NonNullable<typeof file.assertionResults>[number]>(file.assertionResults);

    for (const testCase of cases) {
      if (testCase.status !== "failed") continue;
      failures.push({
        file: name,
        name: testCase.fullName ?? "(不明なケース)",
        message: asArray<string>(testCase.failureMessages).join("\n").trim() || NO_REASON,
      });
    }

    const hasFailedCase = cases.some((testCase) => testCase.status === "failed");
    if (file.status === "failed" && !hasFailedCase) {
      failures.push({
        file: name,
        name: "(ケースへ到達せず)",
        message: (file.message ?? "").trim() || NO_REASON,
      });
    }
  }

  return failures;
}

/**
 * Playwright のレポートから失敗を全件取り出す。
 *
 * @remarks
 * **落ちたかの判定は `isFailed` に委ねます** —— `unexpected` と `flaky` の 2 つが落ちた側で、
 * spec の `ok` で見ると flaky が通ったことになります。spec の外で落ちたもの（config の読み込み
 * 失敗など）は `errors` が持つので、そちらも足します。
 *
 * @param specs - レポートから取り出した spec
 * @param report - Playwright の JSON レポート
 * @returns 失敗の一覧
 */
export function collectPlaywrightFailures(
  specs: readonly JSONSpec[],
  report: PlaywrightReport,
): readonly Failure[] {
  const failures: Failure[] = [];

  for (const spec of specs) {
    for (const test of asArray<JSONTest>(spec.tests)) {
      if (!isFailed(test)) continue;

      const messages = asArray<JSONResult>(test.results)
        .flatMap((result) => [
          typeof (result.error as { message?: unknown })?.message === "string"
            ? String((result.error as { message: string }).message)
            : "",
          ...asArray<{ message?: unknown }>(result.errors).map((error) =>
            typeof error.message === "string" ? error.message : "",
          ),
        ])
        .filter(Boolean);

      failures.push({
        file: typeof spec.file === "string" ? spec.file : "(不明なファイル)",
        name: typeof spec.title === "string" ? spec.title : "(不明なケース)",
        message: [...new Set(messages)].join("\n").trim() || NO_REASON,
      });
    }
  }

  // **配列でない値を反復させない。** 文字列を渡されると 1 文字につき 1 件の偽の失敗を組む。
  for (const error of asArray<{ message?: string }>(report.errors)) {
    failures.push({
      file: "(spec の外)",
      name: "(実行系の失敗)",
      message: (error.message ?? "").trim() || NO_REASON,
    });
  }

  return failures;
}

/**
 * どちらの実行系のレポートかを見分けて、共通の形へ均す。
 *
 * @remarks
 * 見分けは**その実行系にしか無いキーの有無**で行い、内容の語彙は読みません。どちらでもないものは
 * `undefined` を返し、呼び出し側が「判定できない」と報告します —— 0 件の成功へ倒しません。
 *
 * **母数は実際に報告する失敗を下回らせません。** ケースへ到達せずに落ちたファイルは
 * `numTotalTests` に寄与しないので、素で書くと「全 0 件中 2 件が失敗」という自分に矛盾した
 * 見出しになります。
 *
 * @param raw - JSON レポートの中身そのもの
 * @returns 母数と失敗の一覧。どちらの実行系か見分けられなければ undefined
 */
export function summarise(raw: string): Summary | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;

  if ("testResults" in parsed) {
    const vitest = parsed as VitestReport;
    const failures = collectVitestFailures(vitest);
    return {
      total: Math.max(vitest.numTotalTests ?? 0, failures.length),
      failures,
      failedWithoutTestFailure: failures.length === 0 && vitest.success === false,
    };
  }

  if ("stats" in parsed || "suites" in parsed) {
    const playwright = parsed as PlaywrightReport;
    const stats = playwright.stats ?? {};
    const total =
      (stats.expected ?? 0) + (stats.unexpected ?? 0) + (stats.flaky ?? 0) + (stats.skipped ?? 0);
    const failures = collectPlaywrightFailures(parseSpecs(raw), playwright);
    return {
      total: Math.max(total, failures.length),
      failures,
      failedWithoutTestFailure: failures.length === 0 && (stats.unexpected ?? 0) > 0,
    };
  }

  return undefined;
}

/**
 * 本文の長さの上限。
 *
 * @remarks
 * 載せる先の上限より内側に置きます。PR コメントは 45,000 字で切り、issue の本文は GitHub 自体が
 * 65,536 字で拒む —— **後者は切られるのではなく issue が立ちません**。切る側に任せると、フェンスの
 * 途中で切れて残りが記法として描かれもします。
 *
 * 全 story が一度に落ちる形は実在するので（[docs/design/vrt.md](../../docs/design/vrt.md) の
 * "Limitations"）、上限が無ければ本文は際限なく伸びます。
 */
export const BODY_BUDGET = 40_000;

/** 本文の上限のうち、載せきれない失敗の名前に残しておく割合。 */
const NAMES_SHARE = 0.2;

/** 失敗 1 件の、本文での 2 通りの書き方。 */
type Entry = {
  /** 見出しとファイル名と文言の節。 */
  readonly section: string;
  /** 名前だけの、一覧の 1 行。 */
  readonly row: string;
};

/**
 * 失敗 1 件を、節と名前だけの行の両方に書く。
 *
 * @param failure - 失敗 1 件
 * @returns 2 通りの書き方
 */
function toEntry({ file, name, message }: Failure): Entry {
  return {
    section: [`### ${codeSpan(name)}`, "", codeSpan(file), "", ...codeBlock(message), ""].join(
      "\n",
    ),
    row: `- ${codeSpan(name)}`,
  };
}

/** 一覧にした行が占める文字数。行ごとの改行を含む。 */
const sizeOf = (rows: readonly string[]) => rows.reduce((sum, row) => sum + row.length + 1, 0);

/**
 * 失敗の件数と、そのうち何件を節で載せたかを述べる。
 *
 * @param total - 走ったテストの総数
 * @param failed - 失敗の総数
 * @param shown - 節として載せた件数
 * @returns 先頭の文
 */
function describeCount(total: number, failed: number, shown: number): string {
  const head = `全 ${total} 件中 **${failed} 件が失敗**しました。`;

  return shown === failed
    ? `${head}以下がその全件です。`
    : `${head}本文の長さの上限に達したため、**以下はそのうち ${shown} 件**です。` +
        `残る ${failed - shown} 件は JSON レポート（artifact）に入っています。`;
}

/**
 * 節として載せきれなかった失敗の名前を並べる。
 *
 * @param entries - 載せきれなかった失敗
 * @param room - 書き出しより後ろに使える文字数。名前の途中では切らず、入らない分は件数を書く
 * @returns 一覧の行
 */
function listNames(entries: readonly Entry[], room: number): readonly string[] {
  const all = entries.map(({ row }) => row);
  const header = namesHeader(entries.length);
  if (sizeOf(all) <= room) return [...header, ...all];

  const rows: string[] = [];
  let used = sizeOf([restRow(all.length)]);

  for (const row of all) {
    used += row.length + 1;
    if (used > room) break;
    rows.push(row);
  }

  return [...header, ...rows, restRow(all.length - rows.length)];
}

/** 名前の一覧の書き出し。 */
const namesHeader = (count: number) => [`載せきれなかった ${count} 件の名前:`, ""];

/** 名前も載せきれなかった分の行。 */
const restRow = (count: number) => `- ほか ${count} 件`;

/**
 * 失敗の一覧を、上限の内側で組む。
 *
 * @remarks
 * 節の数は、名前の一覧の場所を残したまま収まる、いちばん多い数にします。最初の 1 件も収まらなければ、
 * 名前の側へ回します。
 *
 * @param total - 走ったテストの総数
 * @param entries - 失敗の全件
 * @param budget - 本文の上限
 * @returns 本文
 */
function describeFailures(total: number, entries: readonly Entry[], budget: number): string {
  const failed = entries.length;
  const sections = entries.map(({ section }) => section);
  const whole = [describeCount(total, failed, failed), "", ...sections].join("\n").trimEnd();
  if (whole.length <= budget) return whole;

  // 終わりの行には改行が付かないので、1 文字多く使える。
  const roomAfter = (count: number) =>
    budget +
    1 -
    sizeOf([
      describeCount(total, failed, count),
      "",
      ...sections.slice(0, count),
      ...namesHeader(failed - count),
    ]);

  let shown = failed - 1;
  let names = sizeOf(entries.slice(shown).map(({ row }) => row));

  for (const { row } of entries.slice(0, -1).toReversed()) {
    if (roomAfter(shown) >= Math.min(names, budget * NAMES_SHARE)) break;
    shown -= 1;
    names += row.length + 1;
  }

  return [
    describeCount(total, failed, shown),
    "",
    ...sections.slice(0, shown),
    ...listNames(entries.slice(shown), roomAfter(shown)),
  ].join("\n");
}

/** 成功して、カバレッジの不足も無い実行。 */
const SUCCEEDED: RunResult = { exitCode: 0, shortfalls: [] };

/**
 * 報告の本文を組む。
 *
 * @remarks
 * **テストが 1 件も落ちていないのに実行が失敗しているときは、原因がテストではありません。** カバレッジが
 * 足りなければ足りない所を述べ、無ければ、理由が分からないと述べます。どちらも、記録の末尾を添えます。
 * 分岐は構造化された値だけで決まり、ログの語彙を読みません。
 *
 * **上限に達したら、落とした件数と残りの在処を本文へ書きます。** 黙って行を落とすのが
 * [README](../README.md) の禁じる濾過であって、長さに
 * 上限があること自体ではありません。母数と失敗の総数は必ず先頭に出るので、載せた件数がその一部で
 * あることは本文だけで分かります。
 *
 * @param summary - 均したレポート
 * @param tailLog - 判定を持つ末尾のログ
 * @param budget - 本文の上限。既定は {@link BODY_BUDGET}
 * @param run - 実行の終了コードと、カバレッジの不足。既定は、成功して不足の無い実行
 * @returns 報告の本文
 */
export function formatReport(
  summary: Summary,
  tailLog: string,
  budget = BODY_BUDGET,
  run = SUCCEEDED,
): string {
  const { total, failures } = summary;

  if (failures.length === 0 && !summary.failedWithoutTestFailure && run.exitCode === 0) {
    return `全 ${total} 件のテストが通りました。`;
  }

  if (failures.length === 0 && run.shortfalls.length > 0) {
    return withTail(
      [
        ...describeShortfalls(
          total,
          run.shortfalls,
          budget - Math.min(BLOCK_BUDGET, Math.floor(budget / 2)),
        ),
        "",
        "記録の末尾も添えます。",
        "",
      ],
      tailLog,
      budget,
    );
  }

  if (failures.length === 0) {
    return withTail(
      [
        `テストは全 ${total} 件が通りましたが、**実行はテスト以外の理由で失敗しています**。`,
        "その理由は、この報告からは分かりません。記録の末尾を添えます。",
        "",
      ],
      tailLog,
      budget,
    );
  }

  return describeFailures(total, failures.map(toEntry), budget);
}
