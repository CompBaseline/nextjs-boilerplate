import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SCREEN_VIEWER_AS_HEADER,
  SCREEN_VIEWER_ATTEMPT_HEADER,
  SCREEN_VIEWER_HEADER,
  SCREEN_VIEWER_VALID_FOR_HEADER,
  type ViewedAs,
  type ViewerAnswer,
  type ViewerQuestion,
} from "@/model/viewer";

import { checkViewer } from "./viewer-check";

const PERSON: ViewerQuestion = { viewer: "person-1", viewedAs: "person", attempt: null };
const { signal } = new AbortController();

/** status と、応じた立場と、答えを使える間で答える。渡さない物は載せない。 */
function answering(status: number, answeredAs?: string, validFor?: string) {
  const headers = new Headers();
  if (validFor !== undefined) headers.set(SCREEN_VIEWER_VALID_FOR_HEADER, validFor);
  if (answeredAs !== undefined) headers.set(SCREEN_VIEWER_AS_HEADER, answeredAs);
  const fetched = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status, headers }));
  vi.stubGlobal("fetch", fetched);

  return fetched;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("checkViewer", () => {
  // ----- 正常系 -----
  it("人の値と立場を載せ、転送と保存を許さずに訊く", async () => {
    const fetched = answering(204, "person", "1500");

    expect(await checkViewer(PERSON, signal)).toEqual({ answer: "same", validForMs: 1500 });
    expect(fetched).toHaveBeenCalledOnce();
    const [path, init] = fetched.mock.calls[0] ?? [];
    expect(path).toBe("/api/submissions/who");
    expect(init).toMatchObject({ cache: "no-store", redirect: "error", signal });
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      [SCREEN_VIEWER_HEADER]: "person-1",
      [SCREEN_VIEWER_AS_HEADER]: "person",
    });
  });

  it("登録の画面なら、試行も載せる", async () => {
    const fetched = answering(204, "registration");

    await checkViewer({ ...PERSON, viewedAs: "registration", attempt: "attempt-1" }, signal);

    const headers = new Headers(fetched.mock.calls[0]?.[1]?.headers);
    expect(headers.get(SCREEN_VIEWER_ATTEMPT_HEADER)).toBe("attempt-1");
  });

  it.each<[number, ViewerAnswer]>([
    [401, "signed-out"],
    [403, "lapsed"],
    [412, "changed"],
  ])("訊いた立場についての %i を %s と読む", async (status, answer) => {
    answering(status, "admin");

    expect(await checkViewer({ ...PERSON, viewedAs: "admin" }, signal)).toEqual({ answer });
  });

  it.each<ViewedAs>(["person", "admin"])(
    "応じた立場の無い 412 は、%s として訊いたなら changed と読む",
    async (viewedAs) => {
      answering(412);

      expect(await checkViewer({ ...PERSON, viewedAs }, signal)).toEqual({ answer: "changed" });
    },
  );

  it.each([
    ["1500", 1500],
    ["0", 0],
  ])("同じ人という答えの、使える間（%s）を渡す", async (validFor, validForMs) => {
    answering(204, "person", validFor);

    expect(await checkViewer(PERSON, signal)).toEqual({ answer: "same", validForMs });
  });

  // sample:begin
  it("ログインしていない人についての答えは、使える間が無くてもそのまま読む", async () => {
    answering(204, "guest");

    expect(await checkViewer({ ...PERSON, viewedAs: "guest" }, signal)).toEqual({ answer: "same" });
  });
  // sample:end

  it("同じ人でない答えには、使える間を付けない", async () => {
    answering(412, "person", "1500");

    expect(await checkViewer(PERSON, signal)).toEqual({ answer: "changed" });
  });

  // ----- 異常系 -----
  it.each(["", "-1", "1.5", "soon"])(
    "同じ人という答えの、使える間を読めなければ（%s）、failed にする",
    async (validFor) => {
      answering(204, "person", validFor);

      expect(await checkViewer(PERSON, signal)).toEqual({ answer: "failed" });
    },
  );

  it("同じ人という答えに、使える間が無ければ failed にする", async () => {
    answering(204, "person");

    expect(await checkViewer(PERSON, signal)).toEqual({ answer: "failed" });
  });

  it.each([200, 409, 500])("決まった答えでない %i は failed にする", async (status) => {
    answering(status, "person");

    expect(await checkViewer(PERSON, signal)).toEqual({ answer: "failed" });
  });

  it.each([204, 401, 403, 412])("違う立場についての %i は failed にする", async (status) => {
    answering(status, "admin", "1500");

    expect(await checkViewer(PERSON, signal)).toEqual({ answer: "failed" });
  });

  it.each([204, 401, 403])("応じた立場の無い %i は failed にする", async (status) => {
    answering(status, undefined, "1500");

    expect(await checkViewer(PERSON, signal)).toEqual({ answer: "failed" });
  });

  it("応じた立場の無い 412 も、登録の画面からなら failed にする", async () => {
    answering(412);

    const question: ViewerQuestion = { ...PERSON, viewedAs: "registration", attempt: "attempt-1" };

    expect(await checkViewer(question, signal)).toEqual({ answer: "failed" });
  });

  // sample:begin
  it("応じた立場の無い 412 も、ログインしていない人の画面からなら failed にする", async () => {
    answering(412);

    expect(await checkViewer({ ...PERSON, viewedAs: "guest" }, signal)).toEqual({
      answer: "failed",
    });
  });
  // sample:end

  it("通信の失敗と打ち切りは、投げずに failed にする", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed")));

    expect(await checkViewer(PERSON, signal)).toEqual({ answer: "failed" });
  });
});
