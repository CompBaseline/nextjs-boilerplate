// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { type SavedView, SavedViews } from "./saved-views";

beforeAll(() => {
  // Radix の menu と dialog は位置計算に使う API を jsdom が持たないため、実装を変えずにここで補う。
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const VIEWS = [
  { id: "recent", name: "最近更新した順" },
  { id: "mine", name: "自分の担当" },
] satisfies readonly [SavedView, ...SavedView[]];

function renderSavedViews(overrides: Partial<Parameters<typeof SavedViews>[0]> = {}) {
  const props = {
    views: VIEWS,
    currentViewId: "mine",
    onSelect: vi.fn(),
    onCreate: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  };
  const { rerender } = render(<SavedViews {...props} />);

  return {
    ...props,
    update: (next: Partial<Parameters<typeof SavedViews>[0]>) =>
      rerender(<SavedViews {...props} {...next} />),
  };
}

function nameForm() {
  return within(screen.getByRole("dialog")).getByRole("textbox", { name: "名前" }).closest("form");
}

async function openMenu(name: string) {
  await userEvent.click(screen.getByRole("button", { name }));

  return screen.getByRole("menu");
}

async function openItem(menuItemName: string, triggerName = "自分の担当") {
  const menu = await openMenu(triggerName);

  await userEvent.click(within(menu).getByRole("menuitem", { name: menuItemName }));
  await screen.findByRole(menuItemName === "削除" ? "alertdialog" : "dialog");
}

/** 入力の dialog に、閉じる動きを付ける。動きは終わらないので、閉じた後も DOM に残る。 */
function animateNameDialog() {
  const original = window.getComputedStyle.bind(window);
  const spy = vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
    const style = original(element, pseudo);

    if (element.getAttribute("role") === "dialog") {
      Object.defineProperty(style, "animationName", {
        get: () => element.getAttribute("data-state"),
      });
    }

    return style;
  });

  onTestFinished(() => spy.mockRestore());
}

