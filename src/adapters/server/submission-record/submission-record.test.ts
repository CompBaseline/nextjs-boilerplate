import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RecordContent } from "@/model/submission-record";

import type { AttemptReport } from "../http/request";
import { openProof, sealProof } from "./completion-proof";
import { readRecords, type StoredRecord, sizeOf, writeRecords } from "./record-cookie";
import type { ShownRecord } from "./record-state";
import {
  acknowledge,
  endRecord,
  haltFor,
  type RecordedSend,
  readView,
  reserve,
  reserveResend,
  type SendResult,
  sendRecorded,
} from "./submission-record";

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
const identifyPerson = vi.hoisted(() => vi.fn());

vi.mock("next/headers", () => ({ cookies: async () => store }));
vi.mock("../auth/session", () => ({ identifyPerson }));
vi.mock("@/config/auth/auth.server", () => ({
  getAuthConfig: () => ({
    redirectUri: "https://app.example.test/api/auth/callback",
    sessionSecret: "secret",
  }),
}));

const NOW = 1_800_000_000_000;
const TRANSFER = { name: "transfer", stopsOutdated: true };
const TOP_UP = { name: "top-up", stopsOutdated: false };
const CONTENT = { content: [["amount", "10"]], target: null } as const;
const EMPTY = { records: [], labels: [], unreadable: [] };
const amountOf = (content: RecordContent) => Number(new Map(content).get("amount"));
const GRANT = {
  name: "grant",
  stopsOutdated: true,
  disclosure: {
    isReadable: (content: RecordContent) => !Number.isNaN(amountOf(content)),
    isSame: (recorded: RecordContent, given: RecordContent) =>
      amountOf(recorded) === amountOf(given),
  },
};
const LABELS = [["name", "食品"]] as const;

const page = { person: "person-1", known: [] };
const screen = ({ key = "key-1" } = {}) => ({ ...page, key });
const pageShowing = (ref: string) => ({ ...page, ref });
const signIn = (reference: string) =>
  identifyPerson.mockResolvedValue({ kind: "identified", reference });

const place = async (...given: readonly StoredRecord[]) =>
  writeRecords(EMPTY, { records: given, labels: [] }, NOW);
const stored = async () => (await readRecords()).records;
const labels = async () => (await readRecords()).labels.map((entry) => entry.labels);
const kinds = async () => (await stored()).map(({ record }) => record.kind);

const reserved = async (
  operation = TRANSFER,
  { key = "key-1", known = [] }: { key?: string; known?: readonly string[] } = {},
) => {
  const result = await reserve(operation, { ...page, known, key }, CONTENT);
  if (result.status !== "reserved") throw new Error(`止まりました: ${JSON.stringify(result)}`);

  return { ...page, known, ref: result.ref, attempt: result.attempt };
};

const reporting =
  (...reports: readonly AttemptReport[]) =>
  async (recorded: RecordedSend) => {
    for (const report of reports) recorded.onAttempt(report);

    return "応答";
  };

const send = (
  ticket: Awaited<ReturnType<typeof reserved>>,
  ...reports: readonly AttemptReport[]
): Promise<SendResult<string>> => sendRecorded(TRANSFER, ticket, { run: reporting(...reports) });

const shown = (operation: string, person: string, at: number, replaced = 8): StoredRecord => {
  const record: ShownRecord = {
    kind: "shown",
    ref: `${operation}-shown`.padEnd(22, "x"),
    person,
    at,
    replaced: Array.from({ length: replaced }, (_, index) =>
      `${operation}-${index}`.padEnd(22, "x"),
    ),
  };

  return { operation, record };
};

const sentWide = async (name: string, width: number, labelled = false) => {
  const result = await reserve({ name, stopsOutdated: false }, screen({ key: name }), {
    content: [["code", "x".repeat(width)]],
    target: null,
    ...(labelled ? { labels: [["name", "x".repeat(50)]] } : {}),
  });
  if (result.status !== "reserved") throw new Error(`止まりました: ${JSON.stringify(result)}`);

  return { ...page, ref: result.ref, attempt: result.attempt };
};

