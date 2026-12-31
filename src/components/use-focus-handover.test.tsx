// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import { Activity, useRef } from "react";
import { describe, expect, it } from "vitest";

import { hideableArea } from "./personal-layer.fixture";
import { useFocusHandover } from "./use-focus-handover";

function Fixture({ isOffered = true, mode = "visible" }: { isOffered?: boolean; mode?: Mode }) {
  return (
    <Activity mode={mode}>
      <Panel isOffered={isOffered} />
    </Activity>
  );
}

type Mode = "visible" | "hidden";

function Panel({ isOffered }: { isOffered: boolean }) {
  const withinRef = useRef<HTMLDivElement>(null);
  const toRef = useRef<HTMLParagraphElement>(null);
  useFocusHandover({ isOffered, withinRef, toRef });

  return (
    <>
      <p data-testid="to" ref={toRef} tabIndex={-1}>
        移し先
      </p>
      <div ref={withinRef}>
        {isOffered ? <button type="button">操作</button> : null}
        <button type="button">隣</button>
      </div>
    </>
  );
}

/** 名前の操作へ focus を置く。 */
async function focus(name: string): Promise<void> {
  await act(async () => screen.getByRole("button", { name }).focus());
}

describe("useFocusHandover", () => {
  it("操作が focus を持ったまま消えたら、移し先へ移す", async () => {
    const { rerender } = render(<Fixture />);
    await focus("操作");

    rerender(<Fixture isOffered={false} />);

    expect(screen.getByTestId("to")).toHaveFocus();
  });

  it("操作に focus が無かったら、動かさない", () => {
    const { rerender } = render(<Fixture />);

    rerender(<Fixture isOffered={false} />);

    expect(document.body).toHaveFocus();
  });

  it("先に focus を外していたら、動かさない", async () => {
    const { rerender } = render(<Fixture />);
    await focus("操作");
    await act(async () => screen.getByRole("button", { name: "操作" }).blur());

    rerender(<Fixture isOffered={false} />);

    expect(document.body).toHaveFocus();
  });

  it("囲みの中のほかの要素へ移っていたら、そこに残す", async () => {
    const { rerender } = render(<Fixture />);
    await focus("操作");
    await focus("隣");

    rerender(<Fixture isOffered={false} />);

    expect(screen.getByRole("button", { name: "隣" })).toHaveFocus();
  });

  it("画面が隠れている間に消えたら、戻っても動かさない", async () => {
    const { rerender } = render(<Fixture />);
    await focus("操作");

    rerender(<Fixture mode="hidden" />);
    rerender(<Fixture isOffered={false} mode="hidden" />);
    rerender(<Fixture isOffered={false} />);

    expect(document.body).toHaveFocus();
  });

  it("画面が隠れて戻った後でも、focus を持ったまま消えたら移す", async () => {
    const { rerender } = render(<Fixture />);
    await focus("操作");
    rerender(<Fixture mode="hidden" />);
    rerender(<Fixture />);

    rerender(<Fixture isOffered={false} />);

    expect(screen.getByTestId("to")).toHaveFocus();
  });

  it("人ごとの中身を隠している間に、focus を持っていた操作が消えたら、見えた後に移す", async () => {
    const { hide, show, wrapper } = hideableArea();
    const { rerender } = render(<Fixture />, { wrapper });
    await focus("操作");
    await act(async () => hide());
    rerender(<Fixture isOffered={false} />);
    expect(document.body).toHaveFocus();

    act(show);

    expect(screen.getByTestId("to")).toHaveFocus();
  });

  it("人ごとの中身を隠している間に操作が消え、見えたときに focus がほかにあれば、奪わない", async () => {
    const { hide, show, wrapper } = hideableArea();
    const { rerender } = render(<Fixture />, { wrapper });
    await focus("操作");
    await act(async () => hide());
    rerender(<Fixture isOffered={false} />);
    await focus("隣");

    act(show);

    expect(screen.getByRole("button", { name: "隣" })).toHaveFocus();
  });
});
