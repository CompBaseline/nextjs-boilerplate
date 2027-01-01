// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Link from "next/link";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { registerPersonalFocus } from "../../personal-layer";
import { hideableArea } from "../../personal-layer.fixture";
import { NavigationGuard } from "./navigation-guard";

const push = vi.fn();
const replace = vi.fn();

function preventDefault(event: { preventDefault: () => void }) {
  event.preventDefault();
}

vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace }) }));

beforeEach(() => {
  push.mockClear();
  replace.mockClear();
});

function GuardFixture({ when = true }: { when?: boolean }) {
  return (
    <NavigationGuard when={when}>
      <Link href="/settings">設定</Link>
      <Link href="/downloads" download>
        資料
      </Link>
      <Link href="/external" target="_blank" rel="noreferrer">
        別タブ
      </Link>
      <a href="https://example.com/other">外部サイト</a>
    </NavigationGuard>
  );
}

describe("NavigationGuard", () => {
  it("未保存のまま link を押すと遷移を止めて確認する", async () => {
    render(<GuardFixture />);

    await userEvent.click(screen.getByRole("link", { name: "設定" }));

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("続行すると、確認が積んだ履歴を置き換えて移る", async () => {
    render(<GuardFixture />);
    await userEvent.click(screen.getByRole("link", { name: "設定" }));

    await userEvent.click(screen.getByRole("button", { name: "移動する" }));

    expect(replace).toHaveBeenCalledExactlyOnceWith("/settings");
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("留まると遷移しない", async () => {
    render(<GuardFixture />);
    await userEvent.click(screen.getByRole("link", { name: "設定" }));

    await userEvent.click(screen.getByRole("button", { name: "留まる" }));

    expect(replace).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("留まると押した link へ focus が戻る", async () => {
    render(<GuardFixture />);
    const link = screen.getByRole("link", { name: "設定" });
    link.focus();
    await userEvent.click(link);

    await userEvent.click(screen.getByRole("button", { name: "留まる" }));

    await waitFor(() => expect(link).toHaveFocus());
  });

  it("focus を持たない link を押しても、留まるとその link へ focus が戻る", async () => {
    render(<GuardFixture />);
    const link = screen.getByRole("link", { name: "設定" });

    // Safari は link を押しても focus を移さない。その並びを組み立てる。
    fireEvent.click(link);
    expect(link).not.toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "留まる" }));

    await waitFor(() => expect(link).toHaveFocus());
  });

  /** 確認を開いた後に link を隠し、確認を閉じる。 */
  async function stayWhileHidden() {
    const { focus, hide, show } = hideableArea();
    render(
      <>
        <GuardFixture />
        <button type="button">検索</button>
      </>,
    );
    const link = screen.getByRole("link", { name: "設定" });
    onTestFinished(registerPersonalFocus([link], focus));
    await userEvent.click(link);
    act(hide);
    await userEvent.click(screen.getByRole("button", { name: "留まる" }));
    // focus の自動の復帰は、確認が外れた後のタイマーで走る。
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    expect(link).not.toHaveFocus();

    return { link, show };
  }

  it("link が隠れている間に留まると、見えた後に、その link へ focus を戻す", async () => {
    const { link, show } = await stayWhileHidden();

    act(show);

    expect(link).toHaveFocus();
  });

  it("link が隠れている間に留まり、見えたときに focus がほかにあれば、奪わない", async () => {
    const { show } = await stayWhileHidden();
    const search = screen.getByRole("button", { name: "検索" });
    act(() => search.focus());

    act(show);

    expect(search).toHaveFocus();
  });

  it("when が false なら傍受しない", async () => {
    render(<GuardFixture when={false} />);

    await userEvent.click(screen.getByRole("link", { name: "設定" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("download 指定の link は対象にしない", async () => {
    render(<GuardFixture />);

    await userEvent.click(screen.getByRole("link", { name: "資料" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("別タブで開く link は対象にしない", async () => {
    render(<GuardFixture />);

    await userEvent.click(screen.getByRole("link", { name: "別タブ" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("別 origin の link は対象にしない", async () => {
    render(<GuardFixture />);

    await userEvent.click(screen.getByRole("link", { name: "外部サイト" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it.each(["Meta", "Control", "Shift", "Alt"])(
    "%s を押しながらの click は、ブラウザの別の操作なので対象にしない",
    async (key) => {
      render(<GuardFixture />);

      // 修飾キーの押下状態は同じ instance の中でしか続かない。
      const user = userEvent.setup();

      await user.keyboard(`{${key}>}`);
      await user.click(screen.getByRole("link", { name: "設定" }));
      await user.keyboard(`{/${key}}`);

      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    },
  );

  it("現在地と同じ URL への link は遷移が起きないので対象にしない", async () => {
    render(
      <NavigationGuard when>
        <Link href={window.location.pathname}>現在地</Link>
      </NavigationGuard>,
    );

    await userEvent.click(screen.getByRole("link", { name: "現在地" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("hash だけが違う link はページ内の移動なので対象にしない", async () => {
    render(
      <NavigationGuard when>
        <a href="#price">価格へ</a>
      </NavigationGuard>,
    );

    await userEvent.click(screen.getByRole("link", { name: "価格へ" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("別のページへの link は、検索条件と hash を残して遷移する", async () => {
    render(
      <NavigationGuard when>
        <Link href="/settings?tab=profile#name">プロフィール設定</Link>
      </NavigationGuard>,
    );
    await userEvent.click(screen.getByRole("link", { name: "プロフィール設定" }));

    await userEvent.click(screen.getByRole("button", { name: "移動する" }));

    expect(replace).toHaveBeenCalledExactlyOnceWith("/settings?tab=profile#name");
  });

  it("検索条件だけが違う link は、確認してから遷移する", async () => {
    render(
      <NavigationGuard when>
        <Link href={`${window.location.pathname}?tab=profile`}>プロフィール</Link>
      </NavigationGuard>,
    );
    await userEvent.click(screen.getByRole("link", { name: "プロフィール" }));
    expect(replace).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "移動する" }));

    expect(replace).toHaveBeenCalledExactlyOnceWith(`${window.location.pathname}?tab=profile`);
  });

  it("link 以外の場所の click は傍受しない", async () => {
    render(
      <NavigationGuard when>
        <button type="button">保存</button>
      </NavigationGuard>,
    );

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("中クリックは別タブで開く操作なので傍受しない", () => {
    render(<GuardFixture />);

    // **ここは `user-event` を使いません。**browser は主ボタン以外の押下で `click` を出さず
    // （出すのは `auxclick`）、実際の入力を再現する手段では `onClick` へ届きません。この
    // 見張りは届いてしまった場合の防御なので、browser が出さない形を組み立てて確かめます。
    fireEvent.click(screen.getByRole("link", { name: "設定" }), { button: 1 });

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("外側で既に止められた click は二重に扱わない", async () => {
    render(
      <div onClickCapture={preventDefault}>
        <NavigationGuard when>
          <Link href="/settings">設定</Link>
        </NavigationGuard>
      </div>,
    );

    await userEvent.click(screen.getByRole("link", { name: "設定" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    render(<GuardFixture />);
    await userEvent.click(screen.getByRole("link", { name: "設定" }));

    const result = await axe(screen.getByRole("alertdialog"), {
      rules: { "color-contrast": { enabled: false } },
    });

    expect(result.violations).toEqual([]);
  });

  it("包んだ箱をレイアウトに参加させない", () => {
    const { container } = render(
      <NavigationGuard description="説明" title="題" when={true}>
        <p>中身</p>
      </NavigationGuard>,
    );

    expect(container.querySelector('[data-slot="navigation-guard"]')).toHaveClass("contents");
  });

  it("確認の文言を呼び出し元が差し替えられる", async () => {
    render(
      <NavigationGuard
        cancelLabel="編集を続ける"
        confirmLabel="破棄して移動"
        description="下書きは保存されません。"
        title="下書きが残っています"
        when
      >
        <Link href="/settings">設定</Link>
      </NavigationGuard>,
    );
    await userEvent.click(screen.getByRole("link", { name: "設定" }));

    expect(screen.getByRole("alertdialog", { name: "下書きが残っています" })).toBeInTheDocument();
    expect(screen.getByText("下書きは保存されません。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "破棄して移動" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "編集を続ける" })).toBeInTheDocument();
  });
});
