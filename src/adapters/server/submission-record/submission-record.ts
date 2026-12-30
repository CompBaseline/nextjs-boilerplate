import "server-only";

import { base64url } from "jose";

import { compareText } from "@/model/compare-text";
import type {
  OpenedRecord,
  RecordContent,
  ScreenContext,
  StoppedReply,
  SubmissionStop,
  SubmissionTicket,
  SubmissionView,
} from "@/model/submission-record";
import type { ScreenViewer } from "@/model/viewer";

import { identifyPerson } from "../auth/session";
import { createSubmissionTally } from "../http/submission-tally";
import { openProof, sealProof } from "./completion-proof";
import {
  pairedLabels,
  type RecordJar,
  type RecordSet,
  readRecords,
  type StoredLabels,
  type StoredRecord,
  sizeOf,
  writeRecords,
} from "./record-cookie";
import type {
  EndedRecord,
  RecordChange,
  RecordedContent,
  SentRecord,
  ShownRecord,
  SubmissionOutcome,
  SubmissionRecord,
  Viewer,
} from "./record-state";
import * as state from "./record-state";

/** すべての操作の記録を合わせた上限（バイト）。前段が 1 つのヘッダーに許す 8K から、ほかの Cookie の分を引いた値。 */
const TOTAL_LIMIT = 3_500;
/** 記録 1 件の上限（バイト）。 */
const RECORD_LIMIT = 1_000;
const REF_LENGTH = 22;
const ATTEMPT_BYTES = 6;

/** 記録を取る操作。 */
export type RecordedOperation = {
  /** ほかの操作と重ならない名前。Cookie の名前に入る。 */
  readonly name: string;
  /** 画面が開いた後に、別の画面で成立していたら止めるか。 */
  readonly stopsOutdated: boolean;
  /** 記録した内容を画面へ見せる操作の決まり。省くと見せない。 */
  readonly disclosure?: RecordDisclosure;
};

/** 記録した内容を見せる操作が、送り直す前に内容を確かめる口。 */
export type RecordDisclosure = {
  /** 記録した内容を読めるか。読めなければ送り直さない。 */
  readonly isReadable: (content: RecordContent) => boolean;
  /** 2 つの内容が、同じ物を送るか。違えば送り直さない。 */
  readonly isSame: (recorded: RecordContent, given: RecordContent) => boolean;
};

/** 記録に残す内容と、見せるときだけに使う名前。 */
export type SubmissionContent = RecordedContent & {
  /** 送るときに画面に出ていた名前。送らず、送ってよいかの判断にも使わない。 */
  readonly labels?: RecordContent;
};

/** ログインしていないか、送信を止めた結果。 */
export type SubmissionHalt = { readonly status: "signed-out" } | StoppedReply;

/** 送る前の記録の結果。 */
export type ReservationResult =
  SubmissionHalt | { readonly status: "reserved"; readonly ref: string; readonly attempt: string };

/** 送信の結果。 */
export type SendResult<T> =
  | SubmissionHalt
  | {
      readonly status: "completed";
      readonly value: T;
      readonly ref: string;
      readonly proof: string;
    }
  | {
      readonly status: "failed";
      readonly value: T;
      /** 要求を 1 度でも送ったか。 */
      readonly isSent: boolean;
      /** 成立したかどうかが分からないまま、記録が残っているか。 */
      readonly isOpen: boolean;
      /** 結果の分からない送信を、同じキーで送り直したか。 */
      readonly isResent: boolean;
      readonly view: SubmissionView;
    };

/** 記録した送信を、接続先へ送る手順。 */
export type SendSteps<T> = {
  /** 接続先へ送る。成立の後始末は含めない。 */
  readonly run: (send: RecordedSend, content: RecordContent) => Promise<T>;
  /** 成立の応答から、控えの番号を読む。 */
  readonly receiptOf?: (value: T) => string | null;
};

