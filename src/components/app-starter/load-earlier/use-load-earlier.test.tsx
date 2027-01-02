// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, useCallback, useRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

import { LoadEarlier } from "./load-earlier";
import { useLoadEarlier } from "./use-load-earlier";

type Reading = {
  readonly signal: AbortSignal;
  readonly resolve: (value: string) => void;
  readonly reject: (error: unknown) => void;
};

let readings: Reading[] = [];

function read(signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    readings.push({ signal, resolve, reject });
  });
}

const onRead = vi.fn<(value: string) => void>();
const onSignedOut = vi.fn();

const LAST = "最後の分";

function Fixture({ hasEarlier = true, isUnread = false }) {
  const frameRef = useRef<HTMLElement>(null);
  const [isWhole, setIsWhole] = useState(false);
  const take = useCallback((value: string) => {
    onRead(value);
    setIsWhole(value === LAST);
  }, []);
  const state = useLoadEarlier({
    hasEarlier: hasEarlier && !isWhole,
    isUnread,
    frameRef,
    read,
    onRead: take,
    onSignedOut,
  });

  return (
    <>
      <section aria-label="一覧" ref={frameRef} tabIndex={-1}>
        <LoadEarlier
          failureMessage="読み込めませんでした"
          label="読む"
          loadingLabel="読み込み中"
          state={state}
        />
      </section>
      <button type="button">ほか</button>
    </>
  );
}

function press(): Promise<void> {
  return userEvent.click(screen.getByRole("button", { name: "読む" }));
}

/** `index` 番目の読み込みに答える。 */
async function answer(index: number, settle: (reading: Reading) => void): Promise<void> {
  const reading = readings[index];
  if (reading === undefined) throw new Error(`${index} 番目の読み込みがありません。`);

  await act(async () => settle(reading));
}

beforeEach(() => {
  readings = [];
  onRead.mockReset();
  onSignedOut.mockReset();
});

