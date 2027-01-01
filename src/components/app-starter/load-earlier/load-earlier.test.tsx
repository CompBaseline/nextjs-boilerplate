// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { LoadEarlier, type LoadEarlierProps } from "./load-earlier";

const LABELS = {
  label: "以前の分を読む",
  loadingLabel: "以前の分を読み込んでいます",
  failureMessage: "以前の分を読み込めませんでした。",
} satisfies Omit<LoadEarlierProps, "state">;

describe("LoadEarlier", () => {
  it("待っている間は、押すと読み込みを始める", async () => {
    const onLoad = vi.fn();
    render(<LoadEarlier {...LABELS} state={{ status: "idle", onLoad }} />);

    await userEvent.click(screen.getByRole("button", { name: LABELS.label }));

    expect(onLoad).toHaveBeenCalledOnce();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("読み込んでいる間は、そう示し、押しても始めない", async () => {
    const onLoad = vi.fn();
    render(<LoadEarlier {...LABELS} state={{ status: "loading", onLoad }} />);

    await userEvent.click(screen.getByRole("button", { name: LABELS.loadingLabel }));

    expect(onLoad).not.toHaveBeenCalled();
  });

  it("失敗したら文で伝え、もう一度押せる", async () => {
    const onLoad = vi.fn();
    render(<LoadEarlier {...LABELS} state={{ status: "failed", onLoad }} />);

    expect(screen.getByRole("status")).toHaveTextContent(LABELS.failureMessage);
    await userEvent.click(screen.getByRole("button", { name: LABELS.label }));

    expect(onLoad).toHaveBeenCalledOnce();
  });

  it("もう読めなければ、代わりにすることだけを伝える", () => {
    render(<LoadEarlier {...LABELS} state={{ status: "stopped", message: "読み込み直す" }} />);

    expect(screen.getByRole("status")).toHaveTextContent("読み込み直す");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("最初まで読み終えたら何も描かない", () => {
    const { container } = render(<LoadEarlier {...LABELS} state={{ status: "exhausted" }} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("失敗した状態に、アクセシビリティ違反が無い", async () => {
    const { container } = render(
      <LoadEarlier {...LABELS} state={{ status: "failed", onLoad: () => {} }} />,
    );

    expect((await axe(container)).violations).toEqual([]);
  });
});
