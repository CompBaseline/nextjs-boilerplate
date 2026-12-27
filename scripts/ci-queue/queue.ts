// CI の枠の数え方と、一覧の組み立て。規則は [README](README.md) が持つ。
import { type Github, refusalOf } from "./control.js";
import { appliesTo, contradicts, type HoldRecord, stillStopped } from "./record.js";
import {
  compareText,
  currentRuns,
  isUnfinished,
  type PullRequest,
  type Run,
  runsOf,
  UNTOUCHED_WORKFLOWS,
  workflowName,
} from "./runs.js";
import { lingeringJobs } from "./snapshot.js";

const FEWEST_SLOTS = 3;
const MOST_SLOTS = 5;
/** run が無い PR を最後に並べるための、どの時刻よりも後の値。 */
const NEVER = "9999";
/** 一覧が欠けているかもしれない間。run が作られてからの時間。 */
const UNSETTLED_MS = 120_000;
const WHOLE = /^\d+$/;
const NUMBERS = /^[1-9]\d*(,[1-9]\d*)*$/;

/** 結論ごとの数を出す列。 */
const RESULT_COLUMNS = ["成功", "飛ばし", "失敗", "取り消し", "未了"];

const HEADER = [
  `| PR | head | 実行 | ${RESULT_COLUMNS.join(" | ")} | 停止 | 残り | base |`,
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
];

/** 一覧の 1 行のもと。 */
export type Entry = {
  readonly pull: PullRequest;
  /** この PR だけにつながる run。 */
  readonly runs: readonly Run[];
  /** どの PR のものか決められない run か、止めた記録と食い違う run があるか。 */
  readonly doubtful: boolean;
  /** いまの head を止めた記録。 */
  readonly record: HoldRecord | null;
  /** 取り消しの後も残る job だけが残っている run の ID から、その job の数への表。 */
  readonly lingering: ReadonlyMap<number, number>;
  /** base から遅れているコミットの数。 */
  readonly behind: number;
};

/** 一覧を作るために読む操作。 */
type Reader = Pick<Github, "jobs" | "run" | "runs"> & {
  readonly behind: (pull: PullRequest) => Promise<number>;
};

/**
 * 枠の数を決める。
 *
 * @param workers - worker の数。3 から 5 に丸める
 * @param slots - 枠の数。丸めずに使う
 * @returns 枠の数
 * @throws どちらか 1 つだけが渡されていないとき。0 以上の整数でないとき
 */
export function slotCount(workers: string, slots: string): number {
  if ((workers === "") === (slots === "")) {
    throw new Error("WORKERS か SLOTS の、どちらか 1 つを渡してください");
  }
  if (slots !== "") return whole("SLOTS", slots);

  return Math.min(MOST_SLOTS, Math.max(FEWEST_SLOTS, whole("WORKERS", workers)));
}

/**
 * PR の番号の並びを読む。
 *
 * @param value - カンマ区切りの番号
 * @returns 番号。重なりは除く
 * @throws 番号の並びでないとき
 */
export function pullRequestNumbers(value: string): readonly number[] {
  if (!NUMBERS.test(value))
    throw new Error("PRS に、担当の PR の番号をカンマ区切りで渡してください");

  return [...new Set(value.split(",").map(Number))];
}

/**
 * 担当の PR が、すべて開いていることを確かめる。
 *
 * @param pulls - 担当の PR
 * @returns 同じ PR
 * @throws 開いていない PR があるとき
 */
export function requireOpen(pulls: readonly PullRequest[]): readonly PullRequest[] {
  const closed = pulls.filter((pull) => !pull.open);
  if (closed.length > 0) {
    throw new Error(
      `開いていない PR が PRS にあります: ${closed.map(({ number }) => tagged(number)).join(", ")}`,
    );
  }

  return pulls;
}

/**
 * PR 1 本の CI を読み、一覧の 1 行のもとにする。
 *
 * @remarks
 * GitHub の一覧は run を落とすことがある。止めた記録にあって一覧に無い run は、直接読む。
 *
 * @param reader - 読む操作
 * @param pull - 読む PR
 * @param saved - この PR を止めた記録
 * @returns 一覧の 1 行のもと
 * @throws GitHub の答えを読めないとき
 */