/** 記録した送信だけが持つ、冪等キーと観測の口。この区画の外では作れない。 */
export type RecordedSend = Observation;

class Observation {
  readonly idempotencyKey: string;
  /** 記録を開いたときに確かめた、画面を開いた人。 */
  readonly viewer: ScreenViewer;
  readonly #tally = createSubmissionTally();
  /** 送る関数へ渡し、試行ごとに分かったことを受け取る。 */
  readonly onAttempt = this.#tally.onAttempt;

  constructor(idempotencyKey: string, viewer: ScreenViewer) {
    this.idempotencyKey = idempotencyKey;
    this.viewer = viewer;
  }

  /** 要求を 1 度でも送ったか。 */
  get isSent(): boolean {
    return this.#tally.conclusion !== "unsent";
  }

  get kind(): SubmissionOutcome["kind"] {
    const { conclusion } = this.#tally;

    return conclusion === "unsent" ? "refused" : conclusion;
  }
}

/**
 * 送る前に、送信を記録する。
 *
 * @remarks
 * 同じキーの記録が残っていれば、送り直しとして扱い、記録にある内容を送る。内容を見せる操作では、記録を読めないか、
 * 渡した内容と違えば止める。
 *
 * @param operation - 操作
 * @param screen - 画面の前提と、送る冪等キー
 * @param recorded - 記録に残す内容
 * @returns 記録した送信を指す値。止めたなら、その理由
 */
export async function reserve(
  operation: RecordedOperation,
  screen: ScreenContext & { readonly key: string },
  recorded: SubmissionContent,
): Promise<ReservationResult> {
  const desk = await openDesk(operation, screen.person);

  return desk.kind === "halted" ? desk.halt : reserveOn(desk, operation, screen, recorded);
}

/**
 * 結果の分からない送信を、同じ冪等キーで送り直すために記録する。
 *
 * @param operation - 操作
 * @param screen - 画面の前提と、画面が見せていた操作
 * @returns 記録した送信を指す値。止めたなら、その理由
 */
export async function reserveResend(
  operation: RecordedOperation,
  screen: ScreenContext & { readonly ref: string },
): Promise<ReservationResult> {
  const desk = await openDesk(operation, screen.person);
  if (desk.kind === "halted") return desk.halt;

  const finish = state.finishOf(desk.records, desk.viewer, screen.ref);
  if (finish !== null) return desk.stopped(finish);
  const view = desk.view(screen.ref);
  if (view.state === "parallel") return desk.stopped("unsettled");
  const sent = state.sentOf(desk.records, desk.viewer, screen.ref);
  if (sent === null || view.state !== "sent") return desk.stopped("record-missing");

  return reserveOn(desk, operation, { ...screen, key: sent.key }, sent);
}

/**
 * 記録した送信を接続先へ送り、結果を記録する。
 *
 * @remarks
 * 記録がブラウザから届いていなければ送らない。送った後に投げられても、分かったことは記録に残す。
 *
 * @typeParam T - 送る手順の結果
 * @param operation - 操作
 * @param ticket - 記録した送信を指す値
 * @param steps - 接続先へ送る手順
 * @returns 送信の結果。止めたなら、その理由
 */
export async function sendRecorded<T>(
  operation: RecordedOperation,
  ticket: SubmissionTicket,
  steps: SendSteps<T>,
): Promise<SendResult<T>> {
  const desk = await openDesk(operation, ticket.person);
  if (desk.kind === "halted") return desk.halt;

  const cleared = state.clear(desk.records, desk.viewer, {
    ...ticket,
    key: "",
    stopsOutdated: operation.stopsOutdated,
  });
  if (cleared.stop !== null) {
    await desk.apply(cleared.change);

    return desk.stopped(cleared.stop);
  }

  const { record } = cleared;
  const send = new Observation(record.key, { kind: "person", reference: record.person });
  let receipt: string | null = null;
  let value: T;
  try {
    value = await steps.run(send, record.content);
    if (send.kind === "completed") receipt = steps.receiptOf?.(value) ?? null;
  } finally {
    await desk.replace(await settlementOf(desk, record, send.kind, receipt));
  }

  if (send.kind === "completed") {
    const { ref, person } = record;

    return {
      status: "completed",
      value,
      ref,
      proof: await sealProof({ operation: operation.name, ref, person, receipt }),
    };
  }

  return {
    status: "failed",
    value,
    isSent: send.isSent,
    isOpen: desk.records.includes(record),
    isResent: record.resent,
    view: desk.view(record.ref),
  };
}

