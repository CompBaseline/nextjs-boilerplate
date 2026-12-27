import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  type RecordedSend,
  readView,
  reserve,
  sendRecorded,
} from "@/adapters/server/submission-record/submission-record";

import { POST } from "./route";

const jar = vi.hoisted(() => new Map<string, string>());
const store = vi.hoisted(() => ({
  getAll: () => [...jar].map(([name, value]) => ({ name, value })),
  set: (name: string, value: string) => {
    jar.set(name, value);
  },
  delete: (name: string) => {
    jar.delete(name);
  },
}));

vi.mock("next/headers", () => ({ cookies: async () => store }));
vi.mock("@/adapters/server/auth/session", () => ({
  identifyPerson: async () => ({ kind: "identified", reference: "person-1" }),
}));
vi.mock("@/config/auth/auth.server", () => ({
  getAuthConfig: () => ({
    redirectUri: "https://app.example.test/api/auth/callback",
    sessionSecret: "secret",
  }),
}));

const OPERATION = { name: "transfer", stopsOutdated: true };
const SCREEN = { person: "person-1", known: [] };

const requestWith = (body: string, contentType = "application/json") =>
  new Request("http://localhost/api/submissions/shown", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });
const report = (notice: object) => POST(requestWith(JSON.stringify(notice)));
const stateNow = async () => (await readView(OPERATION))?.view.state;

/** 1 件を記録して送り、送る直前のブラウザの記録と、成立の証拠を返す。 */
const complete = async () => {
  const reserved = await reserve(
    OPERATION,
    { ...SCREEN, key: "key-1" },
    { content: [], target: null },
  );
  if (reserved.status !== "reserved") throw new Error("記録できませんでした");
  const sent = new Map(jar);
  const result = await sendRecorded(
    OPERATION,
    { ...SCREEN, ref: reserved.ref, attempt: reserved.attempt },
    {
      hasSameContent: () => true,
      run: async (send: RecordedSend) => {
        send.onAttempt("sent");
        send.onAttempt("completed");
      },
    },
  );
  if (result.status !== "completed") throw new Error("成立しませんでした");

  return { ref: reserved.ref, proof: result.proof, sent };
};
const restore = (records: ReadonlyMap<string, string>) => {
  jar.clear();
  for (const [name, value] of records) jar.set(name, value);
};

beforeEach(() => {
  jar.clear();
});

describe("POST", () => {
  // ----- 正常系 -----
  it("成立の記録がある知らせで、成立を片付ける", async () => {
    const { ref } = await complete();
    expect(await stateNow()).toBe("completed");

    const response = await report({ operation: OPERATION.name, ref });

    expect(response.status).toBe(204);
    expect(await stateNow()).toBe("none");
  });

  it("成立の記録が届いていなくても、証拠があれば片付ける", async () => {
    const { ref, proof, sent } = await complete();
    restore(sent);
    expect(await stateNow()).toBe("sent");

    const response = await report({ operation: OPERATION.name, ref, proof });

    expect(response.status).toBe(204);
    expect(await stateNow()).toBe("none");
  });

  // ----- 異常系 -----
  it.each([
    ["証拠の無い", {}],
    ["開けない証拠の", { proof: "broken" }],
  ])("成立の記録が無ければ、%s知らせでは何も変えない", async (_, extra) => {
    const { ref, sent } = await complete();
    restore(sent);

    const response = await report({ operation: OPERATION.name, ref, ...extra });

    expect(response.status).toBe(204);
    expect(jar).toEqual(sent);
  });

  it.each([
    ["JSON を名乗らない本文", requestWith("{}", "text/plain"), 415],
    ["上限を超える本文", requestWith(JSON.stringify({ proof: "a".repeat(4 * 1024) })), 413],
    ["JSON として読めない本文", requestWith("{"), 400],
    ["操作の名前が無い知らせ", requestWith(JSON.stringify({ ref: "ref-1" })), 400],
    ["見せた操作の無い知らせ", requestWith(JSON.stringify({ operation: "op" })), 400],
  ])("%sは断る", async (_, request, status) => {
    expect((await POST(request)).status).toBe(status);
  });
});