export async function observe(
  reader: Reader,
  pull: PullRequest,
  saved: HoldRecord | null,
): Promise<Entry> {
  const [listed, behind] = await Promise.all([reader.runs(pull.head.sha), reader.behind(pull)]);
  const record = saved !== null && appliesTo(saved, pull) ? saved : null;
  const known = new Set(listed.map(({ id }) => id));
  const unlisted = (record?.runs ?? []).filter(({ id }) => !known.has(id));
  const read = await Promise.all(unlisted.map(({ id }) => reader.run(id, pull.head.sha)));
  const { own, doubtful } = runsOf([...listed, ...read], pull.number);
  const owned = new Set(own.map(({ id }) => id));
  const isMismatched =
    record !== null && (contradicts(own, record) || record.runs.some(({ id }) => !owned.has(id)));

  return {
    pull,
    runs: own,
    doubtful: doubtful || isMismatched,
    record,
    lingering: await lingeringJobs(reader, own),
    behind,
  };
}

/**
 * 担当の PR の表と、枠の空き、止める対象を組み立てる。
 *
 * @param entries - 担当の PR
 * @param slots - 枠の数
 * @param now - いまの時刻（ミリ秒）
 * @returns Markdown
 */
export function renderAssigned(entries: readonly Entry[], slots: number, now: number): string {
  const inOrder = byStart(entries);
  const busy = inOrder.filter((entry) => !entry.doubtful && activeRuns(entry).length > 0);
  const excess = Math.max(0, busy.length - slots);
  const latestFirst = busy.filter(isStoppable).reverse().slice(0, excess);
  const targets = latestFirst.map(({ pull }) => tagged(pull.number)).join(", ");
  const stuck = excess - latestFirst.length;

  const heading = ["## 担当の PR", "", ...table(inOrder, now), ""];
  if (entries.some((entry) => entry.doubtful)) {
    return [
      ...heading,
      `枠 ${slots} / 使用中 ${busy.length} 以上 / 空き 判定不能`,
      "止める対象: 判定不能",
    ].join("\n");
  }

  return [
    ...heading,
    `枠 ${slots} / 使用中 ${busy.length} / 空き ${Math.max(0, slots - busy.length)}`,
    `止める対象: ${targets === "" ? "無し" : targets}`,
    ...(stuck === 0 ? [] : [`超えているが ci-hold で止められない: ${stuck} 本`]),
  ].join("\n");
}

/**
 * 担当でない、開いている PR の表を組み立てる。
 *
 * @param entries - 担当でない PR
 * @param now - いまの時刻（ミリ秒）
 * @returns Markdown
 */
export function renderOthers(entries: readonly Entry[], now: number): string {
  return ["## ほかの開いている PR（枠に数えない）", "", ...table(byStart(entries), now)].join("\n");
}

/**
 * 見出しを付けた表にする。
 *
 * @param entries - 行のもと
 * @param now - いまの時刻（ミリ秒）
 * @returns 表の行
 */
function table(entries: readonly Entry[], now: number): readonly string[] {
  return [...HEADER, ...entries.map((entry) => row(entry, now))];
}

/**
 * PR 1 本の行を作る。
 *
 * @param entry - 行のもと
 * @param now - いまの時刻（ミリ秒）
 * @returns 表の 1 行
 */
function row(entry: Entry, now: number): string {
  const lingering = [...entry.lingering.values()].reduce((sum, jobs) => sum + jobs, 0);
  const cells = [
    tagged(entry.pull.number),
    entry.pull.head.sha.slice(0, 8),
    progress(entry, now),
    ...results(entry),
    stopState(entry),
    entry.doubtful ? "?" : lingering,
    baseState(entry),
  ];

  return `| ${cells.join(" | ")} |`;
}

/**
 * 結論ごとの数を数える。
 *
 * @remarks
 * 失敗は、新しい run があっても数え続ける。ラベルで動く workflow は、検査を省いた run も成功で終わるので、
 * 新しい成功は、前の失敗が直ったことを示さない。止めて、まだ再開していない run も同じ理由で数え続ける。
 *
 * @param entry - 行のもと
 * @returns 「成功」から「未了」までの列の値。言い切れないときは数を出さない
 */
function results(entry: Entry): readonly string[] {
  if (entry.doubtful) return RESULT_COLUMNS.map(() => "?");
  if (entry.runs.length === 0) return RESULT_COLUMNS.map(() => "-");

  const failed = entry.runs.filter((run) => run.state === "failed");
  const current = currentRuns(entry.runs);
  const stopped = entry.record === null ? [] : stillStopped(entry.runs, entry.record);
  const cancelled = entry.runs.filter(
    (run) => run.state === "cancelled" && (current.includes(run) || stopped.includes(run)),
  );
  const broken = new Set([...failed, ...cancelled].map((run) => run.workflow));
  const sound = current.filter((run) => !broken.has(run.workflow));

  return [
    `${sound.filter((run) => run.state === "passed").length}`,
    `${sound.filter((run) => run.state === "skipped").length}`,
    named(failed),
    named(cancelled),
    `${entry.runs.filter(isUnfinished).length}`,
  ];
}