describe("useLoadEarlier", () => {
  it("押すと 1 回だけ読み、届いた分を渡して、また押せる状態へ戻る", async () => {
    render(<Fixture />);

    await press();
    await userEvent.click(screen.getByRole("button", { name: "読み込み中" }));
    expect(readings).toHaveLength(1);
    await answer(0, ({ resolve }) => resolve("以前の分"));

    expect(onRead).toHaveBeenCalledExactlyOnceWith("以前の分");
    expect(screen.getByRole("button", { name: "読む" })).toHaveFocus();
  });

  it("以前の分が残っていなければ、操作を出さない", () => {
    render(<Fixture hasEarlier={false} />);

    expect(screen.queryByRole("button", { name: "読む" })).not.toBeInTheDocument();
  });

  it("最後の分を読み終えたら、操作に置いた focus を枠へ移す", async () => {
    render(<Fixture />);

    await press();
    await answer(0, ({ resolve }) => resolve(LAST));

    expect(screen.getByRole("region", { name: "一覧" })).toHaveFocus();
  });

  it("読んでいる間に、別の所で最後まで届いて操作が消えても、focus を枠へ移す", async () => {
    const { rerender } = render(<Fixture />);

    await press();
    rerender(<Fixture hasEarlier={false} />);

    expect(screen.getByRole("region", { name: "一覧" })).toHaveFocus();
  });

  it("操作から focus を外した後なら、操作が消えても枠へ移さない", async () => {
    const { rerender } = render(<Fixture />);
    await press();
    await act(async () => screen.getByRole("button", { name: "読み込み中" }).blur());

    rerender(<Fixture hasEarlier={false} />);

    expect(document.body).toHaveFocus();
  });

  it("枠の中で操作から focus を移した後も、移した先のままにする", async () => {
    const { rerender } = render(<Fixture />);
    const frame = screen.getByRole("region", { name: "一覧" });
    await press();
    await act(async () => frame.focus());

    rerender(<Fixture hasEarlier={false} />);

    expect(frame).toHaveFocus();
  });

  it("画面が隠れている間に操作が消えたら、戻っても focus を動かさない", async () => {
    const { rerender } = render(
      <Activity mode="visible">
        <Fixture />
      </Activity>,
    );
    await press();

    rerender(
      <Activity mode="hidden">
        <Fixture />
      </Activity>,
    );
    await act(async () =>
      rerender(
        <Activity mode="hidden">
          <Fixture hasEarlier={false} />
        </Activity>,
      ),
    );
    rerender(
      <Activity mode="visible">
        <Fixture hasEarlier={false} />
      </Activity>,
    );

    expect(document.body).toHaveFocus();
  });

  it("操作に置いた focus は、画面が隠れて戻った後でも、操作が消えたら枠へ移す", async () => {
    const { rerender } = render(
      <Activity mode="visible">
        <Fixture />
      </Activity>,
    );
    await press();
    for (const mode of ["hidden", "visible"] as const) {
      rerender(
        <Activity mode={mode}>
          <Fixture />
        </Activity>,
      );
    }

    rerender(
      <Activity mode="visible">
        <Fixture hasEarlier={false} />
      </Activity>,
    );

    expect(screen.getByRole("region", { name: "一覧" })).toHaveFocus();
  });

  it("操作に focus が無ければ、操作が消えても focus を動かさない", () => {
    const { rerender } = render(<Fixture />);

    rerender(<Fixture hasEarlier={false} />);

    expect(document.body).toHaveFocus();
  });

  it("読んでいる間に focus を枠の外へ移していれば、動かさない", async () => {
    render(<Fixture />);

    await press();
    await userEvent.click(screen.getByRole("button", { name: "ほか" }));
    await answer(0, ({ resolve }) => resolve(LAST));

    expect(screen.getByRole("button", { name: "ほか" })).toHaveFocus();
  });

  it("失敗したら伝え、押し直すともう一度読む", async () => {
    render(<Fixture />);

    await press();
    await answer(0, ({ reject }) => reject(createAppError(ErrorKind.UNAVAILABLE)));
    expect(screen.getByRole("status")).toHaveTextContent("読み込めませんでした");
    expect(onSignedOut).not.toHaveBeenCalled();
    await press();

    expect(readings).toHaveLength(2);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("読めていないと知らされている間だけ、失敗を伝える", () => {
    const { rerender } = render(<Fixture />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    rerender(<Fixture isUnread={true} />);
    expect(screen.getByRole("status")).toHaveTextContent("読み込めませんでした");
    rerender(<Fixture />);

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("画面を開いた人が替わっていたら止めて伝え、操作を出さない", async () => {
    render(<Fixture />);

    await press();
    await answer(0, ({ reject }) => reject(createAppError(ErrorKind.VIEWER_CHANGED)));

    expect(screen.getByRole("status")).toHaveTextContent("ログインしている人が変わりました");
    expect(screen.queryByRole("button", { name: "読む" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "一覧" })).toHaveFocus();
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it("人が替わって止めるときも、枠の外へ移した focus は動かさない", async () => {
    render(<Fixture />);

    await press();
    await userEvent.click(screen.getByRole("button", { name: "ほか" }));
    await answer(0, ({ reject }) => reject(createAppError(ErrorKind.VIEWER_CHANGED)));

    expect(screen.getByRole("button", { name: "ほか" })).toHaveFocus();
  });

  it("ログインが切れていたら知らせる", async () => {
    render(<Fixture />);

    await press();
    await answer(0, ({ reject }) => reject(createAppError(ErrorKind.UNAUTHENTICATED)));

    expect(onSignedOut).toHaveBeenCalledOnce();
  });

  it.each([
    { how: "届いた分を渡さない", settle: ({ resolve }: Reading) => resolve("遅れた分") },
    {
      how: "失敗を伝えない",
      settle: ({ reject }: Reading) => reject(createAppError(ErrorKind.CANCELED)),
    },
  ])("画面が隠れたら打ち切って$how。戻れば、また押せる", async ({ settle }) => {
    const { rerender } = render(
      <Activity mode="visible">
        <Fixture />
      </Activity>,
    );
    await press();

    rerender(
      <Activity mode="hidden">
        <Fixture />
      </Activity>,
    );
    expect(readings[0]?.signal.aborted).toBe(true);
    await answer(0, settle);
    rerender(
      <Activity mode="visible">
        <Fixture />
      </Activity>,
    );

    expect(onRead).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.getByRole("button", { name: "読む" })).toBeVisible();
  });
});
