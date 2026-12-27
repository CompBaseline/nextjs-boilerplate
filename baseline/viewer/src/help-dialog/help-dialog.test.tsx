// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { HelpDialog } from "./help-dialog";

beforeEach(() => {
  vi.spyOn(window.history, "back").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "");
});

describe("HelpDialog", () => {
  it("この画面で効くキーを、動きと組にしてすべて並べる", async () => {
    render(<HelpDialog onOpenChange={vi.fn()} open={true} />);

    const descriptions = screen
      .getAllByRole("term")
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    expect(descriptions).toEqual([
      ["←", "変更前を出す"],
      ["→", "変更後を出す"],
      ["D", "違う所を塗る。もう一度で戻す"],
      ["↑", "上の画像へ移る"],
      ["↓", "下の画像へ移る"],
      ["F", "原寸で見る。もう一度で幅に合わせる"],
      ["Ctrl矢印", "画像を動かす"],
      ["Shift矢印", "画像を動かす（Ctrl と矢印を OS が使うとき）"],
      ["Space", "コメントを入力する"],
      ["Enter", "コメントの欄に居るときは、欄から出る"],
      ["Esc", "コメントの欄から出る"],
      ["ShiftEnter", "コメントの欄で改行する"],
      ["Del", "コメントを消す"],
      ["Enter", "画像を承認して次へ移る。承認済みなら外す"],
      ["CtrlEnter", "全て投稿する（確認が出る）"],
      ["CtrlF", "別の PR を開く"],
      ["H", "このヘルプを出す"],
    ]);
    expect((await axe(document.body)).violations).toEqual([]);
  });

  it("Esc で閉じるよう伝える", async () => {
    const onOpenChange = vi.fn();
    render(<HelpDialog onOpenChange={onOpenChange} open={true} />);

    await userEvent.setup().keyboard("{Escape}");

    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });
});
