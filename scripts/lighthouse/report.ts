import {
  type Budget,
  METRIC_KEYS,
  type Measurement,
  type MetricKey,
  type ObservedPaint,
  type Verdict,
} from "./budget";

/**
 * 判定を PR コメントの本文へ畳む。
 *
 * @remarks
 * 落ちた人が最初に知りたいのは「どの画面の、どの指標が、どれだけ超えたか」です。指標ごとに列を
 * 分けるのは、performance スコア 1 つでは次に何を見ればよいかを答えられないためです。
 */

/** 指標の見出しと、値の書き方。 */
const METRIC_FORMAT: Readonly<Record<MetricKey, { label: string; format: (v: number) => string }>> =
  {
    lcpMs: { label: "LCP", format: (v) => `${(v / 1000).toFixed(2)} s` },
    clsScore: { label: "CLS", format: (v) => v.toFixed(3) },
    tbtMs: { label: "TBT", format: (v) => `${Math.round(v)} ms` },
  };

/**
 * 1 つの指標を「値 / 上限」の形にする。超過していれば印を付ける。
 *
 * @param verdict - 画面 1 つぶんの判定
 * @param key - 指標
 * @returns 表の 1 セル
 */
function cell(verdict: Verdict, key: MetricKey): string {
  const { format } = METRIC_FORMAT[key];
  const subtracted = key === "tbtMs" && verdict.floorTbtMs !== undefined;
  const measured = `${subtracted ? "差 " : ""}${format(verdict.judged[key])}`;
  const limit = format(verdict.limits[key]);
  const over = verdict.over[key];
  const notes = [
    ...(over === undefined ? [] : [`+${format(over)}`]),
    ...(subtracted ? [`実測 ${format(verdict.values[key])}`] : []),
  ];

  return [
    over === undefined ? "" : "❌ ",
    `${measured} / ${limit}`,
    notes.length === 0 ? "" : `（${notes.join("、")}）`,
  ].join("");
}

/**
 * 台ごとの床を 1 行にする。割らなかった実行では空になる。
 *
 * @remarks
 * **落ちた画面と同じ台の床が読めることが要点です。** TBT は runner の速さがそのまま乗数として
 * 効くため、判定では同じ台の床を引きます。引いた値がどの台のものかを、ここへ並べます。
 *
 * @param measurements - 判定の対象を含む、その実行の全計測。
 * @param budget - 宣言。
 * @returns 台ごとの床の 1 行。台が 2 つ未満なら空文字
 */
export function renderFloor(measurements: readonly Measurement[], budget: Budget): string {
  const { screen, tbtMs: declared } = budget.floor;
  const { format } = METRIC_FORMAT.tbtMs;
  // 台の番号と値だけを取り出してから並べる。`shard` を持つものだけを通した配列にしておかないと、
  // 並べ替えが「番号を持たない場合」を書く羽目になり、決して通らない分岐が残る。
  const floors = measurements
    .flatMap((measurement) =>
      measurement.name === screen && measurement.shard !== undefined
        ? [{ shard: measurement.shard, tbtMs: measurement.values.tbtMs }]
        : [],
    )
    .toSorted((left, right) => left.shard - right.shard);

  if (floors.length < 2) {
    return "";
  }

  const cells = floors.map(({ shard, tbtMs }) =>
    tbtMs > declared.limit
      ? `${shard} 台目 ❌ ${format(tbtMs)} / ${format(declared.limit)}`
      : `${shard} 台目 ${format(tbtMs)}`,
  );

  return `台ごとの床（\`${screen}\` の TBT）: ${cells.join(" / ")}`;
}

const UNREADABLE = "取れませんでした";

