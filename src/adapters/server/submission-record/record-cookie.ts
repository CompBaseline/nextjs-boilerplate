import "server-only";

import { EncryptJWT, jwtDecrypt } from "jose";
import { cookies } from "next/headers";
import { z } from "zod";

import { getAuthConfig } from "@/config/auth/auth.server";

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

/** ブラウザから届いた記録。 */
export type RecordJar = {
  readonly records: readonly StoredRecord[];
  /** 開けないか、名前と中身が合わない Cookie の名前。 */
  readonly unreadable: readonly string[];
};

const base = { o: z.string(), r: z.string(), p: z.string(), a: z.number() };
const refs = z.array(z.string());

const sealedRecordSchema = z.discriminatedUnion("t", [
  z.object({
    ...base,
    t: z.literal("s"),
    i: z.string(),
    k: z.string(),
    c: z.array(z.tuple([z.string(), z.string()])),
    g: z.string().nullable(),
    e: z.boolean(),
    n: refs,
  }),
  z.object({ ...base, t: z.literal("d"), c: z.string().nullable() }),
  z.object({ ...base, t: z.literal("v"), x: refs }),
  z.object({ ...base, t: z.literal("e"), x: refs }),
]);

type SealedRecord = z.infer<typeof sealedRecordSchema>;

/**
 * ブラウザから届いた、すべての操作の記録を読む。
 *
 * @returns 読めた記録と、読めなかった Cookie の名前
 */
export async function readRecords(): Promise<RecordJar> {
  const sealed = (await cookies()).getAll().filter(({ name }) => name.startsWith(`${PREFIX}_`));
  const opened = await Promise.all(
    sealed.map(async ({ name, value }) => ({ name, stored: await unseal(value) })),
  );
  const records: StoredRecord[] = [];
  const unreadable: string[] = [];
  for (const { name, stored } of opened) {
    if (stored !== null && nameOf(stored) === name) records.push(stored);
    else unreadable.push(name);
  }

  return { records, unreadable };
}

/**
 * 記録の組を、ブラウザに置き直す。
 *
 * @remarks
 * 触るのは、増えた記録と減った記録だけ。返事が届く順が入れ替わっても、ほかの返事が置いた記録を戻さない。
 *
 * @param before - 届いていた記録
 * @param after - 残す記録
 * @param now - いまの時刻（ミリ秒）
 */
export async function writeRecords(
  before: RecordJar,
  after: readonly StoredRecord[],
  now: number,
): Promise<void> {
  const store = await cookies();
  const kept = new Set(after.map(nameOf));
  const known = new Set(before.records.map(({ record }) => record));
  for (const name of [...before.unreadable, ...before.records.map(nameOf)]) {
    if (!kept.has(name)) store.delete(name);
  }
  for (const stored of after) {
    const maxAge = Math.floor((expiresAt(stored.record) - now) / 1000);
    if (known.has(stored.record) || maxAge <= 0) continue;
    store.set(nameOf(stored), await seal(stored), { ...baseCookieOptions(), maxAge });
  }
}

/**
 * 記録が、`Cookie` ヘッダーで占める大きさを測る。
 *
 * @param records - 測る記録
 * @returns バイト数
 */
export async function sizeOf(records: readonly StoredRecord[]): Promise<number> {
  const sizes = await Promise.all(
    records.map(
      async (stored) => nameOf(stored).length + (await seal(stored)).length + SEPARATORS_SIZE,
    ),
  );

  return sizes.reduce((sum, size) => sum + size, 0);
}

/**
 * 記録を置く Cookie の名前を決める。
 *
 * @param stored - 操作の名前と記録
 * @returns 名前
 */
function nameOf({ operation, record }: StoredRecord): string {
  const { t } = pack({ operation, record });
  const name = `${PREFIX}_${operation}_${t}_${record.ref.slice(0, NAME_REF_LENGTH)}`;

  return record.kind === "sent" ? `${name}_${record.attempt}` : name;
}

/**
 * 記録を封緘する。
 *
 * @param stored - 操作の名前と記録
 * @returns 封緘した文字列
 */
async function seal(stored: StoredRecord): Promise<string> {
  return new EncryptJWT(pack(stored)).setProtectedHeader(SEAL_HEADER).encrypt(await sealKey());
}

/**
 * 封緘した記録を開ける。
 *
 * @param sealed - 封緘した文字列
 * @returns 操作の名前と記録。開けないか、形が違えば null
 */
async function unseal(sealed: string): Promise<StoredRecord | null> {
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
 * 記録を、封緘する短い形に直す。
 *
 * @param stored - 操作の名前と記録
 * @returns 短い形
 */
function pack({ operation, record }: StoredRecord): SealedRecord {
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
 * 短い形を、記録に戻す。
 *
 * @param sealed - 短い形
 * @returns 操作の名前と記録
 */
function unpack(sealed: SealedRecord): StoredRecord {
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
  }
}
