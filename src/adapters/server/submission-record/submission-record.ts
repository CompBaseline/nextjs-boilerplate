import "server-only";

import { base64url } from "jose";

import type {
  OpenedRecord,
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
  type RecordJar,
  readRecords,
  type StoredRecord,
  sizeOf,
  writeRecords,
} from "./record-cookie";
import type {
  EndedRecord,
  RecordChange,
  RecordContent,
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
};

/** ログインしていないか、送信を止めた結果。 */
export type SubmissionHalt = { readonly status: "signed-out" } | StoppedReply;

/** 送る前の記録の結果。 */
export type ReservationResult =
  | SubmissionHalt
  | { readonly status: "reserved"; readonly ref: string; readonly attempt: string };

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
 * @param operation - 操作
 * @param screen - 画面の前提と、送る冪等キー
 * @param recorded - 記録に残す内容
 * @returns 記録した送信を指す値。止めたなら、その理由
 */
export async function reserve(
  operation: RecordedOperation,
  screen: ScreenContext & { readonly key: string },
  recorded: RecordedContent,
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
  const sent = desk.records.find(
    (record) =>
      record.kind === "sent" && record.person === screen.person && record.ref === screen.ref,
  );
  if (sent?.kind !== "sent" || view.state !== "sent") return desk.stopped("record-missing");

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
    await desk.apply(await settlementOf(desk, record, send.kind, receipt));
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
  const desk = createDesk(notice.operation, viewer, await readRecords());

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
    view: createDesk(operation.name, viewer, await readRecords()).view(),
  };
}

/** 1 つの操作の記録と、それを書き換える口。 */
type Desk = {
  readonly kind: "open";
  readonly operation: string;
  readonly viewer: Viewer;
  /** この操作の記録。 */
  readonly records: readonly SubmissionRecord[];
  /** すべての操作の記録。 */
  readonly all: readonly StoredRecord[];
  readonly view: (preferredRef?: string) => SubmissionView;
  readonly stopped: (stop: SubmissionStop) => SubmissionHalt;
  /** すべての操作の記録を、渡した組に置き直す。 */
  readonly replace: (all: readonly StoredRecord[]) => Promise<void>;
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
  { name }: RecordedOperation,
  person: string,
): Promise<Desk | { readonly kind: "halted"; readonly halt: SubmissionHalt }> {
  const halt = await haltFor(person);
  if (halt !== null) return { kind: "halted", halt };

  return createDesk(name, { person, now: Date.now() }, await readRecords());
}

/**
 * 1 つの操作の記録を、読み書きできる形にする。
 *
 * @param operation - 操作の名前
 * @param viewer - 読む人と時刻
 * @param jar - ブラウザから届いた、すべての操作の記録
 * @returns 開いた記録
 */