/** 要素の名前に残してよい文字のほかと、issue の参照や URL になる並び。 */
const UNSAFE_IN_COMMENT = /[^\w .:#>/-]|#(?=\d)|\/(?=\/)/g;

/** 要素の名前を切る長さ。 */
const ELEMENT_LENGTH = 160;

/**
 * 要素の名前を、PR のコメントに載せられる形にする。
 *
 * @remarks
 * 名前は画面の側が決める値で、表は Markdown のまま載ります。コードの表記を閉じる文字、表の区切り、
 * 改行を残すと、表の外へ出られます。長い名前は、対象そのものを指す末尾を残します。
 *
 * @param element - 要素の名前
 * @returns コードの表記で囲んだ名前
 */
function elementCell(element: string): string {
  const safe = element.replace(UNSAFE_IN_COMMENT, "_");
  const short = safe.length > ELEMENT_LENGTH ? `...${safe.slice(-ELEMENT_LENGTH)}` : safe;

  return `\`${short}\``;
}

/**
 * 実測の表に載せる画面かを決める。
 *
 * @param verdict - 判定
 * @returns LCP が超えたか、2 つの描画の時刻が違うか、実測に読めない所があれば true
 */
function isPaintWorthShowing({ over, paint }: Verdict): boolean {
  return (
    over.lcpMs !== undefined || typeof paint?.element !== "string" || paint.fcpMs !== paint.lcpMs
  );
}

/**
 * 実測 1 つを、表のマスに並べる。
 *
 * @param paint - 実測の描画
 * @returns 最初の描画、最大の描画、対象の要素を区切った文字列
 */
function paintCells(paint: ObservedPaint | null): string {
  if (paint === null) {
    return [UNREADABLE, UNREADABLE, UNREADABLE].join(" | ");
  }

  const element = paint.element === null ? UNREADABLE : elementCell(paint.element);

  return [`${Math.round(paint.fcpMs)} ms`, `${Math.round(paint.lcpMs)} ms`, element].join(" | ");
}

/**
 * 実測がどの画面でも取れなかったときの、警告の 1 行を決める。
 *
 * @param verdicts - 判定
 * @returns 警告の文。1 画面でも取れていれば、または画面が無ければ空文字
 */
export function paintWarning(verdicts: readonly Verdict[]): string {
  if (verdicts.length === 0) {
    return "";
  }

  if (verdicts.every(({ paint }) => paint === null)) {
    return "⚠️ 実測の描画を、どの画面でも取れませんでした。Lighthouse の結果の形が変わっていないか、確かめてください。";
  }

  if (verdicts.every(({ paint }) => typeof paint?.element !== "string")) {
    return "⚠️ 最大の描画の要素を、どの画面でも取れませんでした。Lighthouse の結果の形が変わっていないか、確かめてください。";
  }

  return "";
}

/**
 * 実測の描画の表を組み立てる。
 *
 * @param verdicts - 判定。並びはそのまま使う
 * @returns 前の空行から始まる行。載せる画面が無ければ空
 */
function renderPaint(verdicts: readonly Verdict[]): string[] {
  const shown = verdicts.filter(isPaintWorthShowing);

  if (shown.length === 0) {
    return [];
  }

  const warning = paintWarning(verdicts);

  return [
    ...(warning === "" ? [] : ["", warning]),
    "",
    "最初の描画と最大の描画の時刻です。2 つがずれた画面、LCP が上限を超えた画面、実測に読めない所のある画面を載せます。",
    "",
    "| 画面 | 実測の最初の描画 | 実測の最大の描画 | 対象の要素 |",
    "| --- | --- | --- | --- |",
    ...shown.map((verdict) => `| \`${verdict.name}\` | ${paintCells(verdict.paint)} |`),
  ];
}

/**
 * 超過した画面を先に並べた、全画面の表を組み立てる。
 *
 * @param verdicts - 判定。
 * @param runs - 1 画面あたりの試行回数。中央値であることが読み取れるように添える。
 * @param floor - {@link renderFloor} が組んだ 1 行。空なら添えない。
 * @defaultValue `floor` は `""`
 * @returns PR コメントの本文
 *
 * @remarks
 * 全画面を出すのは、超過していない画面の余裕がどれだけ残っているかが、次に重くする判断の
 * 材料になるためです。実測の描画は、理由を読む必要のある画面だけに絞って後ろへ添えます。
 */
export function renderReport(verdicts: readonly Verdict[], runs: number, floor = ""): string {
  const failed = verdicts.filter((verdict) => Object.keys(verdict.over).length > 0);
  const passed = verdicts.filter((verdict) => Object.keys(verdict.over).length === 0);
  const rows = [...failed, ...passed];

  return [
    `${runs} 回ずつ計測した中央値と、その画面へ効いた上限。`,
    "",
    `| 画面 | ${METRIC_KEYS.map((key) => METRIC_FORMAT[key].label).join(" | ")} |`,
    `| --- | ${METRIC_KEYS.map(() => "---").join(" | ")} |`,
    ...rows.map(
      (verdict) =>
        `| \`${verdict.name}\` | ${METRIC_KEYS.map((key) => cell(verdict, key)).join(" | ")} |`,
    ),
    ...(floor === "" ? [] : ["", floor]),
    ...renderPaint(rows),
  ].join("\n");
}
