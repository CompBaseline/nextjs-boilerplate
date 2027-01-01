// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLayoutEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { ToastItem } from "./toast-item";
import {
  TOAST_POSITION,
  TOAST_TICK_INTERVAL_MS,
  TOAST_VARIANT,
  type Toast,
} from "./toaster.definition";

const TOAST: Toast = { id: "1", title: "保存しました" };

/** 既定の配置・非停止で 1 件だけ描画する。 */
function renderItem(toast: Toast, onDismiss = vi.fn()) {
  render(
    <ToastItem
      onDismiss={onDismiss}
      paused={false}
      position={TOAST_POSITION.BOTTOM_RIGHT}
      toast={toast}
    />,
  );

  return onDismiss;
}

/** `duration` が `elapsedMs` の通知を描き、止めるときに時計も `elapsedMs` だけ進める。 */
function ToastItemOnClock({
  elapsedMs,
  onDismiss,
  paused,
}: {
  elapsedMs: number;
  onDismiss: (id: string) => void;
  paused: boolean;
}) {
  useLayoutEffect(() => {
    if (paused) vi.advanceTimersByTime(elapsedMs);
  }, [elapsedMs, paused]);

  return (
    <ToastItem
      onDismiss={onDismiss}
      paused={paused}
      position={TOAST_POSITION.BOTTOM_RIGHT}
      toast={{ ...TOAST, duration: elapsedMs }}
    />
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe("ToastItem", () => {
  it("既定では status として見出しを伝える", () => {
    renderItem(TOAST);

    expect(screen.getByRole("status")).toHaveTextContent("保存しました");
  });

  it("説明を添えて表示する", () => {
    renderItem({ ...TOAST, description: "変更は反映済みです。" });

    expect(screen.getByText("変更は反映済みです。")).toBeInTheDocument();
  });

  it("閉じる操作を押すと呼び出し元へ id を渡す", async () => {
    const onDismiss = renderItem(TOAST);

    await userEvent.click(screen.getByRole("button", { name: "通知を閉じる" }));

    expect(onDismiss).toHaveBeenCalledWith("1");
  });

  it("操作を押すと実行してから閉じる", async () => {
    const onClick = vi.fn();
    const onDismiss = renderItem({ ...TOAST, action: { label: "元に戻す", onClick } });

    await userEvent.click(screen.getByRole("button", { name: "元に戻す" }));

    expect(onClick).toHaveBeenCalledOnce();
    expect(onDismiss).toHaveBeenCalledWith("1");
  });

  it("止めた後は閉じず、止めるのをやめると閉じる", () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    const props = { elapsedMs: TOAST_TICK_INTERVAL_MS, onDismiss };
    const { rerender } = render(<ToastItemOnClock {...props} paused={false} />);

    const startedAt = Date.now();
    rerender(<ToastItemOnClock {...props} paused={true} />);
    expect(Date.now()).toBe(startedAt + TOAST_TICK_INTERVAL_MS);
    expect(onDismiss).not.toHaveBeenCalled();

    rerender(<ToastItemOnClock {...props} paused={false} />);
    act(() => {
      vi.advanceTimersByTime(TOAST_TICK_INTERVAL_MS);
    });
    expect(onDismiss).toHaveBeenCalledExactlyOnceWith("1");
  });

  it("destructive な通知の見出しを alert に出す", () => {
    renderItem({ ...TOAST, variant: TOAST_VARIANT.DESTRUCTIVE });

    expect(screen.getByRole("alert")).toHaveTextContent("保存しました");
  });

  it("a11y 違反を持たない", async () => {
    renderItem(TOAST);

    expect(
      (await axe(document.body, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