/**
 * 画面が見せていた、結果の分からない操作を終わらせる。
 *
 * @param operation - 操作
 * @param person - 画面を開いた人の照合値
 * @param refs - 画面が見せていた操作
 * @returns 終わらせた後の状態。止めたなら、その理由
 */
export async function endRecord(
  operation: RecordedOperation,
  person: string,
  refs: readonly string[],
): Promise<SubmissionHalt | { readonly status: "ended"; readonly view: SubmissionView }> {
  const desk = await openDesk(operation, person);
  if (desk.kind === "halted") return desk.halt;

  await desk.apply(state.end(desk.records, desk.viewer, refs));

  return { status: "ended", view: desk.view() };
}

/**
 * 画面が成立を見せたことを記録する。成立したと言えなければ、何も変えない。
 *
 * @param notice - 操作の名前と、見せた操作。証拠があれば、証拠が指す操作を使う
 */
export async function acknowledge(notice: {
  readonly operation: string;
  readonly ref: string;
  readonly proof?: string;
}): Promise<void> {
  const signedIn = await identifyPerson();
  if (signedIn.kind !== "identified") return;

  const { reference: person } = signedIn;
  const proof = notice.proof === undefined ? null : await openProof(notice.proof);
  const isProven = proof?.operation === notice.operation && proof.person === person;
  const viewer = { person, now: Date.now() };
  const desk = createDesk({ name: notice.operation }, viewer, await readRecords());

  await desk.apply(
    state.acknowledge(desk.records, viewer, isProven ? proof.ref : notice.ref, isProven),
  );
}

/**
 * 画面に見せる、操作のいまの状態を読む。
 *
 * @param operation - 操作
 * @returns 人の照合値と状態。人を言い切れなければ null
 */
export async function readView(operation: RecordedOperation): Promise<OpenedRecord | null> {
  const signedIn = await identifyPerson();
  if (signedIn.kind !== "identified") return null;

  const viewer = { person: signedIn.reference, now: Date.now() };

  return {
    person: viewer.person,
    view: createDesk(operation, viewer, await readRecords()).view(),
  };
}

/** 1 つの操作の記録と、それを書き換える口。 */
type Desk = {
  readonly kind: "open";
  readonly operation: string;
  readonly viewer: Viewer;
  /** この操作の記録。 */
  readonly records: readonly SubmissionRecord[];
  /** すべての操作の記録と名前。 */
  readonly all: RecordSet;
  readonly view: (preferredRef?: string) => SubmissionView;
  readonly stopped: (stop: SubmissionStop) => SubmissionHalt;
  /** すべての操作の記録と名前を、渡した組に置き直す。 */
  readonly replace: (all: RecordSet) => Promise<void>;
  readonly apply: (change: RecordChange) => Promise<void>;
};

/**
 * 画面を開いた人として続けられないなら、その理由を返す。
 *
 * @param person - 画面を開いた人の照合値
 * @returns 続けられない理由。続けられるなら null
 */
export async function haltFor(person: string): Promise<SubmissionHalt | null> {
  const signedIn = await identifyPerson();
  if (signedIn.kind === "signed-out") return { status: "signed-out" };
  if (signedIn.kind === "unidentified") {
    return { status: "stopped", stop: "person-unidentified", view: null };
  }

  return signedIn.reference === person
    ? null
    : { status: "stopped", stop: "person-changed", view: null };
}