const HALTS = [
  ["ログインしていなければ", { kind: "signed-out" }, { status: "signed-out" }],
  [
    "誰かを言い切れなければ",
    { kind: "unidentified" },
    { status: "stopped", stop: "person-unidentified", view: null },
  ],
  [
    "画面を開いた人と違えば",
    { kind: "identified", reference: "person-2" },
    { status: "stopped", stop: "person-changed", view: null },
  ],
] as const;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  jar.clear();
  signIn("person-1");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("haltFor", () => {
  // ----- 正常系 -----
  it("画面を開いた人のままなら、止めない", async () => {
    expect(await haltFor("person-1")).toBeNull();
  });

  // ----- 異常系 -----
  it.each(HALTS)("%s、その理由を返す", async (_, person, halt) => {
    identifyPerson.mockResolvedValue(person);

    expect(await haltFor("person-1")).toEqual(halt);
  });
});

describe("reserve", () => {
  // ----- 正常系 -----
  it("送る内容を記録し、記録した送信を指す値を返す", async () => {
    const ticket = await reserved();

    expect(await stored()).toMatchObject([
      { operation: "transfer", record: { ...CONTENT, key: "key-1", at: NOW, ref: ticket.ref } },
    ]);
    expect(ticket.ref).toHaveLength(22);
    expect(ticket.ref).not.toContain("key-1");
  });

  it("上限を超えなければ、ほかの操作の、別の人の記録に触れない", async () => {
    await place(shown("top-up", "person-2", NOW));

    await reserved();

    expect(await kinds()).toEqual(["shown", "sent"]);
  });

  it("上限を超えるなら、別の人の記録を、すべての操作で消す", async () => {
    await place(
      ...["a", "b", "c", "d", "e", "f", "g"].map((name) => shown(name, "person-2", NOW)),
      shown("top-up", "person-1", NOW),
    );

    await reserved();

    expect((await stored()).map(({ record }) => [record.person, record.kind])).toEqual([
      ["person-1", "shown"],
      ["person-1", "sent"],
    ]);
  });

  it("それでも超えるなら、置き換えた一覧を、古い記録の古い分から縮める", async () => {
    const records = Array.from({ length: 7 }, (_, index) =>
      shown(`op-${index}`, "person-1", NOW - index),
    );
    await place(...records);

    await reserved();

    const after = await stored();
    const replacedIn = (from: readonly StoredRecord[]) =>
      from.flatMap(({ record }) => (record.kind === "shown" ? [record.replaced] : []));
    const lengths = replacedIn(after).map(({ length }) => length);
    expect(lengths[0]).toBe(8);
    expect(lengths[6]).toBeLessThan(8);
    expect(lengths).toEqual([...lengths].sort((a, b) => b - a));
    expect(replacedIn(after)).toEqual(
      replacedIn(records).map((replaced, index) => replaced.slice(0, lengths[index])),
    );
    expect(await sizeOf({ records: after, labels: [] })).toBeLessThanOrEqual(3_500);
  });

  it("渡した名前を、記録とは別に置く", async () => {
    await reserve(GRANT, screen(), { ...CONTENT, labels: LABELS });

    expect(await stored()).toMatchObject([{ record: { content: CONTENT.content } }]);
    expect(await labels()).toEqual([LABELS]);
  });

  it("送り直しでは名前を置かず、最初に置いた名前を残す", async () => {
    await reserve(GRANT, screen(), { ...CONTENT, labels: LABELS });
    const names = [...jar.keys()].filter((name) => name.includes("_n_"));

    await reserve(GRANT, screen(), { ...CONTENT, labels: [["name", "家電"]] });

    expect(await labels()).toEqual([LABELS]);
    expect([...jar.keys()].filter((name) => name.includes("_n_"))).toEqual(names);
  });

  it.each([0, 1, 2, 3])(
    "4 つの操作の結果がどれも分からなくても、%i 番目の名前のためには止まらず、名前を捨てて記録する",
    async (labelled) => {
      for (const index of [0, 1, 2, 3]) await sentWide(`op-${index}`, 400, index === labelled);

      expect(await kinds()).toEqual(["sent", "sent", "sent", "sent"]);
      expect(await labels()).toEqual([]);
    },
  );

  it("上限を超えるなら、別の人の記録と置き換えた一覧より先に、名前を捨てる", async () => {
    const others = ["op-7", "op-8", "op-9"].map((name) => shown(name, "person-2", NOW));
    await place(...others);
    await sentWide("op-0", 410, true);
    expect(await labels()).toHaveLength(1);

    await sentWide("op-1", 410);

    expect(await labels()).toEqual([]);
    expect((await stored()).slice(0, 3)).toEqual(others);
  });

  it("内容を見せる操作では、書き方が違っても同じ内容なら、記録にある内容で送り直す", async () => {
    await reserve(GRANT, screen(), CONTENT);

    expect(
      await reserve(GRANT, screen(), { content: [["amount", "10.00"]], target: null }),
    ).toMatchObject({ status: "reserved" });
    expect(await stored()).toMatchObject([
      { record: { content: [["amount", "10"]], resent: true } },
    ]);
  });

  // ----- 異常系 -----
  it("内容を見せる操作では、記録と違う内容を同じキーで送ろうとしたら、記録を変えずに止める", async () => {
    await reserve(GRANT, screen(), CONTENT);
    const before = [...jar];

    expect(
      await reserve(GRANT, screen(), { content: [["amount", "20"]], target: null }),
    ).toMatchObject({ stop: "content-changed", view: { state: "sent" } });
    expect([...jar]).toEqual(before);
  });

  it("送り直しとして続けた送信は、前の記録が残っていなければ、新しく記録せずに止める", async () => {
    expect(await reserve(GRANT, { ...screen(), isResend: true }, CONTENT)).toMatchObject({
      stop: "record-missing",
      view: { state: "none" },
    });
    expect(jar.size).toBe(0);
  });

  it("送り直しとして続けた送信は、前の記録が無ければ、了承していない成立があっても、記録が無いことで止める", async () => {
    const others = shown(GRANT.name, page.person, NOW);
    await place(others);

    expect(await reserve(GRANT, { ...screen(), isResend: true }, CONTENT)).toMatchObject({
      stop: "record-missing",
    });
    expect(await stored()).toEqual([others]);
  });

  it("送り直しとして続けた送信は、もう成立していれば、そのことで止める", async () => {
    await send(await reserved(), "completed");

    expect(await reserve(TRANSFER, { ...screen(), isResend: true }, CONTENT)).toMatchObject({
      stop: "already-completed",
    });
  });

  it("送り直しとして続けた送信は、前の記録が残っていれば、送り直しとして記録する", async () => {
    await reserved();

    expect(await reserve(TRANSFER, { ...screen(), isResend: true }, CONTENT)).toMatchObject({
      status: "reserved",
    });
    expect(await stored()).toMatchObject([{ record: { resent: true } }]);
  });

  it("内容を見せる操作では、記録を読めなければ、同じキーでも送り直さない", async () => {
    const broken = { content: [["amount", "?"]], target: null } as const;
    await reserve({ name: GRANT.name, stopsOutdated: true }, screen(), broken);
    const before = [...jar];

    expect(await reserve(GRANT, screen(), CONTENT)).toMatchObject({ stop: "unsettled" });
    expect([...jar]).toEqual(before);
  });

  it.each(HALTS)("%s、記録せずに止める", async (_, person, halt) => {
    identifyPerson.mockResolvedValue(person);

    expect(await reserve(TRANSFER, screen(), CONTENT)).toEqual(halt);
    expect(jar.size).toBe(0);
  });

  it("前の操作が片付いていなければ、その状態と一緒に止める", async () => {
    const { ref } = await reserved();

    expect(await reserve(TRANSFER, screen({ key: "key-2" }), CONTENT)).toMatchObject({
      status: "stopped",
      stop: "unsettled",
      view: { state: "sent", ref },
    });
    expect(jar.size).toBe(1);
  });

  it("記録 1 件が上限を超える内容なら、置かずに止める", async () => {
    const long = { content: [["code", "あ".repeat(300)]], target: null } as const;

    expect(await reserve(TRANSFER, screen(), long)).toMatchObject({ stop: "content-too-long" });
    expect(jar.size).toBe(0);
  });

  it("結果の分からない記録で埋まっていれば、置かずに止める", async () => {
    const wide = { content: [["code", "x".repeat(420)]], target: null } as const;
    const others = [1, 2, 3].map((index) => ({ name: `op-${index}`, stopsOutdated: false }));
    for (const other of others) {
      expect(await reserve(other, screen({ key: other.name }), wide)).toMatchObject({
        status: "reserved",
      });
    }

    expect(await reserve(TRANSFER, screen(), wide)).toMatchObject({ stop: "no-room" });
    expect(jar.size).toBe(3);
  });
});

