// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import { use } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { usePathname, useSearchParams } = vi.hoisted(() => ({
  usePathname: vi.fn<() => string>(),
  useSearchParams: vi.fn<() => URLSearchParams>(),
}));

vi.mock("next/navigation", () => ({
  usePathname,
  useSearchParams,
  useSelectedLayoutSegments: () => [],
}));

import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import { Sheet, SheetContent, SheetTitle } from "@/components/design-system/overlay/sheet/sheet";

import { OverlayHistoryBridge, OverlayHistoryListener } from "./overlay-history-bridge";

const NEVER = new Promise<URLSearchParams>(() => undefined);

beforeEach(() => {
  usePathname.mockReturnValue("/products");
  useSearchParams.mockReturnValue(new URLSearchParams());
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** 橋渡しの隣で、面を 1 つ開いておく画面。 */
function Screen() {
  return (
    <>
      <OverlayHistoryBridge />
      <Sheet defaultOpen>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle>表示条件</SheetTitle>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** 面を開き、履歴に 1 件を積み終えるまで待つ。 */
async function openScreen() {
  const view = render(<Screen />);
  await act(async () => {});
  expect(screen.getByRole("dialog")).toBeInTheDocument();

  return view;
}

describe("OverlayHistoryListener", () => {
  it("何も描画せずに、戻る操作の受け取りを始める", () => {
    const listen = vi.spyOn(overlayHistoryStore, "listen");

    const { container } = render(<OverlayHistoryListener />);

    expect(listen).toHaveBeenCalledOnce();
    expect(container).toBeEmptyDOMElement();
  });
});

describe("OverlayHistoryBridge", () => {
  it.each([
    { name: "経路", move: () => usePathname.mockReturnValue("/purchases") },
    {
      name: "検索条件",
      move: () => useSearchParams.mockReturnValue(new URLSearchParams("sort=price")),
    },
  ])("$name が変わると、開いている面を閉じる", async ({ move }) => {
    const { rerender } = await openScreen();

    move();
    rerender(<Screen />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("画面が変わらない描画では、面を閉じず、消えた履歴の名札を付け直す", async () => {
    const { rerender } = await openScreen();

    window.history.replaceState({ router: "印" }, "");
    rerender(<Screen />);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(window.history.state).toMatchObject({ router: "印", overlayHistory: { step: 1 } });
  });

  it("検索条件を待っている間も、戻る操作の受け取りは始める", () => {
    const listen = vi.spyOn(overlayHistoryStore, "listen");
    const sync = vi.spyOn(overlayHistoryStore, "sync");
    useSearchParams.mockImplementation(() => use(NEVER));

    render(<OverlayHistoryBridge />);

    expect(listen).toHaveBeenCalledOnce();
    expect(sync).not.toHaveBeenCalled();
  });

  it("文書を離れるときに、開いている面を閉じる", async () => {
    await openScreen();

    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