/**
 * 画面を開いた人と、いまの人が同じことを確かめてから、記録を開く。
 *
 * @param operation - 操作
 * @param person - 画面を開いた人の照合値
 * @returns 開いた記録。続けられなければ、その理由
 */
async function openDesk(
  operation: RecordedOperation,
  person: string,
): Promise<Desk | { readonly kind: "halted"; readonly halt: SubmissionHalt }> {
  const halt = await haltFor(person);
  if (halt !== null) return { kind: "halted", halt };

  return createDesk(operation, { person, now: Date.now() }, await readRecords());
}

/**
 * 1 つの操作の記録を、読み書きできる形にする。
 *
 * @param operation - 操作の名前と、内容を見せる決まり
 * @param viewer - 読む人と時刻
 * @param jar - ブラウザから届いた、すべての操作の記録と名前
 * @returns 開いた記録
 */
function createDesk(
  { name: operation, disclosure }: Pick<RecordedOperation, "name" | "disclosure">,
  viewer: Viewer,
  jar: RecordJar,
): Desk {
  let all: RecordSet = jar;
  /**
   * この操作の記録だけを、いまの組から取り出す。
   *
   * @returns この操作の記録
   */
  const ownRecords = () =>
    all.records.filter((stored) => stored.operation === operation).map(({ record }) => record);
  /**
   * 画面に見せる状態を、いまの組から読む。
   *
   * @param preferredRef - 2 つ以上あるときに先に見る操作
   * @returns いまの状態
   */
  const view = (preferredRef?: string): SubmissionView => {
    const records = ownRecords();
    const current = state.viewOf(records, viewer, preferredRef);
    if (current.state !== "sent") return current;

    const sent = state.sentOf(records, viewer, current.ref);
    if (disclosure === undefined || sent === null) return current;

    return {
      ...current,
      disclosed: { content: sent.content, labels: labelsOf(all, operation, sent) },
    };
  };
  /**
   * 記録と名前をブラウザへ書き、いまの組も同じものに替える。
   *
   * @param next - 置き直す、すべての操作の記録と名前
   */
  const replace = async (next: RecordSet) => {
    await writeRecords(jar, next, viewer.now);
    all = next;
  };

  return {
    kind: "open",
    operation,
    viewer,
    get records() {
      return ownRecords();
    },
    get all() {
      return all;
    },
    view,
    stopped: (stop) => ({ status: "stopped", stop, view: view() }),
    replace,
    apply: (change) => replace(changed(all, operation, change)),
  };
}

/**
 * 送信に結び付いた名前を取り出す。
 *
 * @param all - すべての操作の記録と名前
 * @param operation - 操作の名前
 * @param sent - 送信の記録
 * @returns 最初に置いた名前。残っていなければ空
 */
function labelsOf(
  { labels }: RecordSet,
  operation: string,
  { person, ref }: SentRecord,
): RecordContent {
  const [first] = labels
    .filter(
      (entry) => entry.operation === operation && entry.person === person && entry.ref === ref,
    )
    .sort((a, b) => a.at - b.at || compareText(a.attempt, b.attempt));

  return first?.labels ?? [];
}

/**
 * 冪等キーの照合値を求める。
 *
 * @param key - 冪等キー
 * @returns 照合値
 */
async function referenceOf(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));

  return base64url.encode(new Uint8Array(digest)).slice(0, REF_LENGTH);
}

/**
 * 大きさの上限を確かめてから、送る前の記録を置く。
 *
 * @param desk - 開いた記録
 * @param operation - 操作
 * @param screen - 画面の前提と、送る冪等キー
 * @param recorded - 記録に残す内容
 * @returns 記録した送信を指す値。止めたなら、その理由
 */
