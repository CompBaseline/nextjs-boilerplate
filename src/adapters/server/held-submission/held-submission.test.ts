import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readHeld } from "@/model/held-submission/held-value";
import { SESSION_ROLE } from "@/model/session";

import {
  checkHeld,
  findHeldSeat,
  heldKeyFor,
  openHeld,
  sealHeld,
  sweepHeld,
} from "./held-submission";

const auth = vi.hoisted(() => ({
  identifyPerson: vi.fn(),
  identifyRegistrant: vi.fn(),
  verifySession: vi.fn(),
}));
const findRegistration = vi.hoisted(() => vi.fn()); // sample:line
const getAuthConfig = vi.hoisted(() => vi.fn());

vi.mock("../auth/session", () => auth);
vi.mock("../api/users", () => ({ findRegistration })); // sample:line
vi.mock("@/config/auth/auth.server", () => ({ getAuthConfig }));
vi.mock("@/model/held-submission/operations", () => ({
  heldOperationRule: (operation: string) => {
    if (operation === "send") return { sender: "member", hasTarget: false };
    if (operation === "manage") return { sender: "admin", hasTarget: true };
    if (operation === "manage-other") return { sender: "admin", hasTarget: true };
    if (operation === "join") return { sender: "registrant", hasTarget: false };

    return null;
  },
}));

const NOW = 1_800_000_000_000;
const LIMIT_MS = 23 * 60 * 60 * 1000;
const PERSON = "p".repeat(22);
const OTHER = "q".repeat(22);
const CONTENT = [["body", "本文"]] as const;

const SEND = { operation: "send", target: null, person: PERSON };
const MANAGE = { operation: "manage", target: "target-1", person: PERSON };
const JOIN = { operation: "join", target: null, person: PERSON };
type Subject = typeof SEND | typeof MANAGE;

