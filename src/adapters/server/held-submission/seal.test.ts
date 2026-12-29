import { beforeEach, describe, expect, it, vi } from "vitest";

import { sealProof } from "../submission-record/completion-proof";
import { isPastLimit, sealSubmission, unsealSubmission } from "./seal";

const getAuthConfig = vi.hoisted(() => vi.fn());
vi.mock("@/config/auth/auth.server", () => ({ getAuthConfig }));

const LIMIT_MS = 23 * 60 * 60 * 1000;
const SUBMISSION = {
  operation: "op",
  target: "target-1",
  person: "person-1",
  key: "key-1",
  content: [
    ["body", "本文\n2 行目"],
    ["choices", ["a", "b"]],
  ],
  at: 1000,
} as const;

beforeEach(() => {
  getAuthConfig.mockReset().mockReturnValue({ sessionSecret: "secret" });
});

describe("sealSubmission", () => {
  // ----- 正常系 -----
  it("中身を読めない文字列にする", async () => {
    const seal = await sealSubmission(SUBMISSION);

    expect(seal).toMatch(/^[\w.-]+$/);
    const decoded = seal.split(".").map((part) => Buffer.from(part, "base64url").toString());
    expect(decoded.join()).not.toMatch(/key-1|person-1|target-1|本文/);
  });
});

describe("unsealSubmission", () => {
  // ----- 正常系 -----
  it.each([
    ["対象のある送信", SUBMISSION],
    ["対象の無い送信", { ...SUBMISSION, target: null }],
    ["4000 字の絵文字", { ...SUBMISSION, content: [["body", "😀".repeat(4000)]] as const }],
    ["4000 字の制御文字", { ...SUBMISSION, content: [["body", "\u0001".repeat(4000)]] as const }],
  ])("%sを元のまま戻す", async (_, submission) => {
    expect(await unsealSubmission(await sealSubmission(submission))).toEqual(submission);
  });

  // ----- 異常系 -----
  it("1 文字変えた封と、途中で切れた封は開かない", async () => {
    const seal = await sealSubmission(SUBMISSION);
    const [head, tail] = [seal.slice(0, -10), seal.slice(-10)];
    const changed = `${head}${tail.startsWith("A") ? "B" : "A"}${tail.slice(1)}`;

    expect(await unsealSubmission(changed)).toBeNull();
    expect(await unsealSubmission(head)).toBeNull();
    expect(await unsealSubmission("")).toBeNull();
  });

  it("同じ秘密でも、ほかの用途の封は開かない", async () => {
    const proof = await sealProof({
      operation: "op",
      ref: "ref-1",
      person: "person-1",
      receipt: null,
    });

    expect(await unsealSubmission(proof)).toBeNull();
  });

  it("秘密を替えた後は開かない", async () => {
    const seal = await sealSubmission(SUBMISSION);
    getAuthConfig.mockReturnValue({ sessionSecret: "another" });

    expect(await unsealSubmission(seal)).toBeNull();
  });

  it("秘密を読めなければ、開かない封とは区別して投げる", async () => {
    const seal = await sealSubmission(SUBMISSION);
    const failure = new Error("設定を読めません");
    getAuthConfig.mockImplementation(() => {
      throw failure;
    });

    await expect(unsealSubmission(seal)).rejects.toBe(failure);
  });
});

describe("isPastLimit", () => {
  // ----- 正常系 -----
  it.each([
    [LIMIT_MS - 1, false],
    [LIMIT_MS, true],
    [-1, false],
  ])("送ってから %i ミリ秒なら %s", (elapsed, isPast) => {
    expect(isPastLimit(LIMIT_MS, LIMIT_MS + elapsed)).toBe(isPast);
  });
});