async function reserveOn(
  desk: Desk,
  operation: RecordedOperation,
  screen: ScreenContext & { readonly key: string },
  recorded: SubmissionContent,
): Promise<ReservationResult> {
  const { key, known } = screen;
  const ref = await referenceOf(key);
  const isGone =
    state.finishOf(desk.records, desk.viewer, ref) === null &&
    state.sentOf(desk.records, desk.viewer, ref) === null;
  if (screen.isResend === true && isGone) return desk.stopped("record-missing");

  const attempt = base64url.encode(crypto.getRandomValues(new Uint8Array(ATTEMPT_BYTES)));
  const reservation = state.reserve(
    desk.records,
    desk.viewer,
    { key, ref, attempt, known, stopsOutdated: operation.stopsOutdated },
    recorded,
  );
  if (reservation.stop !== null) {
    await desk.apply(reservation.change);

    return desk.stopped(reservation.stop);
  }

  const { change } = reservation;
  const [sent] = change.add;
  const mismatch = mismatchOf(operation, sent, recorded.content);
  if (mismatch !== null) return desk.stopped(mismatch);
  if ((await sizeOfRecords(desk.operation, change.add)) > RECORD_LIMIT) {
    return desk.stopped("content-too-long");
  }

  const fitted = await trimToLimit(
    desk,
    changed(desk.all, desk.operation, change, newLabels(desk.operation, sent, recorded.labels)),
    sent,
  );
  if (fitted === null) return desk.stopped("no-room");

  await desk.replace(fitted);

  return { status: "reserved", ref, attempt };
}

/**
 * 送り直しで送る記録を、読めて、渡した内容と同じかを確かめる。
 *
 * @param operation - 操作
 * @param sent - これから送る記録
 * @param given - 渡した内容。記録を選んで送り直すなら、記録の内容
 * @returns 止める理由。送ってよいか、見せない操作か、最初の送信なら null
 */
function mismatchOf(
  { disclosure }: RecordedOperation,
  { content, resent }: SentRecord,
  given: RecordContent,
): SubmissionStop | null {
  if (disclosure === undefined || !resent) return null;
  if (!disclosure.isReadable(content)) return "unsettled";

  return disclosure.isSame(content, given) ? null : "content-changed";
}

/**
 * 最初に記録する送信に、置く名前を組む。
 *
 * @param operation - 操作の名前
 * @param sent - これから送る記録
 * @param labels - 送るときに画面に出ていた名前
 * @returns 置く名前。送り直しか、名前が無ければ空
 */
function newLabels(
  operation: string,
  { at, attempt, person, ref, resent }: SentRecord,
  labels: RecordContent = [],
): readonly StoredLabels[] {
  return resent || labels.length === 0 ? [] : [{ operation, ref, person, attempt, at, labels }];
}

/**
 * 1 つの操作の記録だけの大きさを測る。
 *
 * @param operation - 操作の名前
 * @param records - 測る記録
 * @returns バイト数
 */
function sizeOfRecords(operation: string, records: readonly SubmissionRecord[]): Promise<number> {
  return sizeOf({ records: records.map((record) => ({ operation, record })), labels: [] });
}

/**
 * 合わせた上限を超えるなら、名前を捨てる。
 *
 * @param set - すべての操作の記録と名前
 * @returns 収まればそのまま。超えるなら、名前を除いた組
 */
async function withoutExcessLabels(set: RecordSet): Promise<RecordSet> {
  return (await sizeOf(set)) <= TOTAL_LIMIT ? set : { ...set, labels: [] };
}

/**
 * 記録の組を、合わせた上限に収める。
 *
 * @remarks
 * 最初に名前を捨てる。次にほかの人の記録を消す。数えて断ると、見えない記録のせいで止まり、あることも伝わる。最後に、置き換えた
 * 操作の一覧を、古い記録の、古い分から縮める。
 *
 * @param desk - 開いた記録
 * @param given - 収める組。これから送る記録を含む
 * @param sending - これから送る記録
 * @returns 収めた組。収まらなければ null
 */
