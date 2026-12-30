// @vitest-environment jsdom

import { act, renderHook, waitFor } from "@testing-library/react";
import { delay, HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { PortalItem } from "../docs-json/docs-json";
import { type DocumentVisit, useDocumentTrail } from "./use-document-trail";

const first: PortalItem = { name: "First", path: "http://localhost/first.md", lang: "en" };
const second: PortalItem = { name: "Second", path: "http://localhost/second.md", lang: "en" };
const place = { scrollTop: 120, linkIndex: 2 };

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function summaryOf(visits: readonly DocumentVisit[]) {
  return visits.map((visit) => ({
    name: visit.item.name,
    loaded: visit.content !== null,
    fragment: visit.fragment,
    place: visit.place,
  }));
}

async function openFirst() {
  server.use(http.get(first.path, () => HttpResponse.text("# First")));

  const hook = renderHook(() => useDocumentTrail());

  act(() => hook.result.current.open(first));
  await waitFor(() => expect(hook.result.current.visits[0]?.content).not.toBeNull());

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

    server.use(http.get(second.path, () => HttpResponse.text("# Second")));
    act(() => result.current.follow(second, "status", place));

    expect(summaryOf(result.current.visits)).toEqual([
      { name: "First", loaded: true, fragment: "", place },
      { name: "Second", loaded: false, fragment: "status", place: null },
    ]);

    await waitFor(() =>
      expect(summaryOf(result.current.visits)[1]).toEqual({
        name: "Second",
        loaded: true,
        fragment: "status",
        place: null,
      }),
    );
  });

  it("何度移っても、1 つずつ前の文書へ戻る", async () => {
    const { result } = await openFirst();

    server.use(http.get(second.path, () => HttpResponse.text("# Second")));
    act(() => result.current.follow(second, "", place));
    await waitFor(() => expect(result.current.visits[1]?.content).not.toBeNull());
    act(() => result.current.follow(first, "", { scrollTop: 5, linkIndex: 0 }));
    await waitFor(() => expect(result.current.visits[2]?.content).not.toBeNull());

    act(() => result.current.back());
    expect(result.current.visits.map(({ item }) => item.name)).toEqual(["First", "Second"]);

    act(() => result.current.back());
    expect(summaryOf(result.current.visits)).toEqual([
      { name: "First", loaded: true, fragment: "", place },
    ]);
  });

  // ----- 遅れて届いた応答 -----
  it.each(["back", "close"] as const)(
    "取得中に %s したら、後から届いた応答を捨てる",
    async (leave) => {
      const { result } = await openFirst();
      let respond: () => void = () => undefined;
      const responded = new Promise<void>((resolve) => {
        respond = resolve;
      });

      server.use(
        http.get(second.path, async () => {
          await responded;

          return HttpResponse.text("# Second");
        }),
      );
      act(() => result.current.follow(second, "", place));
      act(() => result.current[leave]());

      const names = result.current.visits.map(({ item }) => item.name);

      respond();
      await act(() => delay(50));

      expect(names).toEqual(leave === "back" ? ["First"] : []);
      expect(result.current.visits.map(({ item }) => item.name)).toEqual(names);
    },
  );

  // ----- 取得に失敗したとき -----
  it("移った先を取得できなければ、たどった文書ごと閉じる", async () => {
    const { result } = await openFirst();

    server.use(http.get(second.path, () => new HttpResponse(null, { status: 404 })));
    act(() => result.current.follow(second, "", place));

    await waitFor(() => expect(result.current.visits).toEqual([]));
  });
});
