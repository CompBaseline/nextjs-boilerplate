// @vitest-environment jsdom

import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, type MockInstance, onTestFinished, vi } from "vitest";

import type { OpenedComparison } from "../../lib/comparison";
import type { CompareClient } from "./client/compare-client";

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

function EmptyApp() {
  return null;
}

const nonce = Object.getOwnPropertyDescriptor(window, "__webpack_nonce__");
let addListener: MockInstance<typeof window.addEventListener>;

beforeEach(() => {
  addListener = vi.spyOn(window, "addEventListener");
});

afterEach(() => {
  act(() => {
    for (const root of roots.splice(0)) root.unmount();
  });
  for (const [type, listener, options] of addListener.mock.calls) {
    window.removeEventListener(type, listener, options);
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

it("投稿し終えた後に履歴を戻って進んでも、読み込み直さず、投稿した PR を開き直さない", {
  timeout: 30_000,
}, async () => {
  const { location } = window;
  const reload = vi.fn();
  const open = vi.fn(
    async (pullRequest: number): Promise<OpenedComparison> => ({
      comparison: {
        key: "7:a:b",
        pullRequest,
        title: "題",
        merged: false,
        open: true,
        head: "c",
        before: "a",
        after: "b",
        movement: "moved",
        pointerPullRequest: null,
        images: [{ path: "story/0.png", kind: "changed", before: "a", after: "b" }],
      },
      opening: 1,
      repository: "owner/name",
      readOnlyReason: null,
      statusPosted: false,
    }),
  );
  const client: CompareClient = {
    open,
    image: () => new Promise(() => undefined),
    post: async () => ({
      commented: true,
      posted: true,
      comments: 1,
      labelled: false,
      verdict: null,
      labelKept: false,
      failure: null,
    }),
    release: () => undefined,
  };
  vi.resetModules();
  vi.doMock("./client/compare-client", () => ({ createCompareClient: () => client }));
  onTestFinished(() => {
    vi.doUnmock("./client/compare-client");
    window.history.replaceState(null, "", "/");
  });
  Element.prototype.scrollIntoView = vi.fn();
  document.body.innerHTML = '<div id="root"></div>';
  vi.stubGlobal("__VRT_COMPARE_FOLDER__", "wt-a");
  vi.stubGlobal(
    "location",
    new Proxy({}, { get: (_, key) => (key === "reload" ? reload : Reflect.get(location, key)) }),
  );
  window.history.pushState(null, "", "/#start");
  window.history.pushState(null, "", "/#pr=7");
  await import("./main");
  await screen.findByRole("button", { name: "#7 題" });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "コメントを入力（Space）" }));
  await user.keyboard("余白{Control>}{Enter}{/Control}");
  await user.click(await screen.findByRole("button", { name: "はい" }));
  await screen.findByText("投稿しました");

  window.history.back();
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  window.history.back();
  await waitFor(() => expect(location.hash).toBe("#start"));
  window.history.forward();
  await waitFor(() => expect(location.hash).toBe(""));

  expect(reload).not.toHaveBeenCalled();
  expect(open.mock.calls).toEqual([[7]]);
});

it.each([
  { name: "新しい起動の URL が入ったら、読み込み直す", hash: "#token=abc&pr=8", times: 1 },
  { name: "別の PR の番号だけが入ったら、読み込み直す", hash: "#pr=8", times: 1 },
  { name: "見せている PR のままなら、読み込み直さない", hash: "#pr=7", times: 0 },
])("`#` の後ろが変わり、$name", { timeout: 30_000 }, async ({ hash, times }) => {
  vi.resetModules();
  vi.doMock("./compare-app/compare-app", () => ({ CompareApp: EmptyApp }));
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
