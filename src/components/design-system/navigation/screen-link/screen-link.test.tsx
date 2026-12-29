// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, createElement, type MouseEvent, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

type LinkStubProps = ComponentProps<"a"> & {
  onNavigate?: (event: { preventDefault: () => void }) => void;
  replace?: boolean;
};

vi.mock("next/link", () => ({
  default: ({ onNavigate, replace, ...props }: LinkStubProps) =>
    createElement("a", {
      ...props,
      "data-replace": replace,
      onClick: (event: MouseEvent) => {
        event.preventDefault();
        onNavigate?.({ preventDefault: () => undefined });
      },
    }),
}));

import { overlayHistoryStore } from "../../overlay/overlay-history-store";
import { Sheet, SheetContent, SheetTitle } from "../../overlay/sheet/sheet";
import { ScreenLink } from "./screen-link";
import { useScreenRestarts } from "./use-screen-restarts";

const frames: FrameRequestCallback[] = [];

/** 溜めた描画前の処理を、頼まれた順に行う。 */
function paint() {
  for (const frame of frames.splice(0)) {
    frame(0);
  }
}

beforeEach(() => {
  window.history.replaceState(null, "", "/reports?sort=new");
  overlayHistoryStore.sync("/reports?sort=new");
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => frames.push(frame));
});

afterEach(() => {
  frames.length = 0;
  vi.restoreAllMocks();
});

const OWN_KEYS = ["count"];

function Restarts({ path = "/reports" }: { path?: string }) {
  const restarts = useScreenRestarts(path, OWN_KEYS);
  const [before] = useState(restarts);

  return <output>{restarts - before}</output>;
}

/** 開いた面の中に、導線を 1 つ置く。 */
async function openWith(href: string) {
  render(
    <>
      <Restarts />
      <Sheet defaultOpen>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle>メニュー</SheetTitle>
          <ScreenLink href={href}>一覧</ScreenLink>
        </SheetContent>
      </Sheet>
    </>,
  );
  await act(async () => {});
}

describe("ScreenLink", () => {
  // ----- 正常系 -----
  it("行き先と、受け取った指定を、そのまま導線に渡す", () => {
    render(
      <ScreenLink className="p-1" href="/settings" replace>
        設定
      </ScreenLink>,
    );

    const link = screen.getByRole("link", { name: "設定" });
    expect(link).toHaveAttribute("href", "/settings");
    expect(link).toHaveClass("p-1");
    expect(link).toHaveAttribute("data-replace", "true");
  });

  it("いま開いている画面へのものを押すと、面を閉じ、開き直しを知らせ、先頭へ送る", async () => {
    await openWith("/reports?sort=new");

    await userEvent.click(screen.getByRole("link", { name: "一覧" }));
    paint();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(window.scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
  });

  it("面が閉じ終えた後の描画の前に頼まれた処理より、後に先頭へ送る", async () => {
    const order: string[] = [];
    vi.mocked(window.scrollTo).mockImplementation(() => order.push("先頭へ送る"));
    await openWith("/reports?sort=new");
    const surface = {
      ask: () => undefined,
      depth: 1,
      dismiss: () => requestAnimationFrame(() => order.push("元の位置へ戻す")),
    };
    overlayHistoryStore.show(surface);

    await userEvent.click(screen.getByRole("link", { name: "一覧" }));
    paint();
    overlayHistoryStore.hide(surface);

    expect(order).toEqual(["元の位置へ戻す", "先頭へ送る"]);
  });

  it("画面の下で書いた URL を、履歴を増やさずに、行き先の URL へ戻す", async () => {
    await openWith("/reports?sort=new");
    overlayHistoryStore.rewrite(new URL("/reports?sort=new&count=48", window.location.href));
    const before = window.history.length;

    await userEvent.click(screen.getByRole("link", { name: "一覧" }));

    expect(window.location.search).toBe("?sort=new");
    expect(window.history).toHaveLength(before);
  });

  it("画面が自分で書いた条件を、画面の一部として知らされていても、履歴を増やさずに開き直す", async () => {
    window.history.replaceState(null, "", "/reports?sort=new&count=48");
    overlayHistoryStore.sync("/reports?sort=new&count=48");
    await openWith("/reports?sort=new");
    const before = window.history.length;

    await userEvent.click(screen.getByRole("link", { name: "一覧" }));
    paint();

    expect(screen.getByText("1")).toBeInTheDocument();
    expect(window.scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
    expect(window.location.search).toBe("?sort=new");
    expect(window.history).toHaveLength(before);
  });

  it("先頭へ送る前に別の画面へ移っていれば、その画面の位置には触らない", async () => {
    await openWith("/reports?sort=new");
    await userEvent.click(screen.getByRole("link", { name: "一覧" }));

    act(() => overlayHistoryStore.sync("/settings?"));
    paint();

    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it.each([
    { name: "経路が違う画面", href: "/settings", counts: ["0", "1"] },
    { name: "検索条件だけが違う画面", href: "/reports?sort=old", counts: ["1", "0"] },
  ])(
    "$nameへのものを押すと、次に描かれたときに、行き先の経路の画面だけが開き直す",
    async ({ counts, href }) => {
      const both = () => (
        <>
          <Restarts />
          <Restarts path="/settings" />
          <ScreenLink href={href}>行き先</ScreenLink>
        </>
      );
      const { rerender } = render(both());
      const shown = () => screen.getAllByRole("status").map(({ textContent }) => textContent);

      await userEvent.click(screen.getByRole("link", { name: "行き先" }));
      expect(shown()).toEqual(["0", "0"]);

      rerender(both());
      expect(shown()).toEqual(counts);
    },
  );

  it("戻る操作で着いた画面がまだ描かれていない間に、そこへのものを押しても、描かれたときに開き直す", async () => {
    const list = () => (
      <>
        <Restarts />
        <ScreenLink href="/reports?sort=new">一覧</ScreenLink>
      </>
    );
    overlayHistoryStore.sync("/settings?");
    const { rerender } = render(list());

    await userEvent.click(screen.getByRole("link", { name: "一覧" }));
    expect(screen.getByText("0")).toBeInTheDocument();
    rerender(list());

    expect(screen.getByText("1")).toBeInTheDocument();
  });

  // ----- 対象外 -----
  it.each([
    { name: "経路が違う画面", href: "/settings" },
    { name: "検索条件が無い画面", href: "/reports" },
    { name: "検索条件の値が違う画面", href: "/reports?sort=old" },
  ])("$nameへのものを押しても、いまの画面は開き直さず、URL も書き換えない", async ({ href }) => {
    await openWith(href);

    await userEvent.click(screen.getByRole("link", { name: "一覧" }));
    paint();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(`${window.location.pathname}${window.location.search}`).toBe("/reports?sort=new");
  });

  it("a11y 違反を持たない", async () => {
    const { container } = render(<ScreenLink href="/settings">設定</ScreenLink>);

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