async function trimToLimit(
  desk: Desk,
  given: RecordSet,
  sending: SentRecord,
): Promise<RecordSet | null> {
  /**
   * いまも、成立を見せた後も、合わせた上限に収まるか。
   *
   * @param all - すべての操作の記録と名前
   * @returns 収まれば true
   */
  const isWithinLimit = async (all: RecordSet) =>
    (await sizeOf(all)) <= TOTAL_LIMIT &&
    (await sizeOf(afterShown(desk, all, sending))) <= TOTAL_LIMIT;
  const bare: RecordSet = { records: given.records, labels: [] };
  for (const set of [given, bare]) if (await isWithinLimit(set)) return set;

  let candidate = bare.records.filter(({ record }) => record.person === desk.viewer.person);
  while (!(await isWithinLimit({ ...bare, records: candidate }))) {
    const [oldest] = candidate
      .filter((stored): stored is StoredRecord & { record: ShownRecord | EndedRecord } =>
        "replaced" in stored.record ? stored.record.replaced.length > 0 : false,
      )
      .sort((a, b) => a.record.at - b.record.at);
    if (oldest === undefined) return null;

    const { operation, record } = oldest;
    const shortened = { ...record, replaced: record.replaced.slice(0, -1) };
    candidate = candidate.map((stored) =>
      stored === oldest ? { operation, record: shortened } : stored,
    );
  }

  return { ...bare, records: candidate };
}

/**
 * これから送る記録が成立し、画面が見せた後の記録を見積もる。
 *
 * @param desk - 開いた記録
 * @param all - 送る前の記録と名前
 * @param sending - これから送る記録
 * @returns 見せた後の記録と名前
 */
function afterShown({ operation, viewer }: Desk, all: RecordSet, { ref }: SentRecord): RecordSet {
  const own = all.records.filter((stored) => stored.operation === operation);
  const change = state.acknowledge(
    own.map(({ record }) => record),
    viewer,
    ref,
    true,
  );

  return changed(all, operation, change);
}

/**
 * 送信の結果を当てた後の、記録と名前を決める。
 *
 * @remarks
 * 合わせた上限を超えるなら、先に名前を捨てる。控えの番号は、それでも上限を超えるなら落とす。成立したことを書けないまま、送った記録を消さない。
 *
 * @param desk - 開いた記録
 * @param record - 送った送信の記録
 * @param kind - 送信の結果
 * @param receipt - 控えの番号
 * @returns 置き直す記録と名前
 */
async function settlementOf(
  desk: Desk,
  record: SentRecord,
  kind: SubmissionOutcome["kind"],
  receipt: string | null,
): Promise<RecordSet> {
  const { all, operation } = desk;
  if (kind !== "completed") return changed(all, operation, state.settle(record, { kind }));

  const change = state.settle(record, { kind, receipt });
  const settled = await withoutExcessLabels(changed(all, operation, change));
  const isWithinLimit =
    (await sizeOfRecords(operation, change.add)) <= RECORD_LIMIT &&
    (await sizeOf(settled)) <= TOTAL_LIMIT;

  return isWithinLimit
    ? settled
    : changed(
        { ...all, labels: settled.labels },
        operation,
        state.settle(record, { kind, receipt: null }),
      );
}

/**
 * すべての操作の記録に、1 つの操作への変更を当て、対の記録が無くなった名前を除く。
 *
 * @param all - すべての操作の記録と名前
 * @param operation - 変える操作の名前
 * @param change - 変更
 * @param labels - 足す名前
 * @returns 変えた後の記録と名前
 */
function changed(
  all: RecordSet,
  operation: string,
  { add, remove }: RecordChange,
  labels: readonly StoredLabels[] = [],
): RecordSet {
  const removed = new Set(remove);
  const records: readonly StoredRecord[] = [
    ...all.records.filter(({ record }) => !removed.has(record)),
    ...add.map((record) => ({ operation, record })),
  ];

  return { records, labels: pairedLabels([...all.labels, ...labels], records) };
}