function createDesk(operation: string, viewer: Viewer, jar: RecordJar): Desk {
  let all = jar.records;
  /**
   * この操作の記録だけを、いまの組から取り出す。
   *
   * @returns この操作の記録
   */
  const ownRecords = () =>
    all.filter((stored) => stored.operation === operation).map(({ record }) => record);
  /**
   * 画面に見せる状態を、いまの組から読む。
   *
   * @param preferredRef - 2 つ以上あるときに先に見る操作
   * @returns いまの状態
   */
  const view = (preferredRef?: string) => state.viewOf(ownRecords(), viewer, preferredRef);
  /**
   * 記録をブラウザへ書き、いまの組も同じものに替える。
   *
   * @param next - 置き直す、すべての操作の記録
   */
  const replace = async (next: readonly StoredRecord[]) => {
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
  recorded: RecordedContent,
): Promise<ReservationResult> {
  const { key, known } = screen;
  const ref = await referenceOf(key);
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

  const { add } = reservation.change;
  const added = add.map((record) => ({ operation: desk.operation, record }));
  if ((await sizeOf(added)) > RECORD_LIMIT) return desk.stopped("content-too-long");

  const fitted = await trimToLimit(
    desk,
    changed(desk.all, desk.operation, reservation.change),
    add,
  );
  if (fitted === null) return desk.stopped("no-room");

  await desk.replace(fitted);

  return { status: "reserved", ref, attempt };
}

/**
 * 記録の組を、合わせた上限に収める。
 *
 * @remarks
 * 先にほかの人の記録を消す。数えて断ると、見えない記録のせいで止まり、あることも伝わる。次に、置き換えた
 * 操作の一覧を、古い記録の、古い分から縮める。
 *
 * @param desk - 開いた記録
 * @param records - 収める記録。これから送る記録を含む
 * @param sending - これから送る記録
 * @returns 収めた記録。収まらなければ null
 */
async function trimToLimit(
  desk: Desk,
  records: readonly StoredRecord[],
  sending: readonly SubmissionRecord[],
): Promise<readonly StoredRecord[] | null> {
  /**
   * いまも、成立を見せた後も、合わせた上限に収まるか。
   *
   * @param all - すべての操作の記録
   * @returns 収まれば true
   */
  const isWithinLimit = async (all: readonly StoredRecord[]) =>
    (await sizeOf(all)) <= TOTAL_LIMIT &&
    (await sizeOf(afterShown(desk, all, sending))) <= TOTAL_LIMIT;
  if (await isWithinLimit(records)) return records;

  let candidate = records.filter(({ record }) => record.person === desk.viewer.person);
  while (!(await isWithinLimit(candidate))) {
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

  return candidate;
}

/**
 * これから送る記録が成立し、画面が見せた後の記録を見積もる。
 *
 * @param desk - 開いた記録
 * @param records - 送る前の記録
 * @param sending - これから送る記録
 * @returns 見せた後の記録
 */
function afterShown(
  { operation, viewer }: Desk,
  records: readonly StoredRecord[],
  sending: readonly SubmissionRecord[],
): readonly StoredRecord[] {
  return sending.reduce<readonly StoredRecord[]>((current, { ref }) => {
    const own = current.filter((stored) => stored.operation === operation);
    const change = state.acknowledge(
      own.map(({ record }) => record),
      viewer,
      ref,
      true,
    );

    return changed(current, operation, change);
  }, records);
}

/**
 * 送信の結果を、記録への変更にする。
 *
 * @remarks
 * 控えの番号は、入れると上限を超えるなら落とす。成立したことを書けないまま、送った記録を消さない。
 *
 * @param desk - 開いた記録
 * @param record - 送った送信の記録
 * @param kind - 送信の結果
 * @param receipt - 控えの番号
 * @returns 記録への変更
 */
async function settlementOf(
  desk: Desk,
  record: SentRecord,
  kind: SubmissionOutcome["kind"],
  receipt: string | null,
): Promise<RecordChange> {
  if (kind !== "completed") return state.settle(record, { kind });

  const change = state.settle(record, { kind, receipt });
  const added = change.add.map((completed) => ({ operation: desk.operation, record: completed }));
  const isWithinLimit =
    (await sizeOf(added)) <= RECORD_LIMIT &&
    (await sizeOf(changed(desk.all, desk.operation, change))) <= TOTAL_LIMIT;

  return isWithinLimit ? change : state.settle(record, { kind, receipt: null });
}

/**
 * すべての操作の記録に、1 つの操作への変更を当てる。
 *
 * @param records - すべての操作の記録
 * @param operation - 変える操作の名前
 * @param change - 変更
 * @returns 変えた後の記録
 */
function changed(
  records: readonly StoredRecord[],
  operation: string,
  { add, remove }: RecordChange,
): readonly StoredRecord[] {
  const removed = new Set(remove);

  return [
    ...records.filter(({ record }) => !removed.has(record)),
    ...add.map((record) => ({ operation, record })),
  ];
}