describe("reserveResend", () => {
  // ----- 正常系 -----
  it("記録にある冪等キーと内容で、次の回を記録する", async () => {
    const first = await reserved();
    vi.setSystemTime(NOW + 1_000);

    const result = await reserveResend(TRANSFER, pageShowing(first.ref));

    expect(result).toMatchObject({ status: "reserved", ref: first.ref });
    expect(result).not.toMatchObject({ attempt: first.attempt });
    expect(await stored()).toMatchObject([
      { record: { ...CONTENT, key: "key-1", at: NOW, resent: true } },
    ]);
  });

  // ----- 異常系 -----
  it.each(HALTS)("%s、送り直さずに止める", async (_, person, halt) => {
    const { ref } = await reserved();
    const before = [...jar];
    identifyPerson.mockResolvedValue(person);

    expect(await reserveResend(TRANSFER, pageShowing(ref))).toEqual(halt);
    expect([...jar]).toEqual(before);
  });

  it("内容を見せる操作では、記録を読めなければ、送り直さない", async () => {
    const result = await reserve({ name: GRANT.name, stopsOutdated: true }, screen(), {
      content: [["amount", "?"]],
      target: null,
    });
    if (result.status !== "reserved") throw new Error("止まりました");
    const before = [...jar];

    expect(await reserveResend(GRANT, pageShowing(result.ref))).toMatchObject({
      stop: "unsettled",
      view: { state: "sent", disclosed: { content: [["amount", "?"]] } },
    });
    expect([...jar]).toEqual(before);
  });

  it("画面が見せていた操作の記録が無ければ、ほかの記録を選ばずに止める", async () => {
    await reserved();

    expect(await reserveResend(TRANSFER, pageShowing("ほかの操作"))).toMatchObject({
      stop: "record-missing",
    });
  });

  it("その間に成立していたら、送り直さずに、成立を見せる", async () => {
    const ticket = await reserved();
    await send(ticket, "sent", "completed");

    expect(await reserveResend(TRANSFER, pageShowing(ticket.ref))).toMatchObject({
      stop: "already-completed",
      view: { state: "completed" },
    });
    expect(await kinds()).toEqual(["completed"]);
  });

  it("その間に終わらせていたら、送り直さずに、終わらせたことを伝える", async () => {
    const { ref } = await reserved();
    await endRecord(TRANSFER, "person-1", [ref]);

    expect(await reserveResend(TRANSFER, pageShowing(ref))).toMatchObject({
      stop: "already-ended",
      view: { state: "none" },
    });
    expect(await kinds()).toEqual(["ended"]);
  });

  it("2 つの操作が並んでいれば、どちらも送り直さない", async () => {
    const first = await reserved();
    const kept = [...jar];
    jar.clear();
    await reserved(TRANSFER, { key: "key-2" });
    for (const [name, value] of kept) jar.set(name, value);

    expect(await reserveResend(TRANSFER, pageShowing(first.ref))).toMatchObject({
      stop: "unsettled",
      view: { state: "parallel" },
    });
  });
});

