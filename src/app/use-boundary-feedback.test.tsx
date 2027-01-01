// @vitest-environment jsdom

import { readdirSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentType, use, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { isUnrecognizedActionError } = vi.hoisted(() => ({ isUnrecognizedActionError: vi.fn() }));

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  unstable_isUnrecognizedActionError: isUnrecognizedActionError,
}));

import { hideableArea } from "@/components/personal-layer.fixture";

import { useBoundaryFeedback } from "./use-boundary-feedback";

type BoundaryProps = {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
  readonly retry: () => void;
};

/** `src/app` の下にあるファイルのパス。 */
const FILES = readdirSync(import.meta.dirname, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name));

/** `src/app` の下にある error 境界の全部。 */
const BOUNDARIES = FILES.filter((path) => basename(path) === "error.tsx").map((path) => ({
  name: relative(import.meta.dirname, path),
  path,
}));

/** 境界を読み込む。 */
async function load(path: string): Promise<ComponentType<BoundaryProps>> {
  const boundary: { default: ComponentType<BoundaryProps> } = await import(path);

  return boundary.default;
}

const FAILURE = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8080"), {
  digest: "2741564515",
});

/** 再試行のボタンだけを持つ、失敗の画面。 */
function Failed({ retry }: { readonly retry: () => void }) {
  const { onRetry, retryRef } = useBoundaryFeedback(FAILURE, retry);

  return (
    <button onClick={onRetry} ref={retryRef} type="button">
      再試行
    </button>
  );
}

/** 待たせた再試行に応答する。途中で落ちたケースの再試行も、次のケースへ持ち越さない。 */
let settle = () => {};

afterEach(async () => {
  await act(async () => settle());
  settle = () => {};
  vi.unstubAllGlobals();
  isUnrecognizedActionError.mockReset();
});

describe("useBoundaryFeedback", () => {
  // ----- 正常系 -----
  it("再試行では、framework の retry を 1 度だけ呼ぶ", () => {
    const retry = vi.fn();
    const { result } = renderHook(() => useBoundaryFeedback(FAILURE, retry));

    act(() => result.current.onRetry());

    expect(result.current.error).toMatchObject({ kind: "server", requestId: FAILURE.digest });
    expect(retry).toHaveBeenCalledOnce();
  });

  it("版が揃っていない失敗では、取り直さずに読み込み直す", () => {
    const reload = vi.fn();
    const retry = vi.fn();

    isUnrecognizedActionError.mockReturnValue(true);
    vi.stubGlobal("location", { reload });

    const { result } = renderHook(() => useBoundaryFeedback(FAILURE, retry));

    act(() => result.current.onRetry());

    expect(result.current.error.kind).toBe("stale");
    expect(reload).toHaveBeenCalledOnce();
    expect(retry).not.toHaveBeenCalled();
  });

  it("取り直しを待つ間は、待っていると伝える", async () => {
    const answer = Promise.withResolvers<void>();
    const { result } = renderHook(() => {
      const [reading, setReading] = useState<Promise<void> | null>(null);

      if (reading !== null) use(reading);

      return useBoundaryFeedback(FAILURE, () => setReading(answer.promise));
    });

    expect(result.current.retryPending).toBe(false);

    await act(async () => result.current.onRetry());

    expect(result.current.retryPending).toBe(true);

    await act(async () => answer.resolve());

    expect(result.current.retryPending).toBe(false);
  });

  // ----- 異常系 -----
  it("識別子を持たない失敗でも組み立てる", () => {
    const { result } = renderHook(() => useBoundaryFeedback(new Error("失敗"), vi.fn()));

    expect(result.current.error.requestId).toBeUndefined();
  });

  it("隠れている間に失敗の画面が作り直されたら、見えた後に、残っているボタンへ focus を戻す", async () => {
    const retry = vi.fn();
    const { hide, show, wrapper } = hideableArea();
    const { rerender } = render(<Failed key="first" retry={retry} />, { wrapper });
    await userEvent.click(screen.getByRole("button", { name: "再試行" }));
    act(hide);
    rerender(<Failed key="second" retry={retry} />);
    rerender(<Failed key="third" retry={retry} />);
    expect(document.body).toHaveFocus();

    act(show);

    expect(screen.getByRole("button", { name: "再試行" })).toHaveFocus();
  });

  // ----- src/app の error 境界の全部 -----
  it("error 境界を見落とさずに集めている", () => {
    // 走査が空振りすると、下の表が 0 件のまま通る。
    expect(FILES).toContain(join(import.meta.dirname, "global-error.tsx"));
    expect(BOUNDARIES.length).toBeGreaterThanOrEqual(10); // sample:line
  });

  it.each(BOUNDARIES)(
    "$name は、再試行で framework の retry だけを呼び、待つ間は押しても呼ばず、応答の後はまた押せる",
    async ({ path }) => {
      const Boundary = await load(path);
      const answer = Promise.withResolvers<void>();
      const reset = vi.fn();
      const retry = vi.fn(() => answer.promise);
      settle = () => answer.resolve();

      render(<Boundary error={FAILURE} reset={reset} retry={retry} />);
      await userEvent.click(screen.getByRole("button", { name: "再試行" }));
      const waiting = await screen.findByRole("button", { name: "再試行中…" });

      expect(waiting).toHaveAttribute("aria-disabled", "true");

      await userEvent.click(waiting);

      expect(retry).toHaveBeenCalledOnce();
      expect(reset).not.toHaveBeenCalled();

      await act(async () => settle());

      await userEvent.click(screen.getByRole("button", { name: "再試行" }));

      expect(retry).toHaveBeenCalledTimes(2);
    },
  );

  it.each(BOUNDARIES)(
    "$name は、再試行がまた失敗して作り直されても、再試行のボタンに focus を戻す",
    async ({ path }) => {
      const Boundary = await load(path);
      const props = { error: FAILURE, reset: vi.fn(), retry: vi.fn() };
      const { rerender } = render(<Boundary key="first" {...props} />);
      const pressed = screen.getByRole("button", { name: "再試行" });
      await userEvent.click(pressed);
      rerender(<Boundary key="second" {...props} />);

      const rebuilt = screen.getByRole("button", { name: "再試行" });

      expect(rebuilt).not.toBe(pressed);
      expect(rebuilt).toHaveFocus();
    },
  );

  it.each(BOUNDARIES)(
    "$name は、版が揃っていない失敗で読み込み直しへ誘導する",
    async ({ path }) => {
      const Boundary = await load(path);
      const reload = vi.fn();
      const retry = vi.fn();

      isUnrecognizedActionError.mockReturnValue(true);
      vi.stubGlobal("location", { reload });

      render(<Boundary error={FAILURE} reset={vi.fn()} retry={retry} />);
      await userEvent.click(screen.getByRole("button", { name: "読み込み直す" }));

      expect(reload).toHaveBeenCalledOnce();
      expect(retry).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "再試行" })).not.toBeInTheDocument();
    },
  );

  it.each(BOUNDARIES)(
    "$name は、生の失敗の文を出さず、突き合わせる番号を出す",
    async ({ path }) => {
      const Boundary = await load(path);

      render(<Boundary error={FAILURE} reset={vi.fn()} retry={vi.fn()} />);

      expect(screen.queryByText(/ECONNREFUSED/)).not.toBeInTheDocument();
      expect(screen.getByText(/2741564515/)).toBeVisible();
    },
  );
});
