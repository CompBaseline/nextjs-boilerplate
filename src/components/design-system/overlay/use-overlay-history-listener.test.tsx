// @vitest-environment jsdom

import { act, render, renderHook, screen } from "@testing-library/react";
import { Activity, type ReactNode, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Dialog, DialogContent, DialogTitle } from "./dialog/dialog";
import { overlayHistoryStore } from "./overlay-history-store";
import { useOverlayHistoryListener } from "./use-overlay-history-listener";

afterEach(() => {
  vi.restoreAllMocks();
});

function Listener() {
  useOverlayHistoryListener();

  return null;
}

/** ルーターの代わり。描画の後の effect で登録する。 */
function Router({ children, onRegister }: { children: ReactNode; onRegister: () => void }) {
  useEffect(onRegister, [onRegister]);

  return children;
}

function Surface() {
  return (
    <Dialog defaultOpen>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>表示条件</DialogTitle>
      </DialogContent>
    </Dialog>
  );
}

describe("useOverlayHistoryListener", () => {
  it("親の effect より先に、戻る操作の受け取りを始める", () => {
    const order: string[] = [];
    vi.spyOn(overlayHistoryStore, "listen").mockImplementation(() => order.push("受け取り"));

    render(
      <Router onRegister={() => order.push("ルーター")}>
        <Listener />
      </Router>,
    );

    expect(order).toEqual(["受け取り", "ルーター"]);
  });

  it("文書を離れるときに、開いている面を、その場で描画まで済ませて閉じる", async () => {
    render(
      <>
        <Listener />
        <Surface />
      </>,
    );
    await act(async () => {});
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event("pagehide"));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("外した後も、戻る操作の受け取りは続ける", () => {
    const removeEventListener = vi.spyOn(window, "removeEventListener");
    const { unmount } = renderHook(() => useOverlayHistoryListener());

    unmount();

    const removed = removeEventListener.mock.calls.map(([type]) => type);
    expect(removed).toContain("pagehide");
    expect(removed).not.toContain("popstate");
  });

  it("隠して戻した後も、面は戻る操作で閉じられるよう、履歴に 1 件を持つ", async () => {
    const tree = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Listener />
        <Surface />
      </Activity>
    );
    const { rerender } = render(tree("visible"));
    await act(async () => {});
    rerender(tree("hidden"));
    await act(async () => {});

    window.history.pushState(null, "");
    window.dispatchEvent(new Event("pageshow"));
    rerender(tree("visible"));
    await act(async () => {});

    expect(window.history.state).toMatchObject({ overlayHistory: { step: 1 } });
  });
});
