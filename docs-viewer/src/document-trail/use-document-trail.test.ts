// @vitest-environment jsdom

import { act, renderHook, waitFor } from "@testing-library/react";
import { delay, HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { PortalItem } from "../docs-json/docs-json";
import { parseMarkdownDocument } from "../markdown/markdown-document";
import { type DocumentVisit, useDocumentTrail } from "./use-document-trail";

// 本物の変換を包み、呼ばれたことだけを記録する。遅れて届いた応答を処理し終えたことを
// 知る印に使う。
vi.mock("../markdown/markdown-document", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../markdown/markdown-document")>();

  return { ...actual, parseMarkdownDocument: vi.fn(actual.parseMarkdownDocument) };
});

const first: PortalItem = { name: "First", path: "http://localhost/first.md", lang: "en" };
const second: PortalItem = { name: "Second", path: "http://localhost/second.md", lang: "en" };
const place = { scrollTop: 120, link: document.createElement("a") };

const server = setupServer(
  http.get(first.path, () => HttpResponse.text("# First")),
  http.get(second.path, () => HttpResponse.text("# Second")),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
  vi.mocked(parseMarkdownDocument).mockClear();
});
afterAll(() => server.close());

function summaryOf(visits: readonly DocumentVisit[]) {
  return visits.map((visit) => ({
    name: visit.item.name,
    loaded: visit.content !== null,
    fragment: visit.fragment,
    place: visit.place,
  }));
}

function loadedNames(visits: readonly DocumentVisit[]): string[] {
  return visits.filter((visit) => visit.content !== null).map((visit) => visit.item.name);
}

async function openFirst() {
  const hook = renderHook(() => useDocumentTrail());

  act(() => hook.result.current.open(first));
  await waitFor(() => expect(loadedNames(hook.result.current.visits)).toEqual(["First"]));

  return hook;
}

describe("useDocumentTrail", () => {
  // ----- 開く -----
  it("初めは、どの文書も開いていない", () => {
    expect(renderHook(() => useDocumentTrail()).result.current.visits).toEqual([]);
  });

  it("開いた直後は題だけを持ち、届いたら本文を持つ", async () => {
    const { result } = await openFirst();

    expect(summaryOf(result.current.visits)).toEqual([
      { name: "First", loaded: true, fragment: "", place: null },
    ]);

    server.use(http.get(second.path, () => delay("infinite")));
    act(() => result.current.open(second));

    expect(summaryOf(result.current.visits)).toEqual([
      { name: "Second", loaded: false, fragment: "", place: null },
    ]);
  });

  // ----- link で移る -----
  it("link で移ると、読んでいた位置を前の文書に残し、見出しと一緒に積む", async () => {
    const { result } = await openFirst();

    act(() => result.current.follow(second, "status", place));

    expect(summaryOf(result.current.visits)).toEqual([
      { name: "First", loaded: true, fragment: "", place },
      { name: "Second", loaded: false, fragment: "status", place: null },
    ]);

    await waitFor(() => expect(loadedNames(result.current.visits)).toEqual(["First", "Second"]));

    expect(result.current.visits[1]).toMatchObject({ fragment: "status", place: null });
  });

  it("何度移っても、1 つずつ前の文書へ戻る", async () => {
    const { result } = await openFirst();
    const [opened] = result.current.visits;

    act(() => result.current.follow(second, "", place));
    await waitFor(() => expect(loadedNames(result.current.visits)).toEqual(["First", "Second"]));
    const followed = result.current.visits[1];

    server.use(http.get(first.path, () => HttpResponse.text("# First again")));
    act(() => result.current.follow(first, "", place));
    await waitFor(() =>
      expect(loadedNames(result.current.visits)).toEqual(["First", "Second", "First"]),
    );

    expect(new Set(result.current.visits.map(({ id }) => id)).size).toBe(3);
    expect(result.current.visits[0]?.content).toBe(opened?.content);
    expect(result.current.visits[2]?.content).not.toEqual(opened?.content);

    act(() => result.current.back());
    expect(loadedNames(result.current.visits)).toEqual(["First", "Second"]);
    expect(result.current.visits[1]?.content).toBe(followed?.content);

    act(() => result.current.back());
    expect(result.current.visits).toEqual([{ ...opened, place }]);
  });

  // ----- 遅れて届いた応答 -----
  it.each([
    ["back", ["First"]],
    ["close", []],
  ] as const)("取得中に %s したら、後から届いた応答を捨てる", async (leave, names) => {
    const { result } = await openFirst();
    const { promise: responded, resolve: respond } = Promise.withResolvers<void>();

    server.use(
      http.get(second.path, async () => {
        await responded;

        return HttpResponse.text("# Second");
      }),
    );
    act(() => result.current.follow(second, "", place));
    act(() => result.current[leave]());
    respond();
    await waitFor(() => expect(parseMarkdownDocument).toHaveBeenCalledWith("# Second"));
    await act(() => delay(0));

    expect(loadedNames(result.current.visits)).toEqual(names);
    expect(result.current.visits).toHaveLength(names.length);
  });

  it("先に開いた文書が遅れて届いても、後から開いた文書を変えない", async () => {
    const { promise: responded, resolve: respond } = Promise.withResolvers<void>();
    const { result } = renderHook(() => useDocumentTrail());

    server.use(
      http.get(first.path, async () => {
        await responded;

        return HttpResponse.text("# First");
      }),
    );
    act(() => result.current.open(first));
    act(() => result.current.open(second));
    await waitFor(() => expect(loadedNames(result.current.visits)).toEqual(["Second"]));

    const visits = result.current.visits;

    respond();
    await waitFor(() => expect(parseMarkdownDocument).toHaveBeenCalledWith("# First"));
    await act(() => delay(0));

    expect(result.current.visits).toBe(visits);
  });

  it("取得中に戻ったら、後から届いた失敗で閉じない", async () => {
    const { result } = await openFirst();
    const { promise: responded, resolve: respond } = Promise.withResolvers<void>();
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    server.use(
      http.get(second.path, async () => {
        await responded;

        return new HttpResponse(null, { status: 404 });
      }),
    );
    act(() => result.current.follow(second, "", place));
    act(() => result.current.back());
    respond();
    await act(async () => {
      await fetchSpy.mock.results[0]?.value;
      await delay(0);
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(loadedNames(result.current.visits)).toEqual(["First"]);
  });

  // ----- 取得に失敗したとき -----
  it("移った先を取得できなければ、たどった文書ごと閉じる", async () => {
    const { result } = await openFirst();

    server.use(http.get(second.path, () => new HttpResponse(null, { status: 404 })));
    act(() => result.current.follow(second, "", place));

    await waitFor(() => expect(result.current.visits).toEqual([]));
  });
});
