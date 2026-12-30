import "server-only";

import { EncryptJWT, jwtDecrypt } from "jose";
import { cookies } from "next/headers";
import { z } from "zod";

import { getAuthConfig } from "@/config/auth/auth.server";
import type { RecordContent } from "@/model/submission-record";

import { deriveSealKey, SEAL_HEADER } from "../auth/seal-key";
import { baseCookieOptions } from "../auth/session-cookie";
import { expiresAt, type SubmissionRecord } from "./record-state";

const PREFIX = "submission";
/** 名前に入れる、照合値の長さ。 */
const NAME_REF_LENGTH = 12;
/** `Cookie` ヘッダーで、1 件ごとに足される `=` と `; ` の大きさ。 */
const SEPARATORS_SIZE = 3;

/** 操作の名前と、その記録 1 件。 */
export type StoredRecord = { readonly operation: string; readonly record: SubmissionRecord };

/** 送るときに画面に出ていた名前と、それを使う送信。記録とは別に置く。 */
export type StoredLabels = {
  readonly operation: string;
  /** キーの照合値。 */
  readonly ref: string;
  /** 人の照合値。 */
  readonly person: string;
  /** 最初に記録した回を分ける値。 */
  readonly attempt: string;
  /** 記録と同じ、寿命を数え始める時刻（ミリ秒）。 */
  readonly at: number;
  readonly labels: RecordContent;
};

/** すべての操作の記録と名前。 */
export type RecordSet = {
  readonly records: readonly StoredRecord[];
  readonly labels: readonly StoredLabels[];
};

/** ブラウザから届いた記録と名前。 */
export type RecordJar = RecordSet & {
  /** 開けないか、名前と中身が合わないか、対の記録が無い Cookie の名前。 */
  readonly unreadable: readonly string[];
};

const base = { o: z.string(), r: z.string(), p: z.string(), a: z.number() };
const refs = z.array(z.string());
const fields = z.array(z.tuple([z.string(), z.string()]));

const sealedRecordSchema = z.discriminatedUnion("t", [
  z.object({
    ...base,
    t: z.literal("s"),
    i: z.string(),
    k: z.string(),
    c: fields,
    g: z.string().nullable(),
    e: z.boolean(),
    n: refs,
  }),
  z.object({ ...base, t: z.literal("d"), c: z.string().nullable() }),
  z.object({ ...base, t: z.literal("v"), x: refs }),
  z.object({ ...base, t: z.literal("e"), x: refs }),
  z.object({ ...base, t: z.literal("n"), i: z.string(), l: fields }),
]);

type SealedRecord = z.infer<typeof sealedRecordSchema>;

/** Cookie 1 つに入れるもの。 */
type Entry = StoredRecord | StoredLabels;

/**
 * ブラウザから届いた、すべての操作の記録と名前を読む。
 *
 * @returns 読めた記録と名前、読めなかった Cookie の名前
 */
export async function readRecords(): Promise<RecordJar> {
  const sealed = (await cookies()).getAll().filter(({ name }) => name.startsWith(`${PREFIX}_`));
  const opened = await Promise.all(
    sealed.map(async ({ name, value }) => ({ name, entry: await unseal(value) })),
  );
  const records: StoredRecord[] = [];
  const found: StoredLabels[] = [];
  const unreadable: string[] = [];
  for (const { name, entry } of opened) {
    if (entry === null || nameOf(entry) !== name) unreadable.push(name);
    else if ("record" in entry) records.push(entry);
    else found.push(entry);
  }
  const labels = pairedLabels(found, records);
  const orphans = found.filter((entry) => !labels.includes(entry)).map(nameOf);

  return { records, labels, unreadable: [...unreadable, ...orphans] };
}

/**
 * 「送った」記録が残っている送信の名前だけを選ぶ。
 *
 * @param labels - 選ぶ前の名前
 * @param records - すべての操作の記録
 * @returns 対の記録がある名前
 */
export function pairedLabels(
  labels: readonly StoredLabels[],
  records: readonly StoredRecord[],
): readonly StoredLabels[] {
  return labels.filter((entry) =>
    records.some(
      ({ operation, record }) =>
        record.kind === "sent" &&
        operation === entry.operation &&
        record.person === entry.person &&
        record.ref === entry.ref,
    ),
  );
}

/**
 * 記録と名前の組を、ブラウザに置き直す。
 *
 * @remarks
 * 触るのは、増えた物と減った物だけ。返事が届く順が入れ替わっても、ほかの返事が置いた記録を戻さない。
 *
 * @param before - 届いていた組
 * @param after - 残す組
 * @param now - いまの時刻（ミリ秒）
 */
