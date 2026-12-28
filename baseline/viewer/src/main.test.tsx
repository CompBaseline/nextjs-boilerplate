// @vitest-environment jsdom

import { act, waitFor } from "@testing-library/react";
import type { Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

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
const addListener = vi.spyOn(window, "addEventListener");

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
