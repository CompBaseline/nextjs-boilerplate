import { compareText } from "@/model/compare-text";
import type { RecordContent, SubmissionStop, SubmissionView } from "@/model/submission-record";

const HOUR_MS = 3_600_000;
/** 同じキーで送り直してよい時間。接続先がキーを覚えている 24 時間より短くする。 */
export const RESEND_LIMIT_MS = 23 * HOUR_MS;
/** 記録を残す時間。 */
export const RECORD_LIFETIME_MS = 30 * 24 * HOUR_MS;
/** 置き換えた記録の照合値を覚えておく数。 */
const REPLACED_LIMIT = 8;
/** 「見えていた成立」として記録に入れる、照合値の長さ。 */
const SHORT_REF_LENGTH = 8;

type RecordBase = {
  /** キーの照合値。 */
  readonly ref: string;
  /** 人の照合値。 */
  readonly person: string;
  /** 寿命を数え始める時刻（ミリ秒）。 */
  readonly at: number;
};

/** 接続先へ送る前に足す記録。 */
export type SentRecord = RecordBase & {
  readonly kind: "sent";
  /** 何回目の送信かを分ける値。 */
  readonly attempt: string;
  readonly key: string;
  readonly content: RecordContent;
  readonly target: string | null;
  /** 前の送信の結果が分からないまま送り直した回か。 */
  readonly resent: boolean;
  /** この操作を最初に記録したときに見えていた成立。照合値の頭だけを持つ。 */
  readonly seenThen: readonly string[];
};

/** 成立したことの記録。 */
type CompletedRecord = RecordBase & {
  readonly kind: "completed";
  readonly receipt: string | null;
};

/** 成立を画面に見せたことの記録。 */
export type ShownRecord = RecordBase & {
  readonly kind: "shown";
  readonly replaced: readonly string[];
};

/** 結果が分からないまま、本人が終わらせたことの記録。 */
export type EndedRecord = RecordBase & {
  readonly kind: "ended";
  readonly replaced: readonly string[];
};

/** 1 つの操作について残る記録。1 件が 1 つの出来事で、書き直さない。 */
export type SubmissionRecord = SentRecord | CompletedRecord | ShownRecord | EndedRecord;

/** 記録への変更。 */
export type RecordChange = {
  readonly add: readonly SubmissionRecord[];
  readonly remove: readonly SubmissionRecord[];
};

/** 送ろうとしている送信。 */
export type SubmissionRequest = {
  readonly key: string;
  readonly ref: string;
  readonly attempt: string;
  /** 画面が知っている成立の照合値。 */
  readonly known: readonly string[];
  /** 画面が知らない成立があれば止める操作か。 */
  readonly stopsOutdated: boolean;
};

/** 記録を読む人と時刻。 */
export type Viewer = { readonly person: string; readonly now: number };

/** 記録に残す内容。 */
export type RecordedContent = Pick<SentRecord, "content" | "target">;

/** 送信を止めた結果。 */
type Stopped = { readonly stop: SubmissionStop; readonly change: RecordChange };

/** 1 段目の結果。 */
export type Reservation =
  | Stopped
  | {
      readonly stop: null;
      readonly change: RecordChange & { readonly add: readonly [SentRecord] };
    };

/** 2 段目を送ってよいかの判断。 */
export type Clearance = Stopped | { readonly stop: null; readonly record: SentRecord };

/** 送信の結果。拒否は、どの試みも成立し得ないと言い切れるときだけ。 */
export type SubmissionOutcome =
  | { readonly kind: "completed"; readonly receipt: string | null }
  | { readonly kind: "refused" }
  | { readonly kind: "open" };

/** 片付いた操作の、片付き方。 */
export type Finish = Extract<SubmissionStop, "already-completed" | "already-ended">;

const NO_CHANGE: RecordChange = { add: [], remove: [] };

/**
 * 記録が消える時刻を求める。
 *
 * @param record - 記録
 * @returns 時刻（ミリ秒）
 */
export function expiresAt(record: Pick<SubmissionRecord, "at">): number {
  return record.at + RECORD_LIFETIME_MS;
}

/**
 * 記録の組から、いまの状態を読む。
 *
 * @param records - 1 つの操作の記録
 * @param viewer - 読む人と時刻
 * @param preferredRef - 2 つ以上あるときに先に見る操作
 * @returns いまの状態
 */