export async function writeRecords(
  before: RecordJar,
  after: RecordSet,
  now: number,
): Promise<void> {
  const store = await cookies();
  const kept = new Set(entriesOf(after).map(nameOf));
  const known = new Set(entriesOf(before).map(bodyOf));
  for (const name of [...before.unreadable, ...entriesOf(before).map(nameOf)]) {
    if (!kept.has(name)) store.delete(name);
  }
  for (const entry of entriesOf(after)) {
    const maxAge = Math.floor((expiresAt(bodyOf(entry)) - now) / 1000);
    if (known.has(bodyOf(entry)) || maxAge <= 0) continue;
    store.set(nameOf(entry), await seal(entry), { ...baseCookieOptions(), maxAge });
  }
}

/**
 * 記録と名前が、`Cookie` ヘッダーで占める大きさを測る。
 *
 * @param set - 測る組
 * @returns バイト数
 */
export async function sizeOf(set: RecordSet): Promise<number> {
  const sizes = await Promise.all(
    entriesOf(set).map(
      async (entry) => nameOf(entry).length + (await seal(entry)).length + SEPARATORS_SIZE,
    ),
  );

  return sizes.reduce((sum, size) => sum + size, 0);
}

/**
 * 組の中身を、Cookie 1 つずつに分けて並べる。
 *
 * @param set - 記録と名前の組
 * @returns Cookie に入れるもの
 */
function entriesOf({ records, labels }: RecordSet): readonly Entry[] {
  return [...records, ...labels];
}

/**
 * 同じものかを見分ける値と、寿命を数え始める時刻を取り出す。
 *
 * @param entry - Cookie に入れるもの
 * @returns 記録なら記録そのもの、名前なら名前そのもの
 */
function bodyOf(entry: Entry): SubmissionRecord | StoredLabels {
  return "record" in entry ? entry.record : entry;
}

/**
 * Cookie の名前を決める。
 *
 * @param entry - Cookie に入れるもの
 * @returns 名前
 */
function nameOf(entry: Entry): string {
  const sealed = pack(entry);
  const name = `${PREFIX}_${sealed.o}_${sealed.t}_${sealed.r.slice(0, NAME_REF_LENGTH)}`;

  return "i" in sealed ? `${name}_${sealed.i}` : name;
}

/**
 * Cookie に入れるものを封緘する。
 *
 * @param entry - 記録か名前
 * @returns 封緘した文字列
 */
async function seal(entry: Entry): Promise<string> {
  return new EncryptJWT(pack(entry)).setProtectedHeader(SEAL_HEADER).encrypt(await sealKey());
}

/**
 * 封緘した記録か名前を開ける。
 *
 * @param sealed - 封緘した文字列
 * @returns 記録か名前。開けないか、形が違えば null
 */
async function unseal(sealed: string): Promise<Entry | null> {
  try {
    const { payload } = await jwtDecrypt(sealed, await sealKey());

    return unpack(sealedRecordSchema.parse(payload));
  } catch {
    return null;
  }
}

/**
 * 記録の封緘だけに使う鍵を導く。
 *
 * @returns 鍵
 */
function sealKey(): Promise<Uint8Array> {
  return deriveSealKey(`${PREFIX}:${getAuthConfig().sessionSecret}`);
}

/**
 * 記録か名前を、封緘する短い形に直す。
 *
 * @param entry - 記録か名前
 * @returns 短い形
 */
function pack(entry: Entry): SealedRecord {
  if (!("record" in entry)) {
    return {
      t: "n",
      o: entry.operation,
      r: entry.ref,
      p: entry.person,
      a: entry.at,
      i: entry.attempt,
      l: entry.labels.map(([name, value]) => [name, value]),
    };
  }

  const { operation, record } = entry;
  const common = { o: operation, r: record.ref, p: record.person, a: record.at };
  switch (record.kind) {
    case "sent":
      return {
        ...common,
        t: "s",
        i: record.attempt,
        k: record.key,
        c: record.content.map(([name, value]) => [name, value]),
        g: record.target,
        e: record.resent,
        n: [...record.seenThen],
      };
    case "completed":
      return { ...common, t: "d", c: record.receipt };
    case "shown":
      return { ...common, t: "v", x: [...record.replaced] };
    case "ended":
      return { ...common, t: "e", x: [...record.replaced] };
  }
}

/**
 * 短い形を、記録か名前に戻す。
 *
 * @param sealed - 短い形
 * @returns 記録か名前
 */
function unpack(sealed: SealedRecord): Entry {
  const common = { ref: sealed.r, person: sealed.p, at: sealed.a };
  switch (sealed.t) {
    case "s":
      return {
        operation: sealed.o,
        record: {
          ...common,
          kind: "sent",
          attempt: sealed.i,
          key: sealed.k,
          content: sealed.c,
          target: sealed.g,
          resent: sealed.e,
          seenThen: sealed.n,
        },
      };
    case "d":
      return { operation: sealed.o, record: { ...common, kind: "completed", receipt: sealed.c } };
    case "v":
      return { operation: sealed.o, record: { ...common, kind: "shown", replaced: sealed.x } };
    case "e":
      return { operation: sealed.o, record: { ...common, kind: "ended", replaced: sealed.x } };
    case "n":
      return { ...common, operation: sealed.o, attempt: sealed.i, labels: sealed.l };
  }
}
