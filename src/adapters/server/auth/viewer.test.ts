import { beforeEach, describe, expect, it, vi } from "vitest";

import { findAppError } from "@/errors/app-error";
import { resolveErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import type { ScreenViewer } from "@/model/viewer";

import type { Requester, SignedInPerson } from "./session";

const { identifyPerson, readRequester } = vi.hoisted(() => ({
  identifyPerson: vi.fn<() => Promise<SignedInPerson>>(),
  readRequester: vi.fn<() => Promise<Requester>>(),
}));

vi.mock("./session", () => ({ identifyPerson, readRequester }));

import { OTHER_PERSON, SCREEN_PERSON } from "@/model/viewer.fixture";
import { assertViewer, authorizeViewer, readViewer } from "./viewer";

const TOKEN = "access-token";
const GUEST: ScreenViewer = { kind: "guest", reference: "guest-reference-000001" };
const NEW_GUEST: ScreenViewer = { kind: "guest", reference: null };

const SAME: Requester = {
  kind: "identified",
  reference: SCREEN_PERSON.reference,
  accessToken: TOKEN,
};
const OTHER: Requester = { ...SAME, reference: OTHER_PERSON.reference };
const UNIDENTIFIED: Requester = { kind: "unidentified" };
const SIGNED_OUT: Requester = { kind: "signed-out" };

const CHANGED = {
  kind: ErrorKind.VIEWER_CHANGED,
  message: "ログインしている人が変わったため、送っていません。画面を読み込み直してください。",
};
const NOT_IDENTIFIED = {
  kind: ErrorKind.VIEWER_CHANGED,
  message: "ログインしている人を確かめられないため、送っていません。ログインし直してください。",
};
const NOT_SIGNED_IN = {
  kind: ErrorKind.UNAUTHENTICATED,
  message: "ログインしていません。ログインし直してください。",
};
const UNREADABLE = {
  kind: ErrorKind.VIEWER_CHANGED,
  message: "操作を受け付けられませんでした。画面を読み込み直してください。",
};

/** 送れなかった理由を、分類と画面に出す文で受け取る。 */
async function refusalOf(pending: Promise<unknown>) {
  try {
    await pending;
  } catch (error) {
    return { kind: findAppError(error)?.kind, message: resolveErrorMeta(error)?.message };
  }

  return null;
}

beforeEach(() => {
  readRequester.mockReset();
  identifyPerson.mockReset();
});

describe("authorizeViewer", () => {
  // ----- 正常系 -----
  it("画面を開いた人といまの人が同じなら、その人の資格情報を返す", async () => {
    readRequester.mockResolvedValue(SAME);

    await expect(authorizeViewer(SCREEN_PERSON)).resolves.toBe(TOKEN);
  });

  it("人と資格情報を、1 回の読み取りから取る", async () => {
    readRequester.mockResolvedValue(SAME);

    await authorizeViewer(SCREEN_PERSON);

    expect(readRequester).toHaveBeenCalledOnce();
  });

  it.each([
    { name: "同じゲスト", viewer: GUEST, reference: GUEST.reference },
    { name: "見分ける値をまだ持たないゲスト", viewer: NEW_GUEST, reference: null },
  ])("$name のままなら、資格情報なしで通す", async ({ viewer, reference }) => {
    readRequester.mockResolvedValue(SIGNED_OUT);

    await expect(authorizeViewer(viewer, { reference })).resolves.toBeNull();
  });

  // ----- 異常系 -----
  it.each([
    { name: "別の人", viewer: SCREEN_PERSON, requester: OTHER, refusal: CHANGED },
    {
      name: "言い切れない人",
      viewer: SCREEN_PERSON,
      requester: UNIDENTIFIED,
      refusal: NOT_IDENTIFIED,
    },
    {
      name: "ログインしていない人",
      viewer: SCREEN_PERSON,
      requester: SIGNED_OUT,
      refusal: NOT_SIGNED_IN,
    },
  ])("人が開いた画面で、いまが$nameなら送らせない", async ({ viewer, requester, refusal }) => {
    readRequester.mockResolvedValue(requester);

    expect(await refusalOf(authorizeViewer(viewer))).toEqual(refusal);
    expect(await refusalOf(authorizeViewer(viewer, { reference: null }))).toEqual(refusal);
  });

  it.each([SAME, UNIDENTIFIED, SIGNED_OUT])(
    "誰が開いたかを言い切れない画面からは、いまが $kind でも送らせない",
    async (requester) => {
      readRequester.mockResolvedValue(requester);

      expect(
        await refusalOf(authorizeViewer({ kind: "unidentified" }, { reference: null })),
      ).toEqual(NOT_IDENTIFIED);
    },
  );

  it.each([SAME, UNIDENTIFIED, SIGNED_OUT])(
    "読めない値からは、いまが $kind でも送らせない",
    async (requester) => {
      readRequester.mockResolvedValue(requester);

      expect(await refusalOf(authorizeViewer({ kind: "unreadable" }, { reference: null }))).toEqual(
        UNREADABLE,
      );
    },
  );

  it.each([
    { name: "ログインしていた", requester: SAME, refusal: CHANGED },
    { name: "言い切れない", requester: UNIDENTIFIED, refusal: NOT_IDENTIFIED },
    { name: "別のゲストだった", requester: SIGNED_OUT, refusal: UNREADABLE },
  ])("ゲストが開いた画面で、いまが$nameなら送らせない", async ({ requester, refusal }) => {
    readRequester.mockResolvedValue(requester);

    expect(await refusalOf(authorizeViewer(GUEST, { reference: null }))).toEqual(refusal);
  });

  it.each([
    { name: "ログインしていない", requester: SIGNED_OUT, refusal: NOT_SIGNED_IN },
    { name: "ログインしていた", requester: SAME, refusal: CHANGED },
  ])(
    "ログインの要る要求は、ゲストが開いた画面からは、いまが$nameときも送らせない",
    async ({ requester, refusal }) => {
      readRequester.mockResolvedValue(requester);

      expect(await refusalOf(authorizeViewer(GUEST))).toEqual(refusal);
    },
  );
});

describe("assertViewer", () => {
  // ----- 正常系 -----
  it("画面を開いた人のままなら通す", async () => {
    readRequester.mockResolvedValue(SAME);

    await expect(assertViewer(SCREEN_PERSON)).resolves.toBeUndefined();
  });

  // ----- 異常系 -----
  it("別の人なら投げる", async () => {
    readRequester.mockResolvedValue(OTHER);

    expect(await refusalOf(assertViewer(SCREEN_PERSON))).toEqual(CHANGED);
  });
});

describe("readViewer", () => {
  // ----- 正常系 -----
  it.each([
    {
      person: { kind: "identified", reference: SCREEN_PERSON.reference },
      viewer: SCREEN_PERSON,
    },
    { person: { kind: "unidentified" }, viewer: { kind: "unidentified" } },
    { person: { kind: "signed-out" }, viewer: NEW_GUEST },
  ] as const)("$person.kind の人を、画面に持たせる形にする", async ({ person, viewer }) => {
    identifyPerson.mockResolvedValue(person);

    await expect(readViewer()).resolves.toEqual(viewer);
  });
});