export function viewOf(
  records: readonly SubmissionRecord[],
  viewer: Viewer,
  preferredRef?: string,
): SubmissionView {
  const reading = read(records, viewer);
  const { marks, unsettled } = reading;
  const completed =
    reading.completed.find(({ ref }) => ref === preferredRef) ?? reading.completed[0];
  if (completed !== undefined) {
    return { state: "completed", ref: completed.ref, receipt: completed.receipt, marks };
  }

  const sent = reading.sent.find(({ ref }) => ref === preferredRef) ?? reading.sent[0];
  if (sent === undefined) return { state: "none", marks };
  if (unsettled.length > 1 || ranBeside(reading, sent)) {
    return { state: "parallel", refs: unsettled, marks };
  }

  return {
    state: "sent",
    ref: sent.ref,
    expired: isExpired(sent, viewer.now),
    target: sent.target,
    marks,
  };
}

/**
 * 結果の分からない操作を送り直すときに使う記録を選ぶ。
 *
 * @param records - 1 つの操作の記録
 * @param viewer - 読む人と時刻
 * @param ref - 送り直す操作
 * @returns 最初に送った回の記録。残っていなければ null
 */
export function sentOf(
  records: readonly SubmissionRecord[],
  viewer: Viewer,
  ref: string,
): SentRecord | null {
  return read(records, viewer).sent.find((record) => record.ref === ref) ?? null;
}

/**
 * 操作が、もう片付いているかを読む。
 *
 * @param records - 1 つの操作の記録
 * @param viewer - 読む人と時刻
 * @param ref - 見る操作
 * @returns 成立したか、終わらせたか。どちらでもなければ null
 */
export function finishOf(
  records: readonly SubmissionRecord[],
  viewer: Viewer,
  ref: string,
): Finish | null {
  return finishIn(read(records, viewer), ref);
}

/**
 * 送る前の記録を足す。前の操作が片付いていなければ止める。
 *
 * @param records - 1 つの操作の記録。ほかの人の分も含める
 * @param viewer - 送る人と時刻
 * @param request - 送ろうとしている送信
 * @param recorded - 記録に残す内容。送り直すときは、最初の内容を使う
 * @returns 足す記録と消す記録。止めたなら、その理由
 */
export function reserve(
  records: readonly SubmissionRecord[],
  viewer: Viewer,
  request: SubmissionRequest,
  recorded: RecordedContent,
): Reservation {
  const reading = read(records, viewer);
  const { ref } = request;
  const finish = finishIn(reading, ref);
  if (finish !== null) return halted(finish);
  if (reading.unsettled.some((other) => other !== ref)) return halted("unsettled");
  if (isOutdated(reading, request)) return halted("outdated");
  const earlier = reading.sent[0];
  if (earlier !== undefined && isExpired(earlier, viewer.now)) return halted("expired");
  if (earlier !== undefined && ranBeside(reading, earlier)) return halted("unsettled");

  const sent: SentRecord = {
    kind: "sent",
    ref,
    attempt: request.attempt,
    key: request.key,
    person: viewer.person,
    at: earlier?.at ?? viewer.now,
    content: earlier?.content ?? recorded.content,
    target: earlier === undefined ? recorded.target : earlier.target,
    resent: earlier !== undefined,
    seenThen: earlier?.seenThen ?? [...reading.shownRefs].map(shortRef),
  };

  return {
    stop: null,
    change: { add: [sent], remove: [...reading.sent, ...leftovers(records, reading, viewer)] },
  };
}

/**
 * 記録がブラウザから届いた送信を、接続先へ送ってよいか決める。
 *
 * @param records - 1 つの操作の記録
 * @param viewer - 送る人と時刻
 * @param request - 送ろうとしている送信
 * @returns 送る送信の記録。止めたなら、その理由と、消す記録
 */
export function clear(
  records: readonly SubmissionRecord[],
  viewer: Viewer,
  request: SubmissionRequest,
): Clearance {
  const reading = read(records, viewer);
  if (reading.completed.some(({ ref }) => ref === request.ref)) return halted("already-completed");
  const sent = reading.sent.find(
    ({ ref, attempt }) => ref === request.ref && attempt === request.attempt,
  );
  if (sent === undefined) return halted("record-missing");

  const withdrawal = sent.resent ? NO_CHANGE : { add: [], remove: [sent] };
  if (reading.unsettled.length > 1) return { stop: "collided", change: withdrawal };
  if (sent.resent && ranBeside(reading, sent)) return halted("unsettled");
  if (isOutdated(reading, request)) return { stop: "outdated", change: withdrawal };
  if (isExpired(sent, viewer.now)) return halted("expired");
  if (ranBeside(reading, sent, request.known)) {
    return { stop: "collided-with-completed", change: withdrawal };
  }

  return { stop: null, record: sent };
}

