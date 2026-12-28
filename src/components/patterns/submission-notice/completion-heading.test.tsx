// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SeenObserver } from "@/components/recorded-submission.fixture";

import { CompletionHeading } from "./completion-heading";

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

  it("記録を取っていなければ、見出しだけを出す", () => {
    const observer = vi.fn();
    vi.stubGlobal("IntersectionObserver", observer);
    render(<CompletionHeading completion={null}>できました</CompletionHeading>);

    expect(screen.getByText("できました")).toBeVisible();
    expect(observer).not.toHaveBeenCalled();
  });
});
