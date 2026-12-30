import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ReferencePatches } from "./stable-responses";

const STATUS = "getGetUsersMeRegistrationStatusResponseMock";
const ROLES = "getGetUsersMeRolesResponseMock";
const REGISTER = "getPostUsersResponseMock";

/** 記録を持つ主体の数の上限。 */
const RECORD_LIMIT = 1_000;

const GENERATED = { generated: true };

/** ケースごとに読み直した差し替えの表。登録の記録はモジュールが持つ。 */
let registrationPatches: ReferencePatches;

/** 差し替えを 1 つ引き、資格情報を付けた要求で呼ぶ。 */
function answer(name: string, credential: string): unknown {
  const patch = registrationPatches.get(name);

  if (patch === undefined) throw new Error(`表に宣言がありません: ${name}`);

  const request = new Request("https://api.test/", {
    headers: { authorization: `Bearer ${credential}` },
  });

  return patch(GENERATED, () => undefined, request);
}

/** 登録の状態を選ぶ資格情報。 */
function eligible(subject: string, role = "user"): string {
  return `test-registration:eligible:${role}:${subject}`;
}

/** 主体をまとめて登録する。 */
function registerMany(prefix: string, count: number): void {
  for (let index = 0; index < count; index += 1) {
    answer(REGISTER, eligible(`${prefix}-${index}`));
  }
}

describe("registrationPatches", () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ registrationPatches } = await import("./registration-status"));

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ----- 正常系 -----
  it("登録の応答は、生成されたものをそのまま返す", () => {
    expect(answer(REGISTER, eligible("as-is"))).toBe(GENERATED);
  });

  it("登録した主体は、24 時間だけ登録済みになる", () => {
    answer(REGISTER, eligible("expiring"));

    vi.advanceTimersByTime(86_400_000 - 1);
    expect(answer(STATUS, eligible("expiring"))).toEqual({ status: "registered" });

    vi.advanceTimersByTime(1);
    expect(answer(STATUS, eligible("expiring"))).toEqual({ status: "eligible" });
  });

  it("利用不可の主体は、登録しても利用不可のままになる", () => {
    const credential = "test-registration:unavailable:user:blocked";

    answer(REGISTER, credential);

    expect(answer(STATUS, credential)).toEqual({ status: "unavailable" });
  });

  it("管理者の資格情報には管理者の役割を、利用者の資格情報には空の役割を返す", () => {
    expect(answer(ROLES, eligible("boss", "admin"))).toEqual({
      roles: [{ code: "admin", name: "管理者" }],
    });
    expect(answer(ROLES, eligible("member"))).toEqual({ roles: [] });
  });

  it("登録の状態を選ばない資格情報には、生成された役割を返す", () => {
    expect(answer(ROLES, "test-access-token:member")).toBe(GENERATED);
  });

  it("資格情報の無い要求には、登録済みと、生成された役割を返す", () => {
    const request = new Request("https://api.test/");

    expect(registrationPatches.get(STATUS)?.(GENERATED, () => undefined, request)).toEqual({
      status: "registered",
    });
    expect(registrationPatches.get(ROLES)?.(GENERATED, () => undefined, request)).toBe(GENERATED);
  });

  it("要求を渡さない呼び方では、登録済みを返す", () => {
    expect(registrationPatches.get(STATUS)?.(GENERATED, () => undefined)).toEqual({
      status: "registered",
    });
  });

  it("記録が上限を超えたら、最も古い主体から忘れる", () => {
    answer(REGISTER, eligible("oldest"));
    registerMany("filler", RECORD_LIMIT - 1);
    expect(answer(STATUS, eligible("oldest"))).toEqual({ status: "registered" });

    answer(REGISTER, eligible("one-more"));
    expect(answer(STATUS, eligible("oldest"))).toEqual({ status: "eligible" });
    expect(answer(STATUS, eligible("filler-0"))).toEqual({ status: "registered" });
  });

  it("登録し直した主体は、新しい記録として数える", () => {
    answer(REGISTER, eligible("again"));
    answer(REGISTER, eligible("next"));
    registerMany("refill", RECORD_LIMIT - 2);

    answer(REGISTER, eligible("again"));
    answer(REGISTER, eligible("overflow"));

    expect(answer(STATUS, eligible("again"))).toEqual({ status: "registered" });
    expect(answer(STATUS, eligible("next"))).toEqual({ status: "eligible" });
  });
});
