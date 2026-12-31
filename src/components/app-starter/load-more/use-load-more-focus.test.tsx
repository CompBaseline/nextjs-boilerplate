// @vitest-environment jsdom

import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, useRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { hideableArea } from "@/components/personal-layer.fixture";

import { LoadMore } from "./load-more";
import type { LoadMoreState } from "./load-more.definition";
import { useLoadMoreFocus } from "./use-load-more-focus";

const onRetry = vi.fn();
const FAILED: LoadMoreState = { status: "failed", onRetry };
const LOADING: LoadMoreState = { status: "loading" };
const IDLE: LoadMoreState = { status: "idle" };
const EXHAUSTED: LoadMoreState = { status: "exhausted" };

type FixtureProps = { readonly state: LoadMoreState; readonly count?: number };

function Fixture({ state: given, count = 2 }: FixtureProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const { state, listRef, countRef } = useLoadMoreFocus({ state: given, count, sentinelRef });

  return (
    <>
      <button type="button">ほか</button>
      <p ref={countRef} tabIndex={-1}>{`${count} 件`}</p>
      <ul ref={listRef}>
        {Array.from({ length: count }, (_, index) => `項目${index + 1}`).map((name) => (
          <li key={name}>
            <a href={`#${name}`}>{name}</a>
          </li>
        ))}
      </ul>
      <LoadMore sentinelRef={sentinelRef} state={state} />
    </>
  );
}

async function press(): Promise<void> {
  screen.getByRole("button", { name: "もう一度読み込む" }).focus();
  await userEvent.keyboard("{Enter}");
}

function loadingFrame(): HTMLElement | null {
  return screen.getByRole("status", { name: "続きを読み込んでいます" }).parentElement;
}

