import { beforeEach, describe, expect, it, vi } from "vitest";

import { readRecords, type StoredRecord, sizeOf, writeRecords } from "./record-cookie";
import { RECORD_LIFETIME_MS, type SentRecord } from "./record-state";

const jar = vi.hoisted(() => new Map<string, string>());
const store = vi.hoisted(() => ({
  getAll: () => [...jar].map(([name, value]) => ({ name, value })),
  set: vi.fn((name: string, value: string, _options: object) => {
    jar.set(name, value);
  }),
  delete: vi.fn((name: string) => {
    jar.delete(name);
  }),
}));
const secret = vi.hoisted(() => ({ value: "secret-a" }));

vi.mock("next/headers", () => ({ cookies: async () => store }));
vi.mock("@/config/auth/auth.server", () => ({
  getAuthConfig: () => ({
    redirectUri: "https://app.example.test/api/auth/callback",
    sessionSecret: secret.value,
  }),
}));

const NOW = 1_800_000_000_000;
const EMPTY = { records: [], unreadable: [] };
const common = { ref: "abcdefghijklmnopqrstuv", person: "person-1", at: NOW };

const sent: SentRecord = {
  ...common,
  kind: "sent",
  attempt: "attempt1",
  key: "key-1",
  content: [["code", "あ"]],
  target: "target-1",
  resent: false,
  seenThen: ["12345678"],
};
const all: readonly StoredRecord[] = [
  { operation: "transfer", record: sent },
  { operation: "transfer", record: { ...common, kind: "completed", receipt: "R-1" } },
  { operation: "transfer", record: { ...common, kind: "shown", replaced: ["x"] } },
  { operation: "top-up", record: { ...common, kind: "ended", replaced: [] } },
];

beforeEach(() => {
  jar.clear();
  secret.value = "secret-a";
  store.set.mockClear();
  store.delete.mockClear();
});

describe("readRecords", () => {
  // ----- 正常系 -----
  it("置いた記録を、4 種類とも同じ内容で読み戻す", async () => {
    await writeRecords(EMPTY, all, NOW);

    expect(await readRecords()).toEqual({ records: all, unreadable: [] });
  });

  it("記録でない Cookie は読まない", async () => {
    jar.set("auth_session", "x");

    expect(await readRecords()).toEqual(EMPTY);
  });

  // ----- 異常系 -----
  it("ほかの鍵で封をした記録は、読めなかった名前として返す", async () => {
    await writeRecords(EMPTY, all.slice(0, 1), NOW);
    secret.value = "secret-b";

    expect(await readRecords()).toEqual({ records: [], unreadable: [...jar.keys()] });
  });

  it("別の操作の名前に付け替えた記録は、読めなかった名前として返す", async () => {
    await writeRecords(EMPTY, all.slice(1, 2), NOW);
    const [[name, value] = ["", ""]] = [...jar];
    jar.clear();
    jar.set(name.replace("transfer", "top-up"), value);

    expect(await readRecords()).toEqual({
      records: [],
      unreadable: ["submission_top-up_d_abcdefghijkl"],
    });
  });
});

describe("writeRecords", () => {
  // ----- 正常系 -----
  it("操作と種類と照合値で名前を付け、送った記録は回ごとに分ける", async () => {
    await writeRecords(EMPTY, all, NOW);

    expect([...jar.keys()]).toEqual([
      "submission_transfer_s_abcdefghijkl_attempt1",
      "submission_transfer_d_abcdefghijkl",
      "submission_transfer_v_abcdefghijkl",
      "submission_top-up_e_abcdefghijkl",
    ]);
  });

  it("client の JS から読めない属性で置き、記録の時刻から数えた残りの秒数で消える", async () => {
    await writeRecords(EMPTY, all.slice(0, 1), NOW + 1_500);

    expect(store.set.mock.calls[0]?.[2]).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: RECORD_LIFETIME_MS / 1000 - 2,
    });
  });

  it("届いていた記録は置き直さず、増えた分と減った分だけを触る", async () => {
    await writeRecords(EMPTY, all.slice(0, 2), NOW);
    store.set.mockClear();
    const before = await readRecords();
    const [first, second] = before.records;
    if (first === undefined || second === undefined) throw new Error("記録がありません");

    await writeRecords(before, [second, ...all.slice(2, 3)], NOW);

    expect(store.delete.mock.calls).toEqual([["submission_transfer_s_abcdefghijkl_attempt1"]]);
    expect(store.set.mock.calls.map(([name]) => name)).toEqual([
      "submission_transfer_v_abcdefghijkl",
    ]);
  });

  it("同じ名前の記録を差し替えるときは、消さずに置く", async () => {
    await writeRecords(EMPTY, all.slice(2, 3), NOW);
    const before = await readRecords();
    const shorter: StoredRecord = {
      operation: "transfer",
      record: { ...common, kind: "shown", replaced: [] },
    };

    await writeRecords(before, [shorter], NOW);

    expect(store.delete).not.toHaveBeenCalled();
    expect((await readRecords()).records).toEqual([shorter]);
  });

  it("読めなかった Cookie を消す", async () => {
    jar.set("submission_transfer_d_broken", "x");

    await writeRecords(await readRecords(), [], NOW);

    expect(jar.size).toBe(0);
  });

  it("期限の切れた記録は置かない", async () => {
    await writeRecords(EMPTY, all.slice(0, 1), NOW + RECORD_LIFETIME_MS);

    expect(jar.size).toBe(0);
  });
});

describe("sizeOf", () => {
  // ----- 正常系 -----
  it("ヘッダーに並べたときの、名前と値と区切りの合計を返す", async () => {
    await writeRecords(EMPTY, all, NOW);

    const header = [...jar].map(([name, value]) => `${name}=${value}; `).join("");

    expect(await sizeOf(all)).toBe(header.length);
  });
});
