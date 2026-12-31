import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openProof, sealProof } from "./completion-proof";
import { writeRecords } from "./record-cookie";

const secret = vi.hoisted(() => ({ value: "secret-a" }));
const store = vi.hoisted(() => ({ getAll: () => [], set: vi.fn(), delete: vi.fn() }));

vi.mock("next/headers", () => ({ cookies: async () => store }));
vi.mock("@/config/auth/auth.server", () => ({
  getAuthConfig: () => ({
    redirectUri: "https://app.example.test/api/auth/callback",
    sessionSecret: secret.value,
  }),
}));

const NOW = 1_800_000_000_000;
const PROOF = { operation: "transfer", ref: "ref-1", person: "person-1", receipt: "R-1" };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  secret.value = "secret-a";
});

afterEach(() => {
  vi.useRealTimers();
});

describe("sealProof", () => {
  // ----- 正常系 -----
  it("中身を読めない文字列にする", async () => {
    const sealed = await sealProof(PROOF);

    expect(sealed).not.toContain("ref-1");
    expect(sealed).toMatch(/^[\w.-]+$/);
  });
});

describe("openProof", () => {
  // ----- 正常系 -----
  it.each([[PROOF], [{ ...PROOF, receipt: null }]])("封をした証拠 %j を読み戻す", async (proof) => {
    expect(await openProof(await sealProof(proof))).toEqual(proof);
  });

  it("10 分の手前まで受け取る", async () => {
    const sealed = await sealProof(PROOF);
    vi.setSystemTime(NOW + 599_000);

    expect(await openProof(sealed)).toEqual(PROOF);
  });

  // ----- 異常系 -----
  it("10 分を過ぎた証拠は受け取らない", async () => {
    const sealed = await sealProof(PROOF);
    vi.setSystemTime(NOW + 601_000);

    expect(await openProof(sealed)).toBeNull();
  });

  it("ほかの鍵で封をしたものは受け取らない", async () => {
    const sealed = await sealProof(PROOF);
    secret.value = "secret-b";

    expect(await openProof(sealed)).toBeNull();
  });

  it("記録の Cookie に入れる値は、証拠として受け取らない", async () => {
    const record = { kind: "completed", ref: "ref-1", person: "person-1", at: NOW, receipt: null };
    await writeRecords(
      { records: [], labels: [], unreadable: [] },
      {
        records: [{ operation: "transfer", record: { ...record, kind: "completed" } }],
        labels: [],
      },
      NOW,
    );

    expect(await openProof(store.set.mock.calls[0]?.[1])).toBeNull();
  });
});