/**
 * 送信の結果を記録へ写す。
 *
 * @remarks
 * 拒否で消すのは、最初の回の、自分の記録だけ。送り直した回が拒まれても、前の回が成立していることがある。
 *
 * @param sent - 送った送信の記録
 * @param outcome - 送信の結果
 * @returns 足す記録と消す記録
 */
export function settle(sent: SentRecord, outcome: SubmissionOutcome): RecordChange {
  if (outcome.kind === "completed") {
    const { ref, person, at } = sent;

    return {
      add: [{ kind: "completed", ref, person, at, receipt: outcome.receipt }],
      remove: [sent],
    };
  }

  return outcome.kind === "refused" && !sent.resent ? { add: [], remove: [sent] } : NO_CHANGE;
}

/**
 * 画面が成立を見せたことを記録する。
 *
 * @remarks
 * 並んだほかの「送った」には触れない。知らせが届くまでに送られていることがある。
 *
 * @param records - 1 つの操作の記録。ほかの人の分も含める
 * @param viewer - 見た人と時刻
 * @param ref - 見せた操作
 * @param isProven - 成立したことの証拠が、知らせに付いていたか
 * @returns 足す記録と消す記録。成立したと言えなければ何も変えない
 */
export function acknowledge(
  records: readonly SubmissionRecord[],
  viewer: Viewer,
  ref: string,
  isProven: boolean,
): RecordChange {
  const reading = read(records, viewer);
  const own = reading.mine.filter(
    (record) => (record.kind === "sent" || record.kind === "completed") && record.ref === ref,
  );
  if (reading.shownRefs.has(ref)) return { add: [], remove: own };
  const isCompleted =
    reading.completed.some((record) => record.ref === ref) ||
    (isProven && reading.sent.some((record) => record.ref === ref));
  if (!isCompleted) return NO_CHANGE;

  const newestFirst = [...reading.shown].sort((a, b) => b.at - a.at);
  const others = records.filter(({ kind, person }) => kind === "shown" && person !== viewer.person);

  return {
    add: [
      {
        kind: "shown",
        ref,
        person: viewer.person,
        at: viewer.now,
        replaced: refsOf(newestFirst)
          .filter((other) => other !== ref)
          .slice(0, REPLACED_LIMIT),
      },
    ],
    remove: [...own, ...reading.shown, ...others],
  };
}

/**
 * 結果の分からない操作を、本人の求めで終わらせる。
 *
 * @param records - 1 つの操作の記録
 * @param viewer - 終わらせる人と時刻
 * @param refs - 画面が見せていた操作
 * @returns 足す記録と消す記録。画面が見せていた分が残っていなければ何も変えない
 */
export function end(
  records: readonly SubmissionRecord[],
  viewer: Viewer,
  refs: readonly string[],
): RecordChange {
  const { sent, ended } = read(records, viewer);
  const targets = sent.filter(({ ref }) => refs.includes(ref));
  const [first, ...rest] = refsOf(targets.map(({ ref }) => ({ ref, replaced: [] })));
  if (first === undefined) return NO_CHANGE;

  return {
    add: [
      {
        kind: "ended",
        ref: first,
        person: viewer.person,
        at: Math.max(...[...targets, ...ended].map(({ at }) => at)),
        replaced: [...new Set([...rest, ...refsOf(ended)])].slice(0, REPLACED_LIMIT),
      },
    ],
    remove: [...targets, ...ended],
  };
}

type Reading = {
  readonly mine: readonly SubmissionRecord[];
  readonly shown: readonly ShownRecord[];
  readonly ended: readonly EndedRecord[];
  readonly shownRefs: ReadonlySet<string>;
  readonly endedRefs: ReadonlySet<string>;
  /** まだ見せていない成立。最初の時刻の早い順。 */
  readonly completed: readonly CompletedRecord[];
  /** 結果の分からない送信。最初の時刻の早い順。 */
  readonly sent: readonly SentRecord[];
  readonly marks: readonly string[];
  /** 片付いていない操作の照合値。 */
  readonly unsettled: readonly string[];
};

/**
 * 本人の、期限内の記録を種類ごとに分ける。ほかの記録に覆われたものは除く。
 *
 * @param records - 1 つの操作の記録
 * @param viewer - 読む人と時刻
 * @returns 分けた記録
 */