describe("sendRecorded", () => {
  // ----- 正常系 -----
  it("記録にある冪等キーと内容を渡し、成立したら記録を替えて証拠を返す", async () => {
    const ticket = await reserved();
    const run = vi.fn(reporting("sent", "completed"));

    const result = await sendRecorded(TRANSFER, ticket, {
      run,
      receiptOf: () => "R-1",
    });

    expect(run).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ idempotencyKey: "key-1" }),
      CONTENT.content,
    );
    if (result.status !== "completed") throw new Error("成立していません");
    expect(result.value).toBe("応答");
    expect(await openProof(result.proof)).toMatchObject({
      operation: "transfer",
      ref: ticket.ref,
      person: "person-1",
      receipt: "R-1",
    });
    expect(await stored()).toMatchObject([
      { record: { kind: "completed", receipt: "R-1", at: NOW } },
    ]);
  });

  it.each([
    ["1 件の上限", "R".repeat(700), []],
    [
      "合わせた上限",
      "R".repeat(400),
      ["a", "b", "c", "d", "e", "f", "g"].map((name) => shown(name, "person-1", NOW, 5)),
    ],
  ])("控えの番号を入れると%sを超えるなら、番号を落として成立を残す", async (_, receipt, others) => {
    await place(...others);
    const ticket = await reserved();

    await sendRecorded(TRANSFER, ticket, {
      run: reporting("sent", "completed"),
      receiptOf: () => receipt,
    });

    expect((await stored()).at(-1)?.record).toMatchObject({ kind: "completed", receipt: null });
  });

  it("成立したら、その送信の名前を消す", async () => {
    const ticket = await sentWide("op-0", 1, true);

    await sendRecorded({ name: "op-0", stopsOutdated: false }, ticket, {
      run: reporting("sent", "completed"),
    });

    expect(await kinds()).toEqual(["completed"]);
    expect([...jar.keys()].filter((name) => name.includes("_n_"))).toEqual([]);
  });

  it("控えの番号を入れると合わせた上限を超えるなら、番号より先に、ほかの操作の名前を捨てる", async () => {
    await sentWide("op-0", 400, true);
    await sentWide("op-1", 400);
    await sentWide("op-3", 330);
    const ticket = await sentWide("op-2", 2);
    expect(await labels()).toHaveLength(1);

    await sendRecorded({ name: "op-2", stopsOutdated: false }, ticket, {
      run: reporting("sent", "completed"),
      receiptOf: () => "R".repeat(550),
    });

    expect((await stored()).at(-1)?.record).toMatchObject({ receipt: "R".repeat(550) });
    expect(await labels()).toEqual([]);
  });

  it("名前を捨てても控えの番号が入らなければ、名前も番号も残さずに、成立を記録する", async () => {
    await sentWide("op-0", 400, true);
    await sentWide("op-1", 400);
    await sentWide("op-3", 400);
    const ticket = await sentWide("op-2", 2);
    expect(await labels()).toHaveLength(1);

    await sendRecorded({ name: "op-2", stopsOutdated: false }, ticket, {
      run: reporting("sent", "completed"),
      receiptOf: () => "R".repeat(550),
    });

    expect((await stored()).at(-1)?.record).toMatchObject({ kind: "completed", receipt: null });
    expect(await labels()).toEqual([]);
  });

  it("定まらない試みの後に成立したら、成立とする", async () => {
    expect(await send(await reserved(), "sent", "sent", "completed")).toMatchObject({
      status: "completed",
    });
    expect(await kinds()).toEqual(["completed"]);
  });

  it.each([
    ["1 度も送っていなければ", [], false],
    ["どの試みも確かに拒まれたなら", ["sent", "refused", "sent", "refused"], true],
  ] as const)("%s、記録を消し、送ったかどうかを返す", async (_, reports, isSent) => {
    expect(await send(await reserved(), ...reports)).toEqual({
      status: "failed",
      value: "応答",
      isOpen: false,
      isResent: false,
      isSent,
      view: { state: "none", marks: [] },
    });
    expect(jar.size).toBe(0);
  });

  it.each([
    ["結果の定まらない試みがあれば", ["sent"]],
    ["定まらない試みの後に拒まれても", ["sent", "sent", "refused"]],
  ] as const)("%s、記録を残す", async (_, reports) => {
    const ticket = await reserved();

    expect(await send(ticket, ...reports)).toMatchObject({
      status: "failed",
      isOpen: true,
      isSent: true,
      view: { state: "sent", ref: ticket.ref },
    });
    expect(await kinds()).toEqual(["sent"]);
  });

  it("内容を見せる操作では、結果が分からない失敗と一緒に、記録した内容を返す", async () => {
    const ticket = await reserve(GRANT, screen(), { ...CONTENT, labels: LABELS });
    if (ticket.status !== "reserved") throw new Error("止まりました");

    expect(
      await sendRecorded(
        GRANT,
        { ...page, ref: ticket.ref, attempt: ticket.attempt },
        { run: reporting("sent") },
      ),
    ).toMatchObject({
      isOpen: true,
      view: { disclosed: { content: CONTENT.content, labels: LABELS } },
    });
  });

  it("送り直した回が拒まれても、記録を残す", async () => {
    const { ref } = await reserved();
    const again = await reserveResend(TRANSFER, pageShowing(ref));
    if (again.status !== "reserved") throw new Error("止まりました");

    expect(
      await send({ person: "person-1", known: [], ref, attempt: again.attempt }, "sent", "refused"),
    ).toMatchObject({ isOpen: true, isResent: true });
  });

  it("送り直しを送る前に失敗したら、送っていないと返し、前の送信の記録を残す", async () => {
    const { ref } = await reserved();
    const again = await reserveResend(TRANSFER, pageShowing(ref));
    if (again.status !== "reserved") throw new Error("止まりました");

    expect(
      await send({ person: "person-1", known: [], ref, attempt: again.attempt }),
    ).toMatchObject({ isOpen: true, isResent: true, isSent: false });
    expect(await kinds()).toEqual(["sent"]);
  });

  // ----- 異常系 -----
  it.each(HALTS)("%s、送らずに止める", async (_, person, halt) => {
    const ticket = await reserved();
    const run = vi.fn(reporting());
    identifyPerson.mockResolvedValue(person);

    expect(await sendRecorded(TRANSFER, ticket, { run })).toEqual(halt);
    expect(run).not.toHaveBeenCalled();
  });

  it("記録がブラウザから届いていなければ、送らずに止める", async () => {
    const ticket = await reserved();
    jar.clear();
    const run = vi.fn(reporting());

    expect(await sendRecorded(TRANSFER, ticket, { run })).toMatchObject({
      stop: "record-missing",
      view: { state: "none" },
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("送る手順が何も送らずに終えたら、記録を消す", async () => {
    const ticket = await reserved();

    expect(await sendRecorded(TRANSFER, ticket, { run: reporting() })).toMatchObject({
      status: "failed",
      isOpen: false,
      view: { state: "none" },
    });
    expect(await kinds()).toEqual([]);
  });

  it.each([
    [TRANSFER, 0],
    [TOP_UP, 1],
  ])("画面の知らない成立があるとき、%j を送るのは %i 回", async (operation, times) => {
    const other = shown(operation.name, "person-1", NOW, 0);
    await place(other);
    const ticket = await reserved(operation, { known: [other.record.ref] });
    const run = vi.fn(reporting("sent", "completed"));

    await sendRecorded(operation, { ...ticket, known: [] }, { run });

    expect(run).toHaveBeenCalledTimes(times);
    expect(await kinds()).toEqual(times === 0 ? ["shown"] : ["shown", "completed"]);
  });

  it("23 時間を過ぎた送信は、送らずに記録を残す", async () => {
    const ticket = await reserved();
    vi.setSystemTime(NOW + 23 * 3_600_000);

    expect(await send(ticket, "sent", "completed")).toMatchObject({ stop: "expired" });
    expect(await kinds()).toEqual(["sent"]);
  });

  it.each([
    ["成立した後に", ["sent", "completed"], ["completed"]],
    ["結果が分からないまま", ["sent"], ["sent"]],
    ["送る前に", [], []],
  ] as const)("%s投げられても、分かったことを記録してから投げ直す", async (_, reports, left) => {
    const ticket = await reserved();
    const failure = new Error("後始末に失敗");
    const run = async (observed: RecordedSend) => {
      await reporting(...reports)(observed);
      throw failure;
    };

    await expect(sendRecorded(TRANSFER, ticket, { run })).rejects.toBe(failure);
    expect(await kinds()).toEqual(left);
  });
});

describe("endRecord", () => {
  // ----- 正常系 -----
  it("画面が見せていた操作を終わらせ、終わらせた後の状態を返す", async () => {
    const { ref } = await reserved();

    expect(await endRecord(TRANSFER, "person-1", [ref])).toEqual({
      status: "ended",
      view: { state: "none", marks: [] },
    });
    expect(await kinds()).toEqual(["ended"]);
  });

  it("画面が見せていない操作は残す", async () => {
    const { ref } = await reserved();

    expect(await endRecord(TRANSFER, "person-1", ["ほかの操作"])).toMatchObject({
      view: { state: "sent", ref },
    });
  });

  // ----- 異常系 -----
  it.each(HALTS)("%s、終わらせない", async (_, person, halt) => {
    const { ref } = await reserved();
    identifyPerson.mockResolvedValue(person);

    expect(await endRecord(TRANSFER, "person-1", [ref])).toEqual(halt);
    expect(await kinds()).toEqual(["sent"]);
  });
});

describe("acknowledge", () => {
  const proofOf = (ref: string, over: object = {}) =>
    sealProof({ operation: "transfer", ref, person: "person-1", receipt: null, ...over });

  // ----- 正常系 -----
  it("成立した記録を、見せた記録に替える", async () => {
    const ticket = await reserved();
    await send(ticket, "sent", "completed");

    await acknowledge({ operation: "transfer", ref: ticket.ref });

    expect(await stored()).toMatchObject([{ record: { kind: "shown", ref: ticket.ref } }]);
  });

  it("成立の返事が届かず「送った」が残っていても、証拠があれば見せた記録に替える", async () => {
    const ticket = await reserved();

    await acknowledge({
      operation: "transfer",
      ref: "証拠と違う操作",
      proof: await proofOf(ticket.ref),
    });

    expect(await stored()).toMatchObject([{ record: { kind: "shown", ref: ticket.ref } }]);
  });

  it("期限の切れた証拠でも、成立した記録があれば受ける", async () => {
    const ticket = await reserved();
    await send(ticket, "sent", "completed");
    const proof = await proofOf(ticket.ref);
    vi.setSystemTime(NOW + 601_000);

    await acknowledge({ operation: "transfer", ref: ticket.ref, proof });

    expect(await kinds()).toEqual(["shown"]);
  });

  // ----- 異常系 -----
  it.each([
    ["証拠が無い", undefined],
    ["読めない証拠の", "偽"],
    ["別の人の証拠の", { person: "person-2" }],
    ["別の操作の証拠の", { operation: "top-up" }],
  ])("%s知らせでは、結果の分からない記録を変えない", async (_, given) => {
    const { ref } = await reserved();
    const proof = typeof given === "object" ? await proofOf(ref, given) : given;

    await acknowledge({ operation: "transfer", ref, ...(proof === undefined ? {} : { proof }) });

    expect(await kinds()).toEqual(["sent"]);
  });

  it.each([[{ kind: "signed-out" }], [{ kind: "unidentified" }]])(
    "人が %j なら、何も変えない",
    async (person) => {
      const { ref } = await reserved();
      identifyPerson.mockResolvedValue(person);

      await acknowledge({ operation: "transfer", ref, proof: await proofOf(ref) });

      expect(await kinds()).toEqual(["sent"]);
    },
  );
});

describe("readView", () => {
  // ----- 正常系 -----
  it("人の照合値と、その操作だけの状態を返す", async () => {
    const { ref } = await reserved();

    expect(await readView(TRANSFER)).toMatchObject({
      person: "person-1",
      view: { state: "sent", ref },
    });
    expect(await readView(TOP_UP)).toEqual({
      person: "person-1",
      view: { state: "none", marks: [] },
    });
  });

  it("内容を見せる操作では、記録した内容と、最初に置いた名前を載せる", async () => {
    await reserve(GRANT, screen(), { ...CONTENT, labels: LABELS });

    expect(await readView(GRANT)).toMatchObject({
      view: { state: "sent", disclosed: { content: CONTENT.content, labels: LABELS } },
    });
  });

  it("同じ送信の名前が 2 つ届いたら、先に置いたほうを載せる", async () => {
    vi.setSystemTime(NOW + 1);
    await reserve(GRANT, screen(), { ...CONTENT, labels: [["name", "家電"]] });
    const later = [...jar];
    jar.clear();
    vi.setSystemTime(NOW);
    await reserve(GRANT, screen(), { ...CONTENT, labels: LABELS });
    const earlier = [...jar];
    jar.clear();
    for (const [name, value] of [...later, ...earlier]) jar.set(name, value);

    expect(await readView(GRANT)).toMatchObject({ view: { disclosed: { labels: LABELS } } });
  });

  it("同じ時刻に置いた名前が 2 つ届いたら、回の番号が先のほうを載せる", async () => {
    await reserve(GRANT, screen(), { ...CONTENT, labels: [["name", "家電"]] });
    const { records, labels: placed } = await readRecords();
    const earlier = placed.map((entry) => ({ ...entry, attempt: "-", labels: LABELS }));
    jar.clear();
    await writeRecords(EMPTY, { records, labels: [...placed, ...earlier] }, NOW);

    expect(await readView(GRANT)).toMatchObject({ view: { disclosed: { labels: LABELS } } });
  });

  it("同じキーで先に送った別の人がいても、本人の内容と名前だけを載せる", async () => {
    await reserve(GRANT, screen(), { ...CONTENT, labels: LABELS });
    const others = [...jar];
    jar.clear();
    vi.setSystemTime(NOW + 1);
    signIn("person-2");
    const own = { content: [["amount", "20"]], labels: [["name", "家電"]] } as const;
    await reserve(GRANT, { ...screen(), person: "person-2" }, { ...own, target: null });
    for (const [name, value] of others) jar.set(name, value);

    expect(await readView(GRANT)).toMatchObject({ view: { disclosed: own } });
    expect(
      await reserve(GRANT, { ...screen({ key: "key-2" }), person: "person-2" }, CONTENT),
    ).toMatchObject({ stop: "unsettled", view: { disclosed: own } });
  });

  it("同じ人が同じキーで別の操作も送っていても、その操作の名前だけを載せる", async () => {
    const other = { ...GRANT, name: "gift" };
    await reserve(GRANT, screen(), { ...CONTENT, labels: LABELS });
    await reserve(other, screen(), { ...CONTENT, labels: [["name", "家電"]] });

    expect(await readView(GRANT)).toMatchObject({ view: { disclosed: { labels: LABELS } } });
    expect(await readView(other)).toMatchObject({
      view: { disclosed: { labels: [["name", "家電"]] } },
    });
  });

  it("名前が残っていなければ、空の名前と一緒に内容を載せる", async () => {
    await reserve(GRANT, screen(), CONTENT);

    expect(await readView(GRANT)).toMatchObject({
      view: { disclosed: { content: CONTENT.content, labels: [] } },
    });
  });

  it("内容を見せない操作では、記録した内容を載せない", async () => {
    await reserved();

    expect((await readView(TRANSFER))?.view).not.toHaveProperty("disclosed");
  });

  it("成立した後と、終わらせた後は、記録した内容を載せない", async () => {
    const first = await reserve(GRANT, screen(), CONTENT);
    if (first.status !== "reserved") throw new Error("止まりました");
    await endRecord(GRANT, "person-1", [first.ref]);
    expect((await readView(GRANT))?.view).toEqual({ state: "none", marks: [] });

    const second = await reserve(GRANT, screen({ key: "key-2" }), CONTENT);
    if (second.status !== "reserved") throw new Error("止まりました");
    await sendRecorded(
      GRANT,
      { ...page, ref: second.ref, attempt: second.attempt },
      { run: reporting("sent", "completed") },
    );
    const view = (await readView(GRANT))?.view;
    expect(view?.state).toBe("completed");
    expect(view).not.toHaveProperty("disclosed");
  });

  it("2 つの操作が並んでいれば、どちらの内容も載せない", async () => {
    await reserve(GRANT, screen(), CONTENT);
    const kept = [...jar];
    jar.clear();
    await reserve(GRANT, screen({ key: "key-2" }), CONTENT);
    for (const [name, value] of kept) jar.set(name, value);

    const view = (await readView(GRANT))?.view;
    expect(view?.state).toBe("parallel");
    expect(view).not.toHaveProperty("disclosed");
  });

  it("別の人の記録は、あることも見せない", async () => {
    await reserved();
    signIn("person-2");

    expect(await readView(TRANSFER)).toEqual({
      person: "person-2",
      view: { state: "none", marks: [] },
    });
  });

  // ----- 異常系 -----
  it.each([[{ kind: "signed-out" }], [{ kind: "unidentified" }]])(
    "人が %j なら null にする",
    async (person) => {
      identifyPerson.mockResolvedValue(person);

      expect(await readView(TRANSFER)).toBeNull();
    },
  );
});
