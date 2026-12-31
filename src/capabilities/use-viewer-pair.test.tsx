// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AUTH_LAST_TURN_COOKIE_NAME, AUTH_TURN_COOKIE_NAME } from "@/model/viewer";

const jar = new Map<string, string>();
const put = (name: string, value: string) => {
  jar.set(name, value);
};
const loadModule = () => {
  vi.resetModules();

  return import("./use-viewer-pair");
};

/** 組を綴りとして出すだけの読み手。サーバー側の値を見るために使う。 */
function Probe({ use }: { use: () => string | null }) {
  return <span>{use() ?? "unread"}</span>;
}

beforeEach(() => {
  jar.clear();
  vi.spyOn(document, "cookie", "get").mockImplementation(() =>
    [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("readViewerPair", () => {
  // ----- 正常系 -----
  it("2 つの印のどちらかが違えば、別の組にする", async () => {
    const { readViewerPair } = await loadModule();
    const pairs = [readViewerPair()];

    put(AUTH_TURN_COOKIE_NAME, "a");
    pairs.push(readViewerPair());
    put(AUTH_LAST_TURN_COOKIE_NAME, "a");
    pairs.push(readViewerPair());
    jar.delete(AUTH_TURN_COOKIE_NAME);
    pairs.push(readViewerPair());

    expect(new Set(pairs).size).toBe(4);
  });

  it("印が同じなら、ほかの cookie が変わっても同じ組にする", async () => {
    const { readViewerPair } = await loadModule();
    put(AUTH_TURN_COOKIE_NAME, "a");
    const before = readViewerPair();

    put(`${AUTH_TURN_COOKIE_NAME}_other`, "b");

    expect(readViewerPair()).toBe(before);
  });
});

describe("useViewerPair", () => {
  // ----- 正常系 -----
  it("印が無くても、読んだ後は「まだ読んでいない」と分ける", async () => {
    const { useViewerPair } = await loadModule();

    expect(renderToStaticMarkup(<Probe use={useViewerPair} />)).toBe("<span>unread</span>");
    expect(renderHook(() => useViewerPair()).result.current).not.toBeNull();
  });

  it("ほかの所が違う組を読んだら、新しい組を配る", async () => {
    const { readViewerPair, useViewerPair } = await loadModule();
    const { result } = renderHook(() => useViewerPair());
    const before = result.current;

    put(AUTH_TURN_COOKIE_NAME, "a");
    expect(result.current).toBe(before);
    act(() => {
      readViewerPair();
    });

    expect(result.current).not.toBe(before);
    expect(result.current).toBe(readViewerPair());
  });

  it("画面から外れたら、替わった組を受け取らない", async () => {
    const { readViewerPair, useViewerPair } = await loadModule();
    const onDrawn = vi.fn();
    const { unmount } = renderHook(() => onDrawn(useViewerPair()));
    unmount();
    onDrawn.mockClear();

    put(AUTH_TURN_COOKIE_NAME, "a");
    act(() => {
      readViewerPair();
    });

    expect(onDrawn).not.toHaveBeenCalled();
  });
});
