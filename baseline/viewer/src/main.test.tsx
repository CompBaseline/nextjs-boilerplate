// @vitest-environment jsdom

import { act, waitFor } from "@testing-library/react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, type MockInstance, onTestFinished, vi } from "vitest";

const { roots } = vi.hoisted(() => ({ roots: [] as Root[] }));

vi.mock(import("react-dom/client"), async (importOriginal) => {
  const original = await importOriginal();

  return {
    ...original,
    createRoot: (...args) => {
      const root = original.createRoot(...args);
      roots.push(root);
      return root;
    },
  };
});

const nonce = Object.getOwnPropertyDescriptor(window, "__webpack_nonce__");
let addListener: MockInstance<typeof window.addEventListener>;

beforeEach(() => {
  addListener = vi.spyOn(window, "addEventListener");
});

afterEach(() => {
  act(() => {
    for (const root of roots.splice(0)) root.unmount();
  });
  for (const [type, listener] of addListener.mock.calls) {
    if (type === "hashchange") window.removeEventListener(type, listener);
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (nonce === undefined) Reflect.deleteProperty(window, "__webpack_nonce__");
  else Object.defineProperty(window, "__webpack_nonce__", nonce);
  document.title = "";
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

it("画面を起動すると、応答の nonce を style に付け、起動したフォルダーの名前を見出しとタブの題に出す", {
  timeout: 30_000,
}, async () => {
  document.head.innerHTML = '<meta property="csp-nonce" nonce="abc">';
  document.body.innerHTML = '<div id="root"></div>';
  document.title = "基準画像の比較";
  vi.stubGlobal("__VRT_COMPARE_FOLDER__", "wt-a");

  await import("./main");

  await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
  await waitFor(() =>
    expect(document.head.querySelector("style[nonce]")?.getAttribute("nonce")).toBe("abc"),
  );
  expect(document.title).toBe("wt-a - 基準画像の比較");
  expect(document.querySelector('header [title="wt-a"]')).not.toBeNull();
});

it.each([
  { name: "新しい起動の URL が入ったら、読み込み直す", hash: "#token=abc&pr=8", times: 1 },
  { name: "見せている PR のままなら、読み込み直さない", hash: "#pr=7", times: 0 },
])("`#` の後ろが変わり、$name", { timeout: 30_000 }, async ({ hash, times }) => {
  vi.resetModules();
  vi.doMock("./compare-app/compare-app", () => ({ CompareApp: () => null }));
  onTestFinished(() => {
    vi.doUnmock("./compare-app/compare-app");
    window.history.replaceState(null, "", "/");
  });
  const reload = vi.fn();
  document.body.innerHTML = '<div id="root"></div>';
  vi.stubGlobal("__VRT_COMPARE_FOLDER__", "wt-a");
  window.history.replaceState(null, "", "/#pr=7");
  await import("./main");

  vi.stubGlobal("location", { hash, reload });
  window.dispatchEvent(new Event("hashchange"));

  expect(reload).toHaveBeenCalledTimes(times);
});