describe("SavedViews", () => {
  it("選択中の条件の名前を trigger に出す", () => {
    renderSavedViews();

    expect(screen.getByRole("button", { name: "自分の担当" })).toBeInTheDocument();
  });

  it("条件を当てていないときは操作の名前を trigger に出す", () => {
    renderSavedViews({ currentViewId: null });

    expect(screen.getByRole("button", { name: "保存した条件" })).toBeInTheDocument();
  });

  it("操作の名前を呼び出し元が差し替えられる", () => {
    renderSavedViews({ currentViewId: null, label: "表示する条件" });

    expect(screen.getByRole("button", { name: "表示する条件" })).toBeInTheDocument();
  });

  it("保存した条件を選択肢として並べ、いま当てているものを選択済みにする", async () => {
    renderSavedViews();

    const menu = await openMenu("自分の担当");

    expect(within(menu).getByRole("menuitemradio", { name: "自分の担当" })).toBeChecked();
    expect(within(menu).getByRole("menuitemradio", { name: "最近更新した順" })).not.toBeChecked();
  });

  it("条件を選んだことを呼び出し元へ返す", async () => {
    const { onSelect } = renderSavedViews();

    const menu = await openMenu("自分の担当");

    await userEvent.click(within(menu).getByRole("menuitemradio", { name: "最近更新した順" }));

    expect(onSelect).toHaveBeenCalledWith("recent");
  });

  it("保存した条件が無いときは選択肢を出さず、その旨を示す", async () => {
    renderSavedViews({ currentViewId: null, views: [] });

    const menu = await openMenu("保存した条件");

    expect(within(menu).queryAllByRole("menuitemradio")).toHaveLength(0);
    expect(
      within(menu).getByRole("menuitem", { name: "保存した条件はありません" }),
    ).toHaveAttribute("data-disabled");
  });

  it("条件を当てていない間は名前の変更と削除を選ばせない", async () => {
    renderSavedViews({ currentViewId: null });

    const menu = await openMenu("保存した条件");

    expect(within(menu).getByRole("menuitem", { name: "名前を変更" })).toHaveAttribute(
      "data-disabled",
    );
    expect(within(menu).getByRole("menuitem", { name: "削除" })).toHaveAttribute("data-disabled");
    expect(within(menu).getByRole("menuitem", { name: "現在の条件を保存" })).not.toHaveAttribute(
      "data-disabled",
    );
  });

  it("いまの条件へ名前を付けて保存したことを呼び出し元へ返す", async () => {
    const { onCreate } = renderSavedViews();

    await openItem("現在の条件を保存");
    await userEvent.clear(screen.getByRole("textbox", { name: "名前" }));
    await userEvent.type(screen.getByRole("textbox", { name: "名前" }), "未対応だけ");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(onCreate).toHaveBeenCalledWith("未対応だけ");
  });

  it("名前の前後の空白は落として渡す", async () => {
    const { onCreate } = renderSavedViews();

    await openItem("現在の条件を保存");
    await userEvent.clear(screen.getByRole("textbox", { name: "名前" }));
    await userEvent.type(screen.getByRole("textbox", { name: "名前" }), "  未対応だけ  ");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(onCreate).toHaveBeenCalledWith("未対応だけ");
  });

  it("空白だけの名前では保存させない", async () => {
    const { onCreate } = renderSavedViews();

    await openItem("現在の条件を保存");
    await userEvent.clear(screen.getByRole("textbox", { name: "名前" }));
    await userEvent.type(screen.getByRole("textbox", { name: "名前" }), "   ");

    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("form から直接送信されても空白だけの名前は保存しない", async () => {
    const { onCreate } = renderSavedViews();

    await openItem("現在の条件を保存");
    await userEvent.clear(screen.getByRole("textbox", { name: "名前" }));
    await userEvent.type(screen.getByRole("textbox", { name: "名前" }), "  ");

    // **ここは `user-event` を使いません。**空白だけの名前では保存が押せず、browser は
    // 既定のボタンが押せない form を Enter で送信しません。この判定は届いてしまった場合の
    // 防御なので、browser が出さない形を組み立てて確かめます。
    fireEvent.submit(nameForm() ?? document.createElement("form"));

    expect(onCreate).not.toHaveBeenCalled();
  });

  it.each([
    { item: "名前を変更", role: "dialog" },
    { item: "削除", role: "alertdialog" },
  ])("$item の途中で対象の条件が消えたら閉じ、戻って来ても開かない", async ({ item, role }) => {
    const { onDelete, onRename, update } = renderSavedViews();

    await openItem(item);
    update({ views: [VIEWS[0]] });
    await waitFor(() => expect(screen.queryByRole(role)).not.toBeInTheDocument());
    update({ views: VIEWS });

    expect(screen.queryByRole(role)).not.toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
    expect(onRename).not.toHaveBeenCalled();
  });

  it("名前の変更の途中で選択が別の条件に替わっても、選んだ条件の名前を変える", async () => {
    const { onRename, update } = renderSavedViews();

    await openItem("名前を変更");
    update({ currentViewId: "recent" });
    const input = screen.getByRole("textbox", { name: "名前" });
    expect(input).toHaveValue("自分の担当");
    await userEvent.type(input, "（今週）");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(onRename).toHaveBeenCalledExactlyOnceWith("mine", "自分の担当（今週）");
  });

  it("削除の確認の途中で選択が別の条件に替わっても、選んだ条件を消す", async () => {
    const { onDelete, update } = renderSavedViews();

    await openItem("削除");
    update({ currentViewId: "recent" });
    const confirmation = screen.getByRole("alertdialog");
    expect(confirmation).toHaveAccessibleDescription(expect.stringContaining("自分の担当"));
    await userEvent.click(within(confirmation).getByRole("button", { name: "削除" }));

    expect(onDelete).toHaveBeenCalledExactlyOnceWith("mine");
  });

  it.each([
    {
      item: "名前を変更",
      role: "dialog",
      confirm: "保存",
      callback: "onRename",
      args: ["mine", "自分の担当"],
    },
    { item: "削除", role: "alertdialog", confirm: "削除", callback: "onDelete", args: ["mine"] },
  ] as const)(
    "$item を選んでから開くまでに選択が替わっても、選んだ条件を対象にする",
    async ({ item, role, confirm, callback, args }) => {
      const { update, ...callbacks } = renderSavedViews();
      const menu = await openMenu("自分の担当");

      fireEvent.click(within(menu).getByRole("menuitem", { name: item }));
      expect(screen.queryByRole(role)).not.toBeInTheDocument();
      update({ currentViewId: "recent" });
      const opened = await screen.findByRole(role);
      await userEvent.click(within(opened).getByRole("button", { name: confirm }));

      expect(callbacks[callback]).toHaveBeenCalledExactlyOnceWith(...args);
    },
  );

  it.each([
    { item: "現在の条件を保存", title: "条件を保存", callback: "onCreate", other: "onRename" },
    { item: "名前を変更", title: "条件の名前を変更", callback: "onRename", other: "onCreate" },
  ] as const)(
    "$item の入力が閉じる動きの間は、見出しを替えず、もう一度送信しても受け付けない",
    async ({ item, title, callback, other }) => {
      animateNameDialog();
      const callbacks = renderSavedViews();

      await openItem(item);
      const dialog = screen.getByRole("dialog");
      const input = within(dialog).getByRole("textbox", { name: "名前" });
      await userEvent.type(input, "別名");
      await userEvent.click(within(dialog).getByRole("button", { name: "保存" }));
      expect(dialog).toHaveAttribute("data-state", "closed");
      expect(dialog).toHaveTextContent(title);
      expect(input).toBeInTheDocument();
      fireEvent.submit(input);

      expect(callbacks[callback]).toHaveBeenCalledOnce();
      expect(callbacks[other]).not.toHaveBeenCalled();
    },
  );

  it("入力が閉じる動きの間に削除の確認を開いても、残った入力の送信で対象の名前を変えない", async () => {
    animateNameDialog();
    const { onCreate, onRename } = renderSavedViews();

    await openItem("現在の条件を保存");
    const dialog = screen.getByRole("dialog");
    const input = within(dialog).getByRole("textbox", { name: "名前" });
    await userEvent.type(input, "別名");
    await userEvent.click(within(dialog).getByRole("button", { name: "キャンセル" }));
    // 閉じる動きの間は、入力の外が読み上げの対象から外れたままになる。
    await userEvent.click(screen.getByRole("button", { name: "自分の担当", hidden: true }));
    await userEvent.click(screen.getByRole("menuitem", { name: "削除", hidden: true }));
    await screen.findByRole("alertdialog", { hidden: true });
    expect(input).toBeInTheDocument();
    fireEvent.submit(input);

    expect(onCreate).not.toHaveBeenCalled();
    expect(onRename).not.toHaveBeenCalled();
  });

  it("既定では条件を当てていない扱いにする", () => {
    render(
      <SavedViews
        onCreate={vi.fn()}
        onDelete={vi.fn()}
        onRename={vi.fn()}
        onSelect={vi.fn()}
        views={VIEWS}
      />,
    );

    expect(screen.getByRole("button", { name: "保存した条件" })).toBeInTheDocument();
  });

  it("名前の変更では選択中の条件の名前を初期値にする", async () => {
    renderSavedViews();

    await openItem("名前を変更");

    expect(screen.getByRole("textbox", { name: "名前" })).toHaveValue("自分の担当");
  });

  it("名前を変えたことを、対象の条件とともに呼び出し元へ返す", async () => {
    const { onRename } = renderSavedViews();

    await openItem("名前を変更");
    await userEvent.clear(screen.getByRole("textbox", { name: "名前" }));
    await userEvent.type(screen.getByRole("textbox", { name: "名前" }), "自分の担当（今週）");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(onRename).toHaveBeenCalledWith("mine", "自分の担当（今週）");
  });

  it("入力の dialog は名前を説明とともに示す", async () => {
    renderSavedViews();

    await openItem("名前を変更");

    const dialog = screen.getByRole("dialog");

    expect(dialog).toHaveAccessibleName("条件の名前を変更");
    expect(dialog).toHaveAccessibleDescription(
      "一覧に出す名前を書き換えます。条件そのものは変わりません。",
    );
  });

  it("削除は取り消せない操作として確認を挟む", async () => {
    renderSavedViews();

    await openItem("削除");

    const dialog = screen.getByRole("alertdialog");

    expect(dialog).toHaveAccessibleName("条件を削除");
    expect(dialog).toHaveAccessibleDescription("「自分の担当」を削除します。取り消せません。");
  });

  it("確認したときだけ削除を呼び出し元へ返す", async () => {
    const { onDelete } = renderSavedViews();

    await openItem("削除");
    await userEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "削除" }),
    );

    expect(onDelete).toHaveBeenCalledWith("mine");
  });

  it("確認をやめたときは削除しない", async () => {
    const { onDelete } = renderSavedViews();

    await openItem("削除");
    await userEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "キャンセル" }),
    );

    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("入力をやめたときは保存しない", async () => {
    const { onRename } = renderSavedViews();

    await openItem("名前を変更");
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "キャンセル" }),
    );

    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    { item: "現在の条件を保存", role: "dialog" },
    { item: "名前を変更", role: "dialog" },
    { item: "削除", role: "alertdialog" },
  ])("$item をやめると、focus が trigger へ戻る", async ({ item, role }) => {
    renderSavedViews();

    await openItem(item);
    await userEvent.click(
      within(screen.getByRole(role)).getByRole("button", { name: "キャンセル" }),
    );

    await waitFor(() => expect(screen.getByRole("button", { name: "自分の担当" })).toHaveFocus());
  });

  it("名前の変更をやめた後に保存を開くと、名前は空から始まる", async () => {
    renderSavedViews();

    await openItem("名前を変更");
    expect(screen.getByRole("textbox", { name: "名前" })).toHaveValue("自分の担当");
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "キャンセル" }),
    );
    await openItem("現在の条件を保存");

    expect(screen.getByRole("textbox", { name: "名前" })).toHaveValue("");
  });

  it("a11y 自動検査に違反しない", async () => {
    const { baseElement } = render(
      <SavedViews
        currentViewId="mine"
        onCreate={vi.fn()}
        onDelete={vi.fn()}
        onRename={vi.fn()}
        onSelect={vi.fn()}
        views={VIEWS}
      />,
    );

    await openMenu("自分の担当");

    const result = await axe(baseElement, {
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });

    expect(result.violations).toEqual([]);
  });
});
