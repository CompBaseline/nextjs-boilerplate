// @vitest-environment jsdom

import { render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/design-system/overlay/dropdown-menu/dropdown-menu";
import { useRunAfterClose } from "./use-run-after-close";

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

function Menu({ onRun }: { onRun: () => void }) {
  const { choose, runChosen } = useRunAfterClose();
  const select = useCallback(() => choose(onRun), [choose, onRun]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger>操作</DropdownMenuTrigger>
      <DropdownMenuContent onCloseAutoFocus={runChosen}>
        <DropdownMenuItem onSelect={select}>外す</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

describe("useRunAfterClose", () => {
  it("選んだ操作は、メニューが閉じて focus が trigger へ戻ってから実行する", async () => {
    const onRun = vi.fn(() => document.activeElement);

    render(<Menu onRun={onRun} />);
    await userEvent.click(screen.getByRole("button", { name: "操作" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "外す" }));

    await waitFor(() => expect(onRun).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(onRun).toHaveReturnedWith(screen.getByRole("button", { name: "操作" }));
  });

  it("選ばずに閉じたときは、何も実行しない", async () => {
    const onRun = vi.fn();

    render(<Menu onRun={onRun} />);
    await userEvent.click(screen.getByRole("button", { name: "操作" }));
    await userEvent.keyboard("{Escape}");

    await waitFor(() => expect(screen.getByRole("button", { name: "操作" })).toHaveFocus());
    expect(onRun).not.toHaveBeenCalled();
  });

  it("預かった操作は 1 度だけ実行し、次に閉じたときには実行しない", async () => {
    const onRun = vi.fn();
    const { result } = renderHook(() => useRunAfterClose());

    result.current.choose(onRun);
    result.current.runChosen();
    result.current.runChosen();
    await Promise.resolve();

    expect(onRun).toHaveBeenCalledTimes(1);
  });
});
