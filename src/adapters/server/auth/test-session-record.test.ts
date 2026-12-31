import { describe, expect, it } from "vitest";

import { SESSION_ROLE } from "@/model/session";

import { toDevelopmentSessionRecord, toTestSessionRecord } from "./test-session-record";

describe("toTestSessionRecord", () => {
  // ----- 正常系 -----
  it("指定した身元で session を組む", () => {
    const record = toTestSessionRecord({
      subject: "user-jane-smith",
      role: SESSION_ROLE.admin,
      expiresInSeconds: 3600,
    });

    expect(record.session).toMatchObject({
      userId: "user-jane-smith",
      role: SESSION_ROLE.admin,
    });
  });

  it("指定した秒数で失効させる", () => {
    const before = Date.now();

    const record = toTestSessionRecord({
      subject: "user-1",
      role: SESSION_ROLE.user,
      expiresInSeconds: 120,
    });

    expect(record.session.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 120 * 1000);
    expect(record.session.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 120 * 1000);
  });

  it("トークンを渡されたら、それを Bearer として持たせる", () => {
    const record = toTestSessionRecord({
      subject: "user-1",
      role: SESSION_ROLE.user,
      expiresInSeconds: 3600,
      accessToken: "provided-access-token",
    });

    expect(record).toMatchObject({ accessToken: "provided-access-token" });
  });

  it("subject を辿れる形でトークンを組む", () => {
    const record = toTestSessionRecord({
      subject: "user-1",
      role: SESSION_ROLE.user,
      expiresInSeconds: 3600,
    });

    expect(record).toMatchObject({
      accessToken: "test-access-token:user-1",
      idToken: "test-id-token:user-1",
    });
  });
});

describe("toDevelopmentSessionRecord", () => {
  const spec = { subject: "user/1", role: SESSION_ROLE.user, expiresInSeconds: 120 };
  it("登録指定が無い場合は通常の身元と資格情報を返す", () => {
    expect(toDevelopmentSessionRecord(spec)).toMatchObject({
      session: { userId: spec.subject, role: spec.role },
      accessToken: "test-access-token:user/1",
      idToken: "test-id-token:user/1",
    });
  });

  // sample:begin
  it("登録を指定すると試行と復帰先を持つ登録用の身元を返す", () => {
    expect(
      toDevelopmentSessionRecord({ ...spec, registration: "eligible" }, "attempt", "/settings"),
    ).toMatchObject({
      session: {
        userId: spec.subject,
        role: null,
        registration: "eligible",
        attempt: "attempt",
        returnUrl: "/settings",
      },
      accessToken: `test-registration:eligible:${spec.role}:user%2F1`,
    });
  });

  it("登録を指定しても、明示した Bearer は通常の身元とともに保持する", () => {
    expect(
      toDevelopmentSessionRecord({ ...spec, registration: "eligible", accessToken: "provided" }),
    ).toMatchObject({
      session: { role: spec.role },
      accessToken: "provided",
    });
  });
  // sample:end
});
