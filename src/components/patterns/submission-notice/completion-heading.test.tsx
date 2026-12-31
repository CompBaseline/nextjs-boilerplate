// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PersonalContent, PersonalWatch } from "@/components/personal-content";
import { SeenObserver } from "@/components/recorded-submission.fixture";

import { CompletionHeading } from "./completion-heading";

/** 見え方を替えられる区画の中に、見出しを置く。 */
function showInRegion() {
  const onShown = vi.fn();
  const completion = { path: null, onShown };
  const now = { isShown: true };
  const ids: string[] = [];
  const watcher = {
    arrive: (id: string) => void ids.push(id),
    leave: () => undefined,
    isShown: () => now.isShown,
    reveal: () => now.isShown,
    isConfirmed: () => now.isShown,
    hear: vi.fn(),
  };
  const draw = (kind: "shown" | "ready" | "hidden") => (
    <PersonalWatch
      views={{ views: new Map(ids.map((id) => [id, { kind }])), reasons: new Set() }}
      watcher={watcher}
    >
      <PersonalContent attempt={null} pair="x" viewer="a" viewedAs="person">
        <CompletionHeading completion={completion}>できました</CompletionHeading>
      </PersonalContent>
    </PersonalWatch>
  );
  const { rerender } = render(draw("shown"));

  return {
    now,
    onShown,
    turn: (kind: "shown" | "ready" | "hidden") => {
      now.isShown = kind === "shown";
      rerender(draw(kind));
    },
  };
}

/** 見えたと数えるまでの予約を流しきる。 */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", SeenObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CompletionHeading", () => {
  it.each([null, window.location.pathname])(
    "送信した画面のパスが %s なら、見出しが見えたときに 1 回だけ知らせる",
    async (path) => {
      const onShown = vi.fn();
      render(<CompletionHeading completion={{ path, onShown }}>できました</CompletionHeading>);

      expect(screen.getByText("できました")).toBeVisible();
      await waitFor(() => expect(onShown).toHaveBeenCalledOnce());
    },
  );

  it("別の画面で見えても、知らせない", async () => {
    const onShown = vi.fn();
    const onOwnShown = vi.fn();
    render(
      <>
        <CompletionHeading completion={{ path: "/elsewhere", onShown }}>別の画面</CompletionHeading>
        <CompletionHeading completion={{ path: null, onShown: onOwnShown }}>
          この画面
        </CompletionHeading>
      </>,
    );
    await waitFor(() => expect(onOwnShown).toHaveBeenCalledOnce());

    expect(onShown).not.toHaveBeenCalled();
  });

  it("中身を隠している間は知らせず、見えてから知らせる", async () => {
    const { onShown, turn } = showInRegion();
    turn("hidden");
    await settle();

    expect(onShown).not.toHaveBeenCalled();

    turn("shown");

    await waitFor(() => expect(onShown).toHaveBeenCalledOnce());
  });

  it("見せてよいと決まっただけでは知らせず、見せた後に 1 回だけ知らせる", async () => {
    const { onShown, turn } = showInRegion();
    turn("hidden");
    turn("ready");
    await settle();
    expect(onShown).not.toHaveBeenCalled();

    turn("shown");
    await waitFor(() => expect(onShown).toHaveBeenCalledOnce());
    await settle();

    expect(onShown).toHaveBeenCalledOnce();
  });

  it("描き直しより先に中身が見えなくなっていれば、知らせない", async () => {
    const { now, onShown } = showInRegion();
    now.isShown = false;
    await settle();

    expect(onShown).not.toHaveBeenCalled();
  });

  it("隠す前の見え方の通知が、戻した後に届いても、二重に知らせない", async () => {
    const seen: (() => void)[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(notify: (entries: readonly object[]) => void) {
          const entry = {
            isIntersecting: true,
            boundingClientRect: { height: 10 },
            intersectionRect: { height: 10 },
          };
          seen.push(() => notify([entry]));
        }
        observe() {}
        disconnect() {}
      },
    );
    const { onShown, turn } = showInRegion();
    turn("hidden");
    turn("shown");

    seen[0]?.();
    await settle();
    expect(onShown).not.toHaveBeenCalled();

    seen[1]?.();
    await settle();
    expect(onShown).toHaveBeenCalledOnce();
  });

  it("一度知らせた成立は、隠して戻しても、もう一度知らせない", async () => {
    const { onShown, turn } = showInRegion();
    await waitFor(() => expect(onShown).toHaveBeenCalledOnce());

    turn("hidden");
    turn("shown");
    await settle();

    expect(onShown).toHaveBeenCalledOnce();
  });

  it("記録を取っていなければ、見出しだけを出す", () => {
    const observer = vi.fn();
    vi.stubGlobal("IntersectionObserver", observer);
    render(<CompletionHeading completion={null}>できました</CompletionHeading>);

    expect(screen.getByText("できました")).toBeVisible();
    expect(observer).not.toHaveBeenCalled();
  });
});