function read(records: readonly SubmissionRecord[], { person, now }: Viewer): Reading {
  const mine = records.filter((record) => record.person === person && now < expiresAt(record));
  const shown = mine.filter((record) => record.kind === "shown");
  const ended = mine.filter((record) => record.kind === "ended");
  const shownRefs = new Set(refsOf(shown));
  const endedRefs = new Set(refsOf(ended));
  const completed = mine
    .filter((record) => record.kind === "completed")
    .filter(({ ref }) => !shownRefs.has(ref))
    .sort((a, b) => a.at - b.at || compareText(a.ref, b.ref));
  const covered = new Set([...shownRefs, ...endedRefs, ...completed.map(({ ref }) => ref)]);
  const sent = mine
    .filter((record) => record.kind === "sent")
    .filter(({ ref }) => !covered.has(ref))
    .sort((a, b) => a.at - b.at || compareText(a.attempt, b.attempt));

  return {
    mine,
    shown,
    ended,
    shownRefs,
    endedRefs,
    completed,
    sent,
    marks: [...shownRefs].sort(compareText),
    unsettled: [...new Set([...completed, ...sent].map(({ ref }) => ref))].sort(compareText),
  };
}

/**
 * 分けた記録から、操作がもう片付いているかを読む。
 *
 * @param reading - 分けた記録
 * @param ref - 見る操作
 * @returns 成立したか、終わらせたか。どちらでもなければ null
 */
function finishIn(reading: Reading, ref: string): Finish | null {
  if (reading.completed.some((record) => record.ref === ref) || reading.shownRefs.has(ref)) {
    return "already-completed";
  }

  return reading.endedRefs.has(ref) ? "already-ended" : null;
}

/**
 * 送信を記録した後に、ほかの操作が成立しているか。
 *
 * @remarks
 * 時刻では比べない。同じ成立の知らせが 2 つ届くと、見せた時刻が変わる。
 *
 * @param reading - 分けた記録
 * @param sent - 送信の記録
 * @param known - 画面が知っている成立
 * @returns 成立していれば true
 */
function ranBeside(reading: Reading, sent: SentRecord, known: readonly string[] = []): boolean {
  return [...reading.shownRefs].some(
    (ref) => ref !== sent.ref && !sent.seenThen.includes(shortRef(ref)) && !known.includes(ref),
  );
}

/**
 * 画面の知らない成立があり、それで止める操作か。
 *
 * @param reading - 分けた記録
 * @param request - 送ろうとしている送信
 * @returns 止めるなら true
 */
function isOutdated(reading: Reading, request: SubmissionRequest): boolean {
  return request.stopsOutdated && reading.marks.some((mark) => !request.known.includes(mark));
}

/**
 * 新しい送信を記録するときに片付ける、残りの記録を選ぶ。
 *
 * @remarks
 * 本人の期限切れは選ばない。ブラウザが落とすので、消すと同じ名前の新しい記録まで消し得る。
 *
 * @param records - 1 つの操作の記録。ほかの人の分も含める
 * @param reading - 本人の分を分けた記録
 * @param viewer - 送る人と時刻
 * @returns 消す記録
 */
function leftovers(
  records: readonly SubmissionRecord[],
  { mine, shownRefs, endedRefs }: Reading,
  { person }: Viewer,
): readonly SubmissionRecord[] {
  const covered = mine.filter(
    ({ kind, ref }) =>
      (kind === "sent" || kind === "completed") && (shownRefs.has(ref) || endedRefs.has(ref)),
  );
  const others = records.filter((record) => record.person !== person && record.kind !== "shown");

  return [...covered, ...others];
}

/**
 * 同じキーで送り直せる時間を過ぎたか。
 *
 * @param sent - 送信の記録
 * @param now - いまの時刻（ミリ秒）
 * @returns 過ぎていれば true
 */
function isExpired(sent: SentRecord, now: number): boolean {
  return now - sent.at >= RESEND_LIMIT_MS;
}

/**
 * 記録と、それが置き換えた記録の照合値を、重なりを除いて並べる。
 *
 * @param records - 並べる記録
 * @returns 照合値
 */
function refsOf(
  records: readonly Pick<ShownRecord | EndedRecord, "ref" | "replaced">[],
): readonly string[] {
  return [...new Set(records.flatMap(({ ref, replaced }) => [ref, ...replaced]))];
}

/**
 * 照合値の頭を取り出す。
 *
 * @param ref - 照合値
 * @returns 頭の部分
 */
function shortRef(ref: string): string {
  return ref.slice(0, SHORT_REF_LENGTH);
}

/**
 * 記録を変えずに止める。
 *
 * @param stop - 止めた理由
 * @returns 止めた結果
 */
function halted(stop: SubmissionStop): Stopped {
  return { stop, change: NO_CHANGE };
}
