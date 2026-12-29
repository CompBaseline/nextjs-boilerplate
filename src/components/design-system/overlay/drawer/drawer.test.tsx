// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Link from "next/link";
import { useCallback, useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { overlayHistoryStore } from "../overlay-history-store";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerOverlay,
  DrawerPortal,
  DrawerTitle,
  DrawerTrigger,
} from "./drawer";
import { DRAWER_DIRECTION, type DrawerDirection } from "./drawer.definition";

beforeAll(() => {
  // vaul は開くときに媒体クエリを参照するが、jsdom は matchMedia を持たないためここで補う。
  window.matchMedia ??= vi.fn().mockReturnValue({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
});

function DrawerFixture({
  defaultOpen = false,
  direction,
  dismissible,
  onOpenChange,
  open,
}: {
  defaultOpen?: boolean;
  direction?: DrawerDirection;
  dismissible?: boolean;
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
}) {
  return (
    <Drawer
      defaultOpen={defaultOpen}
      direction={direction}
      dismissible={dismissible}
      onOpenChange={onOpenChange}
      open={open}
    >
      <DrawerTrigger>補足を開く</DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>表示条件</DrawerTitle>
          <DrawerDescription>条件を満たす項目だけを一覧に表示します。</DrawerDescription>
        </DrawerHeader>
        <DrawerFooter>
          <DrawerClose>戻る</DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}

type DrawerOwner = "制御しない" | "受けて閉じる" | "断る";

/** `dismissible={false}` の drawer を開いておく持ち主。 */
function NonDismissibleFixture({
  onOpenChange,
  owner,
}: {
  onOpenChange: (open: boolean, isForced?: boolean) => void;
  owner: DrawerOwner;
}) {
  const [open, setOpen] = useState(true);
  const change = useCallback(
    (next: boolean, isForced?: boolean) => {
      onOpenChange(next, isForced);
      if (owner === "受けて閉じる") setOpen(next);
    },
    [onOpenChange, owner],
  );

  return owner === "制御しない" ? (
    <DrawerFixture defaultOpen dismissible={false} />
  ) : (
    <DrawerFixture dismissible={false} onOpenChange={change} open={open} />
  );
}

function TriggerlessDrawerFixture() {
  const [open, setOpen] = useState(false);
  const openSurface = useCallback(() => setOpen(true), []);

  return (
    <>
      <button onClick={openSurface} type="button">
        一覧から開く
      </button>
      <Drawer onOpenChange={setOpen} open={open}>
        <DrawerTrigger>補足を開く</DrawerTrigger>
        <DrawerContent aria-describedby={undefined}>
          <DrawerTitle>表示条件</DrawerTitle>
        </DrawerContent>
      </Drawer>
    </>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Drawer", () => {
  it("開くまで内容を表示しない", () => {
    render(<DrawerFixture />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("trigger の操作で開き、title と説明を関連付ける", async () => {
    render(<DrawerFixture />);

    await userEvent.click(screen.getByRole("button", { name: "補足を開く" }));

    const content = screen.getByRole("dialog", { name: "表示条件" });

    expect(content).toHaveAttribute("data-slot", "drawer-content");
    expect(content).toHaveAccessibleDescription("条件を満たす項目だけを一覧に表示します。");
  });

  it("不可逆操作の確認用ではないため alertdialog ではなく dialog の意味論を持つ", () => {
    render(<DrawerFixture defaultOpen />);

    expect(screen.getByRole("dialog", { name: "表示条件" })).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("既定では画面下端から引き出す", () => {
    render(<DrawerFixture defaultOpen />);

    expect(screen.getByRole("dialog", { name: "表示条件" })).toHaveAttribute(
      "data-vaul-drawer-direction",
      DRAWER_DIRECTION.BOTTOM,
    );
  });

  it("direction で指定した方向から引き出す", () => {
    render(<DrawerFixture defaultOpen direction={DRAWER_DIRECTION.RIGHT} />);

    expect(screen.getByRole("dialog", { name: "表示条件" })).toHaveAttribute(
      "data-vaul-drawer-direction",
      DRAWER_DIRECTION.RIGHT,
    );
  });

  it("drag を促す掴み手は装飾として支援技術から隠す", () => {
    const { baseElement } = render(<DrawerFixture defaultOpen />);

    const handle = baseElement.querySelector("[data-slot='drawer-handle']");

    expect(handle).toHaveAttribute("aria-hidden", "true");
  });

  it("開いている間は trigger を含む背面を支援技術から隠す", () => {
    const { baseElement } = render(<DrawerFixture defaultOpen />);

    const trigger = baseElement.querySelector("[data-slot='drawer-trigger']");

    expect(screen.queryByRole("button", { name: "補足を開く" })).not.toBeInTheDocument();
    expect(trigger?.closest("[aria-hidden='true']")).not.toBeNull();
  });

  it("trigger の aria-controls は実在する dialog の id を指す", () => {
    const { baseElement } = render(<DrawerFixture defaultOpen />);

    const trigger = baseElement.querySelector("[data-slot='drawer-trigger']");
    const content = screen.getByRole("dialog", { name: "表示条件" });

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls", content.id);
  });

  it("DrawerClose で内容側から閉じられる", async () => {
    render(<DrawerFixture defaultOpen />);

    await userEvent.click(screen.getByRole("button", { name: "戻る" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("戻る操作で閉じる", async () => {
    render(<DrawerFixture defaultOpen />);
    await waitFor(() =>
      expect(window.history.state).toMatchObject({ overlayHistory: { step: 1 } }),
    );

    window.history.back();

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  // ----- dismissible を false にしたとき -----
  /** `dismissible={false}` の drawer を開き、履歴に 1 件を持つまで待つ。 */
  async function openNonDismissible(owner: DrawerOwner) {
    const onOpenChange = vi.fn();
    render(<NonDismissibleFixture onOpenChange={onOpenChange} owner={owner} />);
    await waitFor(() =>
      expect(window.history.state).toMatchObject({ overlayHistory: { step: 1 } }),
    );

    return onOpenChange;
  }

  it.each(["制御しない", "受けて閉じる"] as const)(
    "dismissible が false でも、持ち主が%sなら、戻る操作で閉じる",
    async (owner) => {
      await openNonDismissible(owner);

      window.history.back();

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    },
  );

  it("dismissible が false で持ち主が断ると、戻る操作でも面が残り、画面も移らない", async () => {
    const onOpenChange = await openNonDismissible("断る");
    const { href } = window.location;

    window.history.back();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false, undefined));
    await waitFor(() =>
      expect(window.history.state).toMatchObject({ overlayHistory: { step: 1 } }),
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(window.location.href).toBe(href);
  });

  it.each(["制御しない", "受けて閉じる", "断る"] as const)(
    "dismissible が false で持ち主が%s場合も、画面が変わると閉じる",
    async (owner) => {
      overlayHistoryStore.sync("/before?");
      await openNonDismissible(owner);

      act(() => overlayHistoryStore.sync("/after?"));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );

  it("Escape で閉じる", async () => {
    render(<DrawerFixture defaultOpen />);

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("dismissible を false にすると Escape でも DrawerClose でも閉じない", async () => {
    render(<DrawerFixture defaultOpen dismissible={false} />);

    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "戻る" }));

    expect(screen.getByRole("dialog", { name: "表示条件" })).toBeInTheDocument();
  });

  it("dismissible が false でも open を制御すれば閉じられる", () => {
    const { rerender } = render(<DrawerFixture dismissible={false} open />);

    expect(screen.getByRole("dialog", { name: "表示条件" })).toBeInTheDocument();

    rerender(<DrawerFixture dismissible={false} open={false} />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("開くと、内容の中の操作へ focus を移す", async () => {
    render(<DrawerFixture />);

    await userEvent.click(screen.getByRole("button", { name: "補足を開く" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "戻る" })).toHaveFocus());
  });

  it("内容の先頭が link なら飛ばし、次の操作へ focus を移す", async () => {
    render(
      <Drawer defaultOpen>
        <DrawerContent aria-describedby={undefined}>
          <DrawerTitle>表示条件</DrawerTitle>
          <Link href="/help">説明を読む</Link>
          <DrawerClose>戻る</DrawerClose>
        </DrawerContent>
      </Drawer>,
    );

    await waitFor(() => expect(screen.getByRole("button", { name: "戻る" })).toHaveFocus());
  });

  it("内容に操作が無ければ、輪を描かない面そのものへ focus を移す", async () => {
    render(<TriggerlessDrawerFixture />);

    await userEvent.click(screen.getByRole("button", { name: "一覧から開く" }));

    const content = screen.getByRole("dialog", { name: "表示条件" });

    await waitFor(() => expect(content).toHaveFocus());
    expect(content).toHaveClass("outline-hidden");
  });

  it("trigger の外から開いたときは、閉じると開いたときに focus があった要素へ戻す", async () => {
    render(<TriggerlessDrawerFixture />);

    await userEvent.click(screen.getByRole("button", { name: "一覧から開く" }));
    await userEvent.keyboard("{Escape}");

    await waitFor(() => expect(screen.getByRole("button", { name: "一覧から開く" })).toHaveFocus());
  });

  it("呼び出し側の onCloseAutoFocus が既定を止めたら、閉じても trigger へ focus を戻さない", async () => {
    const onCloseAutoFocus = vi.fn((event: Event) => event.preventDefault());

    render(
      <Drawer>
        <DrawerTrigger>補足を開く</DrawerTrigger>
        <DrawerContent aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}>
          <DrawerTitle>表示条件</DrawerTitle>
        </DrawerContent>
      </Drawer>,
    );

    await userEvent.click(screen.getByRole("button", { name: "補足を開く" }));
    await userEvent.keyboard("{Escape}");

    await waitFor(() => expect(onCloseAutoFocus).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "補足を開く" })).not.toHaveFocus();
  });

  it("DrawerPortal と DrawerOverlay を明示した構成でも dialog を表示する", () => {
    render(
      <Drawer defaultOpen>
        <DrawerTrigger>開く</DrawerTrigger>
        <DrawerPortal>
          <DrawerOverlay data-testid="overlay" />
          <DrawerContent>
            <DrawerTitle>差し替え</DrawerTitle>
            <DrawerDescription>背面と描画先を明示した場合の構成です。</DrawerDescription>
          </DrawerContent>
        </DrawerPortal>
      </Drawer>,
    );

    expect(screen.getByTestId("overlay")).toHaveAttribute("data-slot", "drawer-overlay");
    expect(screen.getByRole("dialog", { name: "差し替え" })).toBeInTheDocument();
  });

  it("開いた状態で a11y 自動検査に違反しない", async () => {
    const { baseElement } = render(<DrawerFixture defaultOpen />);

    const result = await axe(baseElement, { rules: { "color-contrast": { enabled: false } } });

    expect(result.violations).toEqual([]);
  });
});

describe("DrawerTrigger", () => {
  it("開く操作として slot を持つ要素を描画する", () => {
    render(<DrawerFixture />);

    expect(screen.getByRole("button", { name: "補足を開く" })).toHaveAttribute(
      "data-slot",
      "drawer-trigger",
    );
  });

  it("押すと内容を開く", async () => {
    render(<DrawerFixture />);

    await userEvent.click(screen.getByRole("button", { name: "補足を開く" }));

    expect(screen.getByRole("dialog")).toBeVisible();
  });
});

describe("DrawerPortal", () => {
  it("内容を呼び出し位置の外へ描画する", () => {
    const { container } = render(<DrawerFixture defaultOpen />);

    expect(screen.getByRole("dialog")).toBeVisible();
    expect(container.querySelector('[data-slot="drawer-content"]')).toBeNull();
  });
});

describe("DrawerOverlay", () => {
  it("開いている間だけ背面の覆いを描画する", () => {
    render(<DrawerFixture defaultOpen />);

    expect(document.querySelector('[data-slot="drawer-overlay"]')).not.toBeNull();
  });

  it("閉じている間は背面の覆いを描画しない", () => {
    render(<DrawerFixture />);

    expect(document.querySelector('[data-slot="drawer-overlay"]')).toBeNull();
  });
});

describe("DrawerContent", () => {
  it("開いた内容として slot を持つ要素を描画する", () => {
    render(<DrawerFixture defaultOpen />);

    expect(screen.getByRole("dialog")).toHaveAttribute("data-slot", "drawer-content");
  });

  it("閉じている間は内容を描画しない", () => {
    render(<DrawerFixture />);

    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("DrawerHeader", () => {
  it("見出し枠として slot を持つ要素を描画する", () => {
    render(<DrawerFixture defaultOpen />);

    expect(document.querySelector('[data-slot="drawer-header"]')).not.toBeNull();
  });
});

describe("DrawerFooter", () => {
  it("操作枠として slot を持つ要素を描画する", () => {
    render(<DrawerFixture defaultOpen />);

    expect(document.querySelector('[data-slot="drawer-footer"]')).not.toBeNull();
  });
});

describe("DrawerTitle", () => {
  it("題名として slot を持つ要素を描画する", () => {
    render(<DrawerFixture defaultOpen />);

    expect(screen.getByText("表示条件")).toHaveAttribute("data-slot", "drawer-title");
  });
});

describe("DrawerDescription", () => {
  it("補足として slot を持つ要素を描画する", () => {
    render(<DrawerFixture defaultOpen />);

    expect(screen.getByText("条件を満たす項目だけを一覧に表示します。")).toHaveAttribute(
      "data-slot",
      "drawer-description",
    );
  });
});

describe("DrawerClose", () => {
  it("閉じる操作として slot を持つ要素を描画する", () => {
    render(<DrawerFixture defaultOpen />);

    expect(screen.getByRole("button", { name: "戻る" })).toHaveAttribute(
      "data-slot",
      "drawer-close",
    );
  });

  it("押すと内容を閉じる", async () => {
    render(<DrawerFixture defaultOpen />);

    await userEvent.click(screen.getByRole("button", { name: "戻る" }));

    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
