import type { RecordedActions, SubmissionSource } from "@/model/submission-record";

import { SCREEN_PERSON } from "@/model/viewer.fixture";
import type { AttemptReport } from "../http/request";
import type { RecordJar, StoredRecord } from "./record-cookie";
import type { RecordedSend } from "./submission-record";

/** 記録を読み書きする人。`../auth/session` の `identifyPerson` の代わりに返す。 */
export const SIGNED_IN = { kind: "identified", reference: SCREEN_PERSON.reference } as const;

const OPERATION = { name: "operation", stopsOutdated: false };
/** 画面が持っている前提。 */
export const SCREEN = { person: SIGNED_IN.reference, known: [] };

let stored: readonly StoredRecord[] = [];

/** 記録をすべて捨てる。 */
export function forgetRecords(): void {
  stored = [];
}

/**
 * Cookie を使わない、`record-cookie` の代わりを作る。
 *
 * @returns 記録を手元に持つ module の中身
 */
export function recordsInMemory() {
  return {
    readRecords: (): Promise<RecordJar> => Promise.resolve({ records: stored, unreadable: [] }),
    writeRecords: (_before: RecordJar, after: readonly StoredRecord[]): Promise<void> => {
      stored = after;

      return Promise.resolve();
    },
    sizeOf: (records: readonly StoredRecord[]) => Promise.resolve(JSON.stringify(records).length),
  };
}

/** {@link recordedReply} が、送信の途中で割り込む口。 */
type Between = { readonly beforeSend?: () => void };

/**
 * 画面と同じ順に、記録してから送る。
 *
 * @param actions - 画面へ渡す Server Action の組
 * @param source - 送信された入力。送り直しなら、前の操作の照合値
 * @param between - 記録と送信の間に走らせるもの
 * @returns 記録で止まったならその返事、送ったなら送信の返事
 */
export async function recordedReply<TState>(
  { reserve, send }: Pick<RecordedActions<TState>, "reserve" | "send">,
  source: SubmissionSource,
  { beforeSend }: Between = {},
) {
  const reserved = await reserve(SCREEN, source);
  if (reserved.status !== "reserved") return reserved;
  beforeSend?.();

  return send(
    { ...SCREEN, ref: reserved.ref, attempt: reserved.attempt },
    source instanceof FormData ? source : null,
  );
}

/**
 * 接続先の代わりを作る。
 *
 * @param outcome - 返す値。`Error` なら投げる
 * @param reports - 記録へ伝える、要求の行方
 * @returns 記録した送信を引数に取る関数
 */
export function answering<T>(outcome: T | Error, ...reports: readonly AttemptReport[]) {
  return (...received: readonly unknown[]): Promise<T> => {
    for (const value of received) {
      if (isRecordedSend(value)) reports.forEach(value.onAttempt);
    }

    return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome);
  };
}

/**
 * 引数が、記録した送信かを見分ける。
 *
 * @param value - 見分ける引数
 * @returns 要求の行方を受け取る関数を持っていれば true
 */
function isRecordedSend(value: unknown): value is Pick<RecordedSend, "onAttempt"> {
  return (
    typeof value === "object" &&
    value !== null &&
    "onAttempt" in value &&
    typeof value.onAttempt === "function"
  );
}

/**
 * 送る関数へ渡す、記録した送信を作る。
 *
 * @remarks
 * 記録した送信は、記録の外では作れない。本物の記録を通して受け取る。
 *
 * @param key - 冪等キー
 * @returns 記録した送信。`kind` で、送った要求の行方を読める
 * @throws 記録できなかったとき
 */
export async function recordedSend(key: string): Promise<RecordedSend> {
  const { reserve, sendRecorded } = await import("./submission-record");
  const reserved = await reserve(OPERATION, { ...SCREEN, key }, { content: [], target: null });
  if (reserved.status !== "reserved") throw new Error("送信を記録できませんでした");
  const result = await sendRecorded(
    OPERATION,
    { ...SCREEN, ref: reserved.ref, attempt: reserved.attempt },
    { run: (send) => Promise.resolve(send) },
  );
  if (result.status !== "failed") throw new Error("記録した送信を受け取れませんでした");

  return result.value;
}
