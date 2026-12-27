// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useCallback, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { CommentBox, type CommentBoxProps } from "./comment-box";

function Owner({ text: initial, onWrite, ...rest }: CommentBoxProps) {
  const [text, setText] = useState(initial);
  const write = useCallback(
    (next: string) => {
      onWrite(next);
      setText(next);
    },
    [onWrite],
  );

  return <CommentBox {...rest} onWrite={write} text={text} />;
}

function show(overrides: Partial<CommentBoxProps> = {}) {
  const calls = { onWrite: vi.fn(), onRemove: vi.fn(), onRestore: vi.fn() };
  const fieldRef = createRef<HTMLTextAreaElement>();
  const props = {
    fieldRef,
    removed: false,
    outdated: false,
    saved: true,
    text: "",
    ...calls,
    ...overrides,
  };

  return { ...render(<Owner {...props} />), ...calls };
}

function field(): HTMLElement {
  return screen.getByLabelText("この画像へのコメント");
}

describe("CommentBox", () => {
  it("覆いを押すと欄に入り、打つたびに渡す", async () => {
    const user = userEvent.setup();
    const { container, onWrite } = show();
    expect((await axe(container)).violations).toEqual([]);

    await user.click(screen.getByRole("button", { name: "コメントを入力（Space）" }));
    expect(field()).toHaveFocus();
    await user.keyboard("余白");

    expect(onWrite.mock.calls).toEqual([["余"], ["余白"]]);
    expect(screen.getByText(/書いたそばから保存します/)).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("書いてある欄に入ると、続きから書ける", async () => {
    const user = userEvent.setup();
    const { onWrite } = show({ text: "余白" });

    await user.click(screen.getByRole("button", { name: "コメントを直す（Space）" }));
    await user.keyboard("が違う");

    expect(onWrite.mock.lastCall).toEqual(["余白が違う"]);
  });

  it.each(["{Enter}", "{Escape}"])("%s で欄から出る", async (key) => {
    const user = userEvent.setup();
    const { onWrite } = show({ text: "余白" });
    await user.click(screen.getByRole("button", { name: "コメントを直す（Space）" }));

    await user.keyboard(key);

    expect(field()).not.toHaveFocus();
    expect(onWrite).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "コメントを直す（Space）" })).toBeVisible();
  });

  it("Shift+Enter では改行する", async () => {
    const user = userEvent.setup();
    show({ text: "1 行目" });
    await user.click(screen.getByRole("button", { name: "コメントを直す（Space）" }));

    await user.keyboard("{Shift>}{Enter}{/Shift}2 行目");

    expect(field()).toHaveValue("1 行目\n2 行目");
    expect(field()).toHaveFocus();
  });

  it.each([
    { name: "変換を確定する Enter", init: { key: "Enter", isComposing: true } },
    { name: "変換をやめる Esc", init: { key: "Escape", keyCode: 229 } },
    { name: "Ctrl+Enter", init: { key: "Enter", ctrlKey: true } },
  ])("$name では欄から出ない", ({ init }) => {
    show();
    act(() => field().focus());

    expect(fireEvent.keyDown(field(), init)).toBe(true);
    expect(field()).toHaveFocus();
  });

  it("別の窓へ移っただけなら、戻ったときに続きを書ける", () => {
    show();
    act(() => field().focus());

    fireEvent.blur(field());

    expect(screen.getByText(/書いたそばから保存します/)).toBeInTheDocument();
  });

  it("コメントがあるときだけ、消す操作を出す", async () => {
    const { onRemove, unmount } = show({ text: "余白" });
    await userEvent.setup().click(screen.getByRole("button", { name: "コメントを消す（Del）" }));
    expect(onRemove).toHaveBeenCalledOnce();
    unmount();

    show();
    expect(screen.queryByRole("button", { name: "コメントを消す（Del）" })).not.toBeInTheDocument();
  });

  it("消した後は、元に戻す操作を出して伝える", async () => {
    const { onRestore } = show({ removed: true });
    expect(screen.getByRole("status")).toHaveTextContent("コメントを消しました。");

    await userEvent.setup().click(screen.getByRole("button", { name: "元に戻す" }));

    expect(onRestore).toHaveBeenCalledOnce();
  });

  it.each([true, false])(
    "前の画像に書いたコメントか（%s）を、欄の上で知らせる",
    async (outdated) => {
      const { container } = show({ text: "余白", outdated });

      expect(
        screen.queryAllByText(
          "前の画像に書いたコメントです。このまま送ると、前の画像へのリンクが付きます。",
        ),
      ).toHaveLength(outdated ? 1 : 0);
      expect(field()).toHaveAccessibleDescription(
        outdated
          ? "前の画像に書いたコメントです。このまま送ると、前の画像へのリンクが付きます。"
          : "",
      );
      expect((await axe(container)).violations).toEqual([]);
    },
  );

  it("保存できないときは、保存すると言わず、先に投稿するよう伝える", () => {
    show({ saved: false });
    act(() => field().focus());

    expect(screen.getByRole("alert")).toHaveTextContent("このブラウザーに保存できません。");
    expect(screen.queryByText(/書いたそばから保存します/)).not.toBeInTheDocument();
  });
});