/**
 * run の数と名前。
 *
 * @param runs - 数える run
 * @returns 数。0 でなければ名前も添える
 */
function named(runs: readonly Run[]): string {
  return runs.length === 0 ? "0" : `${runs.length}（${runs.map(workflowName).join(", ")}）`;
}

/**
 * CI がどこまで進んだかを表す。
 *
 * @param entry - 行のもと
 * @param now - いまの時刻（ミリ秒）
 * @returns 「実行」の列の値
 */
function progress(entry: Entry, now: number): string {
  if (entry.doubtful) return "判定不能";
  if (entry.runs.length === 0) return "run 無し";
  const newest = Math.max(...entry.runs.map((run) => Date.parse(run.createdAt)));
  const note = now - newest < UNSETTLED_MS ? "（一覧は未確定）" : "";
  const active = activeRuns(entry);
  if (active.length === 0) return `終了${note}`;

  return `${active.some((run) => run.state === "running") ? "走行" : "待ち"}${note}`;
}

/**
 * 止めた run が、いまも止まっているかを表す。
 *
 * @param entry - 行のもと
 * @returns 「停止」の列の値。言い切れないときは「?」
 */
function stopState(entry: Entry): string {
  if (entry.doubtful) return "?";
  if (entry.record === null) return "無し";
  const stopped = stillStopped(entry.runs, entry.record).filter(
    (run) => run.state === "cancelled" || entry.lingering.has(run.id),
  );
  if (stopped.length === 0) return "無し";
  const attempts = new Map(entry.runs.map((run) => [run.id, run.attempt]));
  if (entry.record.runs.some((run) => (attempts.get(run.id) ?? 0) > run.attempt)) return "一部再開";

  return activeRuns(entry).length > 0 ? "一部停止" : "停止";
}

/**
 * `ci-hold` が受け付ける PR か。
 *
 * @param entry - 見るもの
 * @returns 受け付けるなら true
 */
function isStoppable(entry: Entry): boolean {
  return refusalOf(entry.pull) === null;
}

/**
 * base との関係を表す。
 *
 * @param entry - 行のもと
 * @returns 「base」の列の値
 */
function baseState({ pull, behind }: Entry): string {
  if (pull.mergeability === "conflicting") return "衝突";
  if (pull.mergeability === "undecided") return "判定中";

  return behind > 0 ? `遅れ（${behind}）` : "最新";
}

/**
 * 枠を使っている run を選ぶ。残る job だけの run と、止めない workflow の run は含めない。
 *
 * @param entry - 行のもと
 * @returns 選んだ run
 */
function activeRuns(entry: Entry): readonly Run[] {
  return entry.runs.filter(
    (run) =>
      isUnfinished(run) && !UNTOUCHED_WORKFLOWS.has(run.workflow) && !entry.lingering.has(run.id),
  );
}

/**
 * CI が始まった順に並べる。同時なら PR の番号の順。
 *
 * @param entries - 並べるもの
 * @returns 並べたもの
 */
function byStart(entries: readonly Entry[]): readonly Entry[] {
  return [...entries].sort(
    (a, b) => compareText(startOf(a), startOf(b)) || a.pull.number - b.pull.number,
  );
}

/**
 * CI が始まった時刻。再開しても変わらない。
 *
 * @param entry - 見るもの
 * @returns いちばん早い run の時刻
 */
function startOf(entry: Entry): string {
  return entry.runs.map((run) => run.createdAt).sort()[0] ?? NEVER;
}

/**
 * 0 以上の整数として読む。
 *
 * @param name - 変数の名前
 * @param value - 読む文字列
 * @returns 整数
 * @throws 0 以上の整数でないとき
 */
function whole(name: string, value: string): number {
  if (!WHOLE.test(value)) throw new Error(`${name} は 0 以上の整数で渡してください`);

  return Number(value);
}

/**
 * PR の番号を `#7` の形にする。
 *
 * @param number - 番号
 * @returns 番号の表記
 */
function tagged(number: number): string {
  return `#${number}`;
}
