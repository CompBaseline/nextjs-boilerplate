import type { RecordJar, StoredRecord } from "./record-cookie";
import type { RecordedSend } from "./submission-record";

/** 記録を読み書きする人。`../auth/session` の `identifyPerson` の代わりに返す。 */
export const SIGNED_IN = { kind: "identified", reference: "person" } as const;

const OPERATION = { name: "operation", stopsOutdated: false };
const SCREEN = { person: SIGNED_IN.reference, known: [] };

/**
 * Cookie を使わない、`record-cookie` の代わりを作る。
 *
 * @returns 記録を手元に持つ module の中身
 */
export function recordsInMemory() {
  let records: readonly StoredRecord[] = [];

  return {
    readRecords: (): Promise<RecordJar> => Promise.resolve({ records, unreadable: [] }),
    writeRecords: (_before: RecordJar, after: readonly StoredRecord[]): Promise<void> => {
      records = after;

      return Promise.resolve();
    },
    sizeOf: () => Promise.resolve(0),
  };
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