describe("useLoadMoreFocus", () => {
  it("押すと 1 回だけ読み直し、読み込む間は focus を読み込みの枠に置く", async () => {
    onRetry.mockClear();
    const { rerender } = render(<Fixture state={FAILED} />);

    await press();
    rerender(<Fixture state={LOADING} />);

    expect(onRetry).toHaveBeenCalledOnce();
    expect(loadingFrame()).toHaveFocus();
  });

  it.each([
    ["続きが残っている", IDLE],
    ["読み終えた", EXHAUSTED],
  ])("続きが足されたら、最初に足された項目へ移す（%s）", async (_name, state) => {
    const { rerender } = render(<Fixture state={FAILED} />);
    await press();
    rerender(<Fixture state={LOADING} />);

    rerender(<Fixture count={4} state={state} />);

    expect(screen.getByRole("link", { name: "項目3" })).toHaveFocus();
  });

  it("何も足されずに読み終えたら、件数へ移す", async () => {
    const { rerender } = render(<Fixture state={FAILED} />);
    await press();
    rerender(<Fixture state={LOADING} />);

    rerender(<Fixture state={EXHAUSTED} />);

    expect(screen.getByText("2 件")).toHaveFocus();
  });

  it("何も足されず、まだ続きがあれば、次の分が足されるまで待つ", async () => {
    const { rerender } = render(<Fixture state={FAILED} />);
    await press();
    rerender(<Fixture state={LOADING} />);
    rerender(<Fixture state={IDLE} />);
    rerender(<Fixture state={LOADING} />);
    expect(loadingFrame()).toHaveFocus();

    rerender(<Fixture count={3} state={IDLE} />);

    expect(screen.getByRole("link", { name: "項目3" })).toHaveFocus();
  });

  it("また失敗したら、読み直す操作へ戻す", async () => {
    const { rerender } = render(<Fixture state={FAILED} />);
    await press();
    rerender(<Fixture state={LOADING} />);

    rerender(<Fixture state={FAILED} />);

    expect(screen.getByRole("button", { name: "もう一度読み込む" })).toHaveFocus();
  });

  it("戻った操作からもう一度押しても、足された項目へ移す", async () => {
    onRetry.mockClear();
    const { rerender } = render(<Fixture state={FAILED} />);
    await press();
    rerender(<Fixture state={LOADING} />);
    rerender(<Fixture state={FAILED} />);
    await userEvent.keyboard("{Enter}");
    expect(onRetry).toHaveBeenCalledTimes(2);
    rerender(<Fixture state={LOADING} />);

    rerender(<Fixture count={4} state={IDLE} />);

    expect(screen.getByRole("link", { name: "項目3" })).toHaveFocus();
  });

  it("もう取得できなくなったら、理由の文がある枠に残す", async () => {
    const { rerender } = render(<Fixture state={FAILED} />);
    await press();
    rerender(<Fixture state={LOADING} />);

    rerender(<Fixture state={{ status: "stopped", message: "読み込み直してください。" }} />);

    expect(screen.getByText("読み込み直してください。").parentElement).toHaveFocus();
  });

  it("待つ間に利用者がほかへ移ったら、動かさない", async () => {
    const { rerender } = render(<Fixture state={FAILED} />);
    await press();
    rerender(<Fixture state={LOADING} />);
    await userEvent.click(screen.getByRole("button", { name: "ほか" }));

    rerender(<Fixture count={4} state={IDLE} />);

    expect(screen.getByRole("button", { name: "ほか" })).toHaveFocus();
  });

  it("待つ間に利用者が focus を外したら、動かさない", async () => {
    const { rerender } = render(<Fixture state={FAILED} />);
    await press();
    rerender(<Fixture state={LOADING} />);
    await act(async () => loadingFrame()?.blur());

    rerender(<Fixture count={4} state={IDLE} />);

    expect(document.body).toHaveFocus();
  });

  it("押していなければ、続きが足されても動かさない", () => {
    const { rerender } = render(<Fixture state={LOADING} />);

    rerender(<Fixture count={4} state={IDLE} />);

    expect(document.body).toHaveFocus();
  });

  it("中身が隠れている間に続きが足されたら、見えた後に移す", async () => {
    const area = hideableArea();
    const { rerender } = render(<Fixture state={FAILED} />, { wrapper: area.wrapper });
    await press();
    rerender(<Fixture state={LOADING} />);
    await act(async () => area.hide());
    rerender(<Fixture count={4} state={EXHAUSTED} />);
    expect(document.body).toHaveFocus();

    act(() => area.show());

    expect(screen.getByRole("link", { name: "項目3" })).toHaveFocus();
  });

  it("隠れている間に利用者がほかへ移ったら、見えた後も動かさない", async () => {
    const area = hideableArea();
    const { rerender } = render(<Fixture state={FAILED} />, { wrapper: area.wrapper });
    await press();
    rerender(<Fixture state={LOADING} />);
    await act(async () => area.hide());
    rerender(<Fixture count={4} state={IDLE} />);
    screen.getByRole("button", { name: "ほか" }).focus();

    act(() => area.show());

    expect(screen.getByRole("button", { name: "ほか" })).toHaveFocus();
  });

  it("画面が裏に回ったら、戻ってきた後は動かさない", async () => {
    const screenOf = (mode: "visible" | "hidden", props: FixtureProps) => (
      <Activity mode={mode}>
        <Fixture {...props} />
      </Activity>
    );
    const { rerender } = render(screenOf("visible", { state: FAILED }));
    await press();
    rerender(screenOf("visible", { state: LOADING }));
    rerender(screenOf("hidden", { state: LOADING }));

    rerender(screenOf("visible", { state: IDLE, count: 4 }));

    expect(screen.getByRole("link", { name: "項目3" })).not.toHaveFocus();
  });

  it("枠と一覧がまだ無くても、読み直しは始める", () => {
    onRetry.mockClear();
    const initialProps: { readonly state: LoadMoreState } = { state: FAILED };
    const { result, rerender } = renderHook(
      ({ state }) => useLoadMoreFocus({ state, count: 2, sentinelRef: { current: null } }),
      { initialProps },
    );
    const given = result.current.state;
    if (given.status !== "failed") throw new Error("失敗の状態ではありません。");

    given.onRetry();
    rerender({ state: EXHAUSTED });

    expect(onRetry).toHaveBeenCalledOnce();
    expect(document.body).toHaveFocus();
  });
});