const signedInAs = (reference: string) => ({ kind: "identified", reference });
const signIn = (reference: string, role: string = SESSION_ROLE.user) => {
  auth.identifyPerson.mockResolvedValue(signedInAs(reference));
  auth.verifySession.mockResolvedValue({ userId: "user-1", role, expiresAt: new Date(NOW) });
};
const sealed = async (subject: Subject) => {
  const result = await sealHeld({ ...subject, key: "key-1", content: CONTENT });
  if (result.kind !== "sealed") throw new Error(`封をできませんでした: ${result.kind}`);

  return result;
};
const held = async (subject: Subject) => {
  const { key, value } = await sealed(subject);

  return { ...subject, heldKey: key, seal: value.seal };
};
const askToJoin = async () => {
  auth.identifyPerson.mockResolvedValue({ kind: "signed-out" });
  auth.identifyRegistrant.mockResolvedValue(signedInAs(PERSON));

  return held(JOIN);
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.resetAllMocks();
  getAuthConfig.mockReturnValue({ sessionSecret: "secret" });
  auth.identifyRegistrant.mockResolvedValue({ kind: "signed-out" });
  findRegistration.mockResolvedValue("unregistered"); // sample:line
  signIn(PERSON);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("sealHeld", () => {
  // ----- 正常系 -----
  it("いまの時刻の 1 回目として封をし、画面が読める値と保存キーを返す", async () => {
    const { key, value } = await sealed(SEND);

    expect(value).toMatchObject({ at: NOW, round: 1 });
    expect(key).toBe(await heldKeyFor(PERSON, "send", null));
  });

  it("封の外に、内容もキーも対象も出さない", async () => {
    signIn(PERSON, SESSION_ROLE.admin);

    const result = JSON.stringify(await sealed(MANAGE));

    for (const hidden of ["本文", "key-1", "target-1"]) expect(result).not.toContain(hidden);
  });

  it("登録の途中の人は、登録の送信に封をできる", async () => {
    auth.identifyPerson.mockResolvedValue({ kind: "signed-out" });
    auth.identifyRegistrant.mockResolvedValue(signedInAs(PERSON));

    expect((await sealHeld({ ...JOIN, key: "key-1", content: CONTENT })).kind).toBe("sealed");
  });

  // ----- 異常系 -----
  it.each([
    ["知らない操作", { ...SEND, operation: "unknown" }],
    ["要る対象が無い", { ...MANAGE, target: null }],
    ["要らない対象がある", { ...SEND, target: "target-1" }],
  ])("%s頼みは malformed にする", async (_, subject) => {
    expect(await sealHeld({ ...subject, key: "key-1", content: CONTENT })).toEqual({
      kind: "malformed",
    });
  });

  it.each([
    ["ログインしていない", { kind: "signed-out" }, PERSON],
    ["誰かを言い切れない", { kind: "unidentified" }, PERSON],
    ["別の人", signedInAs(OTHER), PERSON],
    ["画面を開いた人の値が無い", signedInAs(PERSON), undefined],
  ])("%sなら、封をしない", async (_, signedIn, person) => {
    auth.identifyPerson.mockResolvedValue(signedIn);

    expect(await sealHeld({ ...SEND, person, key: "key-1", content: CONTENT })).toEqual({
      kind: "person-mismatch",
    });
  });

  it("登録の途中の人は、ほかの操作に封をできない", async () => {
    auth.identifyPerson.mockResolvedValue({ kind: "signed-out" });
    auth.identifyRegistrant.mockResolvedValue(signedInAs(PERSON));

    expect((await sealHeld({ ...SEND, key: "key-1", content: CONTENT })).kind).toBe(
      "person-mismatch",
    );
  });

  it("登録の済んだ人は、登録の送信に封をできない", async () => {
    expect((await sealHeld({ ...JOIN, key: "key-1", content: CONTENT })).kind).toBe(
      "person-mismatch",
    );
  });

  it("管理の操作は、管理の役割が無ければ forbidden にする", async () => {
    expect(await sealHeld({ ...MANAGE, key: "key-1", content: CONTENT })).toEqual({
      kind: "forbidden",
    });
  });
});

describe("openHeld", () => {
  const opened = { kind: "opened", key: "key-1", content: CONTENT };

  // ----- 正常系 -----
  it("封をした人に、キーと内容を返す", async () => {
    expect(await openHeld(await held(SEND))).toEqual(opened);
  });

  it("管理の操作は、管理の役割を持つ同じ人に返す", async () => {
    signIn(PERSON, SESSION_ROLE.admin);

    expect(await openHeld(await held(MANAGE))).toEqual(opened);
  });

  it("期限の 1 ミリ秒前までは開け、ちょうどからは expired にする", async () => {
    const asked = await held(SEND);

    vi.setSystemTime(NOW + LIMIT_MS - 1);
    expect(await openHeld(asked)).toEqual(opened);
    vi.setSystemTime(NOW + LIMIT_MS);
    expect(await openHeld(asked)).toEqual({ kind: "expired" });
  });

  it("封をした側より 1 時間遅れた時計でも、24 時間より前に expired にする", async () => {
    const asked = await held(SEND);
    const hourMs = 60 * 60 * 1000;
    const slow = (elapsed: number) => vi.setSystemTime(NOW + elapsed - hourMs);

    slow(24 * hourMs - 1);
    expect(await openHeld(asked)).toEqual(opened);
    slow(24 * hourMs);
    expect(await openHeld(asked)).toEqual({ kind: "expired" });
  });

  it("登録の送信は、登録の途中の人に返す", async () => {
    expect(await openHeld(await askToJoin())).toEqual(opened);
  });

  it("登録の送信は、通常のログインになった後も、同じ人なら人が違うと答えない", async () => {
    const asked = await askToJoin();
    auth.identifyRegistrant.mockResolvedValue({ kind: "signed-out" });
    signIn(PERSON);

    expect(await openHeld(asked)).toEqual(opened);
  });

  // sample:begin
  it.each(["ready", "registered"])("登録の状態が %s なら settled にする", async (status) => {
    const asked = await askToJoin();
    findRegistration.mockResolvedValue(status);

    expect(await openHeld(asked)).toEqual({ kind: "settled" });
  });

  it("登録を終えて通常のログインになった同じ人にも settled と答える", async () => {
    const asked = await askToJoin();
    auth.identifyRegistrant.mockResolvedValue({ kind: "signed-out" });
    signIn(PERSON);
    findRegistration.mockResolvedValue("registered");

    expect(await openHeld(asked)).toEqual({ kind: "settled" });
  });
  // sample:end

  // ----- 異常系 -----
  // sample:begin
  it("登録の状態がログインしていないと読めたら、人が違うものとして断る", async () => {
    const asked = await askToJoin();
    findRegistration.mockResolvedValue("unauthenticated");

    expect(await openHeld(asked)).toEqual({ kind: "person-mismatch" });
  });

  it("登録の状態を取り直せなければ、期限を過ぎていても、その失敗を投げる", async () => {
    const asked = await askToJoin();
    const failure = new Error("取り直せません");
    vi.setSystemTime(NOW + LIMIT_MS);
    findRegistration.mockRejectedValue(failure);

    await expect(openHeld(asked)).rejects.toBe(failure);
  });
  // sample:end

  it("登録の送信は、どのログインも無くなれば返さない", async () => {
    const asked = await askToJoin();
    auth.identifyRegistrant.mockResolvedValue({ kind: "signed-out" });

    expect(await openHeld(asked)).toEqual({ kind: "person-mismatch" });
  });

  it("操作と対象の組が合わない頼みは malformed にする", async () => {
    const asked = await held(SEND);

    expect(await openHeld({ ...asked, target: "target-1" })).toEqual({ kind: "malformed" });
  });

  it.each([
    ["ログインしていない", { kind: "signed-out" }],
    ["誰かを言い切れない", { kind: "unidentified" }],
    ["別の人", signedInAs(OTHER)],
  ])("封をした後に%s状態になれば、中身を返さない", async (_, signedIn) => {
    const asked = await held(SEND);
    expect((await openHeld(asked)).kind).toBe("opened");
    auth.identifyPerson.mockResolvedValue(signedIn);

    expect(await openHeld(asked)).toEqual({ kind: "person-mismatch" });
  });

  it("開かない理由を分けずに withheld と答え、期限を過ぎていても expired と言わない", async () => {
    signIn(PERSON, SESSION_ROLE.admin);
    const mine = await held(MANAGE);
    const plain = await held(SEND);
    const anotherTarget = await held({ ...MANAGE, target: "target-2" });
    const anotherOperation = await held({ ...MANAGE, operation: "manage-other" });
    signIn(OTHER, SESSION_ROLE.admin);
    const others = await held({ ...MANAGE, person: OTHER });
    signIn(PERSON, SESSION_ROLE.admin);
    vi.setSystemTime(NOW + LIMIT_MS);

    const answers = await Promise.all(
      [
        { ...mine, seal: "broken" },
        { ...mine, seal: others.seal },
        { ...mine, seal: plain.seal },
        { ...mine, seal: anotherTarget.seal },
        { ...mine, seal: anotherOperation.seal },
        { ...mine, heldKey: anotherTarget.heldKey },
      ].map(openHeld),
    );

    expect(answers).toEqual(answers.map(() => ({ kind: "withheld" })));
    expect(await openHeld(mine)).toEqual({ kind: "expired" });
  });

  it("管理の役割を失った人には forbidden と答える", async () => {
    signIn(PERSON, SESSION_ROLE.admin);
    const asked = await held(MANAGE);
    expect((await openHeld(asked)).kind).toBe("opened");
    signIn(PERSON);

    expect(await openHeld(asked)).toEqual({ kind: "forbidden" });
  });

  it("鍵を替えた後は withheld と答え、期限を過ぎていても expired と言わない", async () => {
    const asked = await held(SEND);
    getAuthConfig.mockReturnValue({ sessionSecret: "another" });
    vi.setSystemTime(NOW + LIMIT_MS);

    expect(await openHeld(asked)).toEqual({ kind: "withheld" });
  });

  it("鍵を読めなければ、答えずに投げる", async () => {
    const asked = await held(SEND);
    const failure = new Error("設定を読めません");
    getAuthConfig.mockImplementation(() => {
      throw failure;
    });

    await expect(openHeld(asked)).rejects.toBe(failure);
  });
});

describe("findHeldSeat", () => {
  // ----- 正常系 -----
  it("いま送れる人と、その人の保存キーを返す", async () => {
    expect(await findHeldSeat("send")).toEqual({
      person: PERSON,
      heldKey: await heldKeyFor(PERSON, "send", null),
    });
    expect(await findHeldSeat("manage", "target-1")).toEqual({
      person: PERSON,
      heldKey: await heldKeyFor(PERSON, "manage", "target-1"),
    });
  });

  // ----- 異常系 -----
  it.each([
    ["ログインしていなければ", { kind: "signed-out" }, "send"],
    ["誰かを言い切れなければ", { kind: "unidentified" }, "send"],
    ["操作と対象の組が合わなければ", signedInAs(PERSON), "manage"],
  ])("%s、どこも指さない", async (_, signedIn, operation) => {
    auth.identifyPerson.mockResolvedValue(signedIn);

    expect(await findHeldSeat(operation)).toEqual({ person: "", heldKey: "" });
  });
});

describe("checkHeld", () => {
  const SENT = { operation: "send", target: null, key: "key-1" };

  // ----- 正常系 -----
  it("本人の、同じキーの封なら、封の中の内容を返す", async () => {
    const { value } = await sealed(SEND);

    expect(await checkHeld({ ...SENT, seal: value.seal })).toEqual({
      kind: "sendable",
      content: CONTENT,
    });
  });

  it("期限の 1 ミリ秒前までは送れ、ちょうどからは expired にする", async () => {
    const { seal } = (await sealed(SEND)).value;

    vi.setSystemTime(NOW + LIMIT_MS - 1);
    expect((await checkHeld({ ...SENT, seal })).kind).toBe("sendable");

    vi.setSystemTime(NOW + LIMIT_MS);
    expect(await checkHeld({ ...SENT, seal })).toEqual({ kind: "expired" });
  });

  // ----- 異常系 -----
  it.each([
    ["キーが違う", { key: "key-2" }],
    ["キーが無い", { key: null }],
    ["操作が違う", { operation: "join" }],
    ["知らない操作の", { operation: "unknown" }],
    ["対象が違う", { operation: "manage", target: "target-1" }],
    ["封が開かない", { seal: "broken" }],
  ])("%s送信は、期限を過ぎていても mismatched にする", async (_, change) => {
    const { seal } = (await sealed(SEND)).value;
    vi.setSystemTime(NOW + LIMIT_MS);

    expect(await checkHeld({ ...SENT, seal, ...change })).toEqual({ kind: "mismatched" });
  });

  it.each([
    ["対象", { target: "target-2" }],
    ["操作", { operation: "manage-other" }],
  ])("%sだけが違う送信も、本人の同じキーの封であっても mismatched にする", async (_, change) => {
    signIn(PERSON, SESSION_ROLE.admin);
    const { seal } = (await sealed(MANAGE)).value;
    const sent = { operation: "manage", target: "target-1", key: "key-1", seal };
    expect((await checkHeld(sent)).kind).toBe("sendable");

    expect(await checkHeld({ ...sent, ...change })).toEqual({ kind: "mismatched" });
  });

  it("封をした人と、いまの人が違えば person-mismatch にする", async () => {
    const { seal } = (await sealed(SEND)).value;
    signIn(OTHER);

    expect(await checkHeld({ ...SENT, seal })).toEqual({ kind: "person-mismatch" });
  });
});

describe("sweepHeld", () => {
  // ----- 正常系 -----
  it("頼まれた順に、期限を過ぎた物だけを消してよいと答える", () => {
    expect(sweepHeld([NOW - LIMIT_MS, NOW - LIMIT_MS + 1, NOW + 1, 0])).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });

  it("鍵も、ログインしている人も読まない", () => {
    getAuthConfig.mockImplementation(() => {
      throw new Error("設定を読めません");
    });

    expect(sweepHeld([NOW - LIMIT_MS + 1])).toEqual([false]);
    expect(auth.identifyPerson).not.toHaveBeenCalled();
    expect(auth.identifyRegistrant).not.toHaveBeenCalled();
    expect(auth.verifySession).not.toHaveBeenCalled();
  });
});

describe("heldKeyFor", () => {
  // ----- 正常系 -----
  it.each([
    ["対象の無い操作", "send", null],
    ["対象のある操作", "manage", "target-1"],
  ])("%sのキーを、画面が読める形で作る", async (_, operation, target) => {
    const key = await heldKeyFor(PERSON, operation, target);

    expect(readHeld(key, JSON.stringify({ v: 1, at: 0, round: 1, seal: "" })).kind).toBe(
      "readable",
    );
    expect(await heldKeyFor(PERSON, operation, target)).toBe(key);
  });

  it("対象が違えば、別のキーにする", async () => {
    expect(await heldKeyFor(PERSON, "manage", "target-1")).not.toBe(
      await heldKeyFor(PERSON, "manage", "target-2"),
    );
  });
});
