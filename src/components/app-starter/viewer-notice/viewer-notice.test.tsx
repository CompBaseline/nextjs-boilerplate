// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import type { DiscardReason } from "@/model/viewer";

import { ViewerNotice } from "./viewer-notice";

const HREF = "/login?returnUrl=%2Fmypage";
const show = (reason: DiscardReason, onReload = vi.fn()) => ({
  onReload,
  ...render(<ViewerNotice onReload={onReload} reason={reason} signInHref={HREF} />),
});

describe("ViewerNotice", () => {
  it.each<[DiscardReason, string]>([
    ["changed", "ログインしている人が変わりました。"],
    ["lapsed", "ログインの状態が変わりました。"],
    ["unconfirmed", "ログインしている人を確かめられませんでした。"],
  ])("%s なら、起きたことを伝え、読み込み直す操作を出す", async (reason, title) => {
    const { onReload } = show(reason);

    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("画面を読み込み直してください。");
    await userEvent.click(screen.getByRole("button", { name: "読み込み直す" }));

    expect(onReload).toHaveBeenCalledOnce();
  });

  it("signed-out なら、ログインへ進む操作を出す", () => {
    show("signed-out");

    expect(screen.getByRole("heading", { name: "ログインしていません。" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ログインする" })).toHaveAttribute("href", HREF);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("フォーカスがどこにも無ければ、見出しへ移す", () => {
    show("changed");

    expect(screen.getByRole("heading")).toHaveFocus();
  });

  it("残っている中身を操作していれば、フォーカスを動かさない", () => {
    render(<input aria-label="検索" />);
    screen.getByLabelText("検索").focus();
    show("changed");

    expect(screen.getByLabelText("検索")).toHaveFocus();
  });

  it("出たときに 1 度だけ、見出しを渡して知らせる", () => {
    const onAppear = vi.fn();
    const draw = (reason: DiscardReason) => (
      <ViewerNotice onAppear={onAppear} onReload={vi.fn()} reason={reason} signInHref={HREF} />
    );
    const { rerender } = render(draw("unconfirmed"));
    rerender(draw("changed"));

    expect(onAppear).toHaveBeenCalledExactlyOnceWith(screen.getByRole("heading"));
  });

  it("理由が替わったら文だけを替え、フォーカスは動かさない", () => {
    const { rerender } = show("unconfirmed");
    screen.getByRole("button").focus();
    rerender(<ViewerNotice onReload={vi.fn()} reason="changed" signInHref={HREF} />);

    expect(screen.getByRole("heading")).toHaveTextContent("ログインしている人が変わりました。");
    expect(screen.getByRole("button")).toHaveFocus();
  });

  it.each<[DiscardReason, DiscardReason]>([
    ["unconfirmed", "signed-out"],
    ["signed-out", "unconfirmed"],
  ])(
    "%s から %s に替わり、フォーカスのあった操作が入れ替わったら、見出しへ移す",
    (before, after) => {
      const { rerender } = show(before);
      screen.getByRole(before === "signed-out" ? "link" : "button").focus();
      rerender(<ViewerNotice onReload={vi.fn()} reason={after} signInHref={HREF} />);

      expect(screen.getByRole("heading")).toHaveFocus();
    },
  );

  it("操作が入れ替わっても、残っている中身を操作していれば、フォーカスを動かさない", () => {
    render(<input aria-label="検索" />);
    const { rerender } = show("unconfirmed");
    screen.getByLabelText("検索").focus();
    rerender(<ViewerNotice onReload={vi.fn()} reason="signed-out" signInHref={HREF} />);

    expect(screen.getByLabelText("検索")).toHaveFocus();
  });

  it("機械で分かる a11y の問題が無い", async () => {
    const { container } = show("signed-out");

    expect((await axe(container)).violations).toEqual([]);
  });
});
