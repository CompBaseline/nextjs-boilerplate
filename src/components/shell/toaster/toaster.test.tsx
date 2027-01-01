// @vitest-environment jsdom

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, useCallback, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, type Mock, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { PersonalContent, PersonalWatch } from "@/components/personal-content";
import type { PersonalView } from "@/model/viewer";

import { Toaster, ToastProvider, useToast } from "./toaster";
import { TOAST_POSITION, TOAST_VARIANT } from "./toaster.definition";

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
}

/** 残りの 1000 ミリ秒を、まとめて引かずに続きから数えて閉じることを確かめる。 */
function expectToResume(onDismiss: Mock, id = "1") {
  act(() => {
    vi.advanceTimersByTime(900);
  });

  expect(onDismiss).not.toHaveBeenCalled();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");

  act(() => {
    vi.advanceTimersByTime(100);
  });

  expect(onDismiss).toHaveBeenCalledExactlyOnceWith(id);
}

/** 通知の領域へ入る前に居られる操作を、隣に置く。 */
function ToasterBesideButton(props: ComponentProps<typeof Toaster>) {
  return (
    <>
      <button type="button">前の操作</button>
      <Toaster {...props} />
    </>
  );
}

/** 題で選んだ通知の「通知を閉じる」へ focus を移してから押す。 */
function closeByFocusedButton(title: string) {
  const item = screen.getByText(title).closest("li");
  if (item === null) throw new Error(`${title} の通知がありません。`);
  const button = within(item).getByRole("button", { name: "通知を閉じる" });

  act(() => button.focus());
  fireEvent.click(button);
}

/** 1 件目の操作を選ぶと、現れた入力欄が focus を受け取る。 */
function ToasterWithFocusingAction({ onDismiss }: { onDismiss: (id: string) => void }) {
  const [isEditing, setIsEditing] = useState(false);

  return (
    <>
      {isEditing ? <input aria-label="名前" ref={focusOnAttach} /> : null}
      <Toaster
        onDismiss={onDismiss}
        toasts={[
          {
            action: { label: "名前を直す", onClick: () => setIsEditing(true) },
            id: "1",
            title: "一件目",
          },
          { duration: 1000, id: "2", title: "二件目" },
        ]}
      />
    </>
  );
}

function focusOnAttach(input: HTMLInputElement | null) {
  input?.focus();
}

describe("Toaster", () => {
  it("通知を表示し、dismiss を呼び出す", async () => {
    const onDismiss = vi.fn();
    render(<Toaster onDismiss={onDismiss} toasts={[{ id: "1", title: "保存しました" }]} />);
    await userEvent.click(screen.getByRole("button", { name: "通知を閉じる" }));
    expect(onDismiss).toHaveBeenCalledWith("1");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("queue から外れた通知は、同じ id で再び出せる", async () => {
    const { rerender } = render(<Toaster toasts={[{ id: "1", title: "保存に失敗しました" }]} />);
    await userEvent.click(screen.getByRole("button", { name: "通知を閉じる" }));

    rerender(<Toaster toasts={[]} />);
    rerender(<Toaster toasts={[{ id: "1", title: "保存に失敗しました" }]} />);

    expect(screen.getByRole("status")).toHaveTextContent("保存に失敗しました");
  });

  it("失敗の通知を alert、既定の通知を status として公開する", () => {
    render(
      <Toaster
        toasts={[
          { id: "1", title: "保存に失敗しました", variant: TOAST_VARIANT.DESTRUCTIVE },
          { id: "2", title: "保存しました" },
        ]}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("保存に失敗しました");
    expect(screen.getByRole("status")).toHaveTextContent("保存しました");
  });

  it("同時に表示する件数を上限で抑える", () => {
    render(
      <Toaster
        toasts={[
          { id: "1", title: "一件目" },
          { id: "2", title: "二件目" },
          { id: "3", title: "三件目" },
        ]}
        visibleToasts={2}
      />,
    );

    expect(screen.getByText("一件目")).toBeInTheDocument();
    expect(screen.getByText("二件目")).toBeInTheDocument();
    expect(screen.queryByText("三件目")).not.toBeInTheDocument();
  });

  it("上限を超えた通知は、表示中の通知が閉じると現れる", async () => {
    render(
      <Toaster
        toasts={[
          { id: "1", title: "一件目" },
          { id: "2", title: "二件目" },
        ]}
        visibleToasts={1}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "通知を閉じる" }));

    expect(screen.getByText("二件目")).toBeInTheDocument();
  });

  it("action を選ぶと処理を実行して通知を閉じる", async () => {
    const onClick = vi.fn();
    const onDismiss = vi.fn();
    render(
      <Toaster
        onDismiss={onDismiss}
        toasts={[{ action: { label: "元に戻す", onClick }, id: "1", title: "削除しました" }]}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "元に戻す" }));

    expect(onClick).toHaveBeenCalledOnce();
    expect(onDismiss).toHaveBeenCalledWith("1");
  });

  it("action を渡さなければ操作を表示しない", () => {
    render(<Toaster toasts={[{ id: "1", title: "保存しました" }]} />);

    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("上限に 0 以下を渡しても、末尾を落とさず何も表示しない", () => {
    render(
      <Toaster
        toasts={[
          { id: "1", title: "一件目" },
          { id: "2", title: "二件目" },
        ]}
        visibleToasts={-1}
      />,
    );

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("色を敷く variant でも、面の下地を不透明にする", () => {
    render(
      <Toaster
        toasts={[
          { id: "1", title: "保存に失敗しました", variant: TOAST_VARIANT.DESTRUCTIVE },
          { id: "2", title: "確認してください", variant: TOAST_VARIANT.WARNING },
        ]}
      />,
    );

    const surfaces = document.querySelectorAll("[data-slot='toast']");

    expect(surfaces).toHaveLength(2);
    for (const surface of surfaces) {
      expect(surface).toHaveClass("bg-background");
    }
  });

  it("通知を名前つきの landmark へ収める", () => {
    render(<Toaster toasts={[{ id: "1", title: "保存しました" }]} />);

    const region = screen.getByRole("region", { name: "通知" });

    expect(region).toContainElement(screen.getByRole("status"));
  });

  it("hotkey を押すと通知の領域へ focus を移す", async () => {
    render(<Toaster toasts={[{ id: "1", title: "保存しました" }]} />);

    const region = screen.getByRole("region", { name: "通知" });

    expect(region).not.toHaveFocus();

    await userEvent.keyboard("{Alt>}t{/Alt}");

    expect(region).toHaveFocus();
  });

  it("修飾キーやキーが合わない打鍵では focus を奪わない", async () => {
    render(<Toaster toasts={[{ id: "1", title: "保存しました" }]} />);

    const region = screen.getByRole("region", { name: "通知" });

    await userEvent.keyboard("t");
    await userEvent.keyboard("{Alt>}s{/Alt}");
    await userEvent.keyboard("{Control>}{Alt>}t{/Alt}{/Control}");
    await userEvent.keyboard("{Meta>}{Alt>}t{/Alt}{/Meta}");
    await userEvent.keyboard("{Shift>}{Alt>}t{/Alt}{/Shift}");

    expect(region).not.toHaveFocus();
  });

  it("既定では畳んで重ね、hover すると展開する", async () => {
    render(
      <Toaster
        toasts={[
          { id: "1", title: "一件目" },
          { id: "2", title: "二件目" },
        ]}
      />,
    );

    const region = screen.getByRole("region", { name: "通知" });
    const items = () => Array.from(region.querySelectorAll("li"));

    expect(items()[1]?.style.transform).not.toBe("");

    await userEvent.hover(region);

    expect(items()[1]?.style.transform).toBe("");

    await userEvent.unhover(region);

    expect(items()[1]?.style.transform).not.toBe("");
  });

  it("領域内へ focus が入ると展開し、外れると畳み直す", () => {
    render(
      <Toaster
        toasts={[
          { id: "1", title: "一件目" },
          { id: "2", title: "二件目" },
        ]}
      />,
    );

    const region = screen.getByRole("region", { name: "通知" });
    const secondItem = () => region.querySelectorAll("li")[1];

    fireEvent.focus(region);

    expect(secondItem()?.style.transform).toBe("");

    fireEvent.blur(region);

    expect(secondItem()?.style.transform).not.toBe("");
  });

  it("左端に積んだ場合は左へ払って閉じる", () => {
    const onDismiss = vi.fn();
    render(
      <Toaster
        onDismiss={onDismiss}
        position={TOAST_POSITION.BOTTOM_LEFT}
        toasts={[{ id: "1", title: "保存しました" }]}
      />,
    );

    const item = screen.getByRole("status");

    fireEvent.pointerDown(item, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(item, { clientX: -120, clientY: 0 });
    fireEvent.pointerUp(item);

    expect(onDismiss).toHaveBeenCalledWith("1");
  });

  it("expand を指定すると畳まずに並べる", () => {
    render(
      <Toaster
        expand
        toasts={[
          { id: "1", title: "一件目" },
          { id: "2", title: "二件目" },
        ]}
      />,
    );

    const region = screen.getByRole("region", { name: "通知" });

    expect(region.querySelectorAll("li")[1]?.style.transform).toBe("");
  });

  it("払いのけると閉じる", () => {
    const onDismiss = vi.fn();
    render(<Toaster onDismiss={onDismiss} toasts={[{ id: "1", title: "保存しました" }]} />);

    const item = screen.getByRole("status");

    fireEvent.pointerDown(item, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(item, { clientX: 120, clientY: 0 });
    fireEvent.pointerUp(item);

    expect(onDismiss).toHaveBeenCalledWith("1");
  });

  it("閾値に届かない移動では閉じない", () => {
    const onDismiss = vi.fn();
    render(<Toaster onDismiss={onDismiss} toasts={[{ id: "1", title: "保存しました" }]} />);

    const item = screen.getByRole("status");

    fireEvent.pointerDown(item, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(item, { clientX: 10, clientY: 0 });
    fireEvent.pointerUp(item);

    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("上端へ積んだ場合は、逆向きに払いのけても閉じない", () => {
    const onDismiss = vi.fn();
    render(
      <Toaster
        onDismiss={onDismiss}
        position={TOAST_POSITION.TOP_CENTER}
        toasts={[{ id: "1", title: "保存しました" }]}
      />,
    );

    const item = screen.getByRole("status");

    fireEvent.pointerDown(item, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(item, { clientX: 0, clientY: 120 });
    fireEvent.pointerUp(item);

    expect(onDismiss).not.toHaveBeenCalled();

    fireEvent.pointerDown(item, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(item, { clientX: 0, clientY: -120 });
    fireEvent.pointerUp(item);

    expect(onDismiss).toHaveBeenCalledWith("1");
  });

  it("中央に積んだ場合は横へ払っても閉じず、縦にだけ払える", () => {
    const onDismiss = vi.fn();
    render(
      <Toaster
        onDismiss={onDismiss}
        position={TOAST_POSITION.BOTTOM_CENTER}
        toasts={[{ id: "1", title: "保存しました" }]}
      />,
    );

    const item = screen.getByRole("status");

    fireEvent.pointerDown(item, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(item, { clientX: 200, clientY: 0 });
    fireEvent.pointerUp(item);

    expect(onDismiss).not.toHaveBeenCalled();

    fireEvent.pointerDown(item, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(item, { clientX: 0, clientY: 120 });
    fireEvent.pointerUp(item);

    expect(onDismiss).toHaveBeenCalledWith("1");
  });

  it("主ボタン以外では払いのけを始めない", () => {
    const onDismiss = vi.fn();
    render(<Toaster onDismiss={onDismiss} toasts={[{ id: "1", title: "保存しました" }]} />);

    const item = screen.getByRole("status");

    fireEvent.pointerDown(item, { button: 2, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(item, { clientX: 200, clientY: 0 });
    fireEvent.pointerUp(item);

    expect(onDismiss).not.toHaveBeenCalled();
  });

  // ----- 掴んだまま通知の外へ出たとき -----
  it("閾値に届かないまま通知の外で離すと、元の位置へ戻り、その後の移動では動かない", () => {
    render(<Toaster toasts={[{ id: "1", title: "保存しました" }]} />);
    const item = screen.getByRole("status");
    const surface = item.closest<HTMLElement>('[data-slot="toast"]');

    fireEvent.pointerDown(item, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(item, { clientX: 30, clientY: 0 });
    expect(surface?.style.transform).toBe("translate(30px, 0px)");

    fireEvent.pointerUp(document.body);
    expect(surface?.style.transform).toBe("");

    fireEvent.pointerMove(item, { clientX: 50, clientY: 40 });
    expect(surface?.style.transform).toBe("");
  });

  it("通知の外まで払ってから離しても閉じる", () => {
    const onDismiss = vi.fn();
    render(<Toaster onDismiss={onDismiss} toasts={[{ id: "1", title: "保存しました" }]} />);

    fireEvent.pointerDown(screen.getByRole("status"), { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(document.body, { clientX: 120, clientY: 0 });
    fireEvent.pointerUp(document.body);

    expect(onDismiss).toHaveBeenCalledExactlyOnceWith("1");
  });

  it("掴んでいないポインターの移動と離しには従わない", () => {
    render(<Toaster toasts={[{ id: "1", title: "保存しました" }]} />);
    const item = screen.getByRole("status");
    const surface = item.closest<HTMLElement>('[data-slot="toast"]');

    fireEvent.pointerDown(item, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(item, { clientX: 30, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(item, { clientX: 60, clientY: 0, pointerId: 2 });
    fireEvent.pointerUp(item, { pointerId: 2 });

    expect(surface?.style.transform).toBe("translate(30px, 0px)");
  });

  it("掴んでいる間に別の指が触れても、先に掴んだ指を離せば元の位置へ戻る", () => {
    render(<Toaster toasts={[{ id: "1", title: "保存しました" }]} />);
    const item = screen.getByRole("status");
    const surface = item.closest<HTMLElement>('[data-slot="toast"]');

    fireEvent.pointerDown(item, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(item, { clientX: 30, clientY: 0, pointerId: 1 });
    fireEvent.pointerDown(item, { button: 0, clientX: 5, clientY: 0, pointerId: 2 });
    expect(surface?.style.transform).toBe("translate(30px, 0px)");

    fireEvent.pointerUp(item, { pointerId: 1 });
    expect(surface?.style.transform).toBe("");
  });

  it("掴んでいる間に取り除かれた通知は、その後に離しても閉じる知らせを出さない", () => {
    const onDismiss = vi.fn();
    const { rerender } = render(
      <Toaster onDismiss={onDismiss} toasts={[{ id: "1", title: "保存しました" }]} />,
    );

    fireEvent.pointerDown(screen.getByRole("status"), { button: 0, clientX: 0, clientY: 0 });
    rerender(<Toaster onDismiss={onDismiss} toasts={[]} />);
    fireEvent.pointerMove(document.body, { clientX: 120, clientY: 0 });
    fireEvent.pointerUp(document.body);

    expect(onDismiss).not.toHaveBeenCalled();
  });

  // ----- focus のある通知が閉じたとき -----
  it("ほかの通知が残っていれば領域へ、最後の 1 件なら入る前に居た所へ focus を移す", () => {
    render(
      <ToasterBesideButton
        toasts={[
          { id: "1", title: "一件目" },
          { id: "2", title: "二件目" },
        ]}
      />,
    );
    const origin = screen.getByRole("button", { name: "前の操作" });

    act(() => origin.focus());
    closeByFocusedButton("一件目");
    expect(screen.getByRole("region", { name: "通知" })).toHaveFocus();

    closeByFocusedButton("二件目");
    expect(origin).toHaveFocus();
  });

  it("領域へ移した focus が外れたら、残りの通知を畳む", () => {
    render(
      <ToasterBesideButton
        toasts={[
          { id: "1", title: "一件目" },
          { id: "2", title: "二件目" },
          { id: "3", title: "三件目" },
        ]}
      />,
    );
    const lastItem = () => screen.getByText("三件目").closest("li");

    closeByFocusedButton("一件目");
    expect(lastItem()?.style.transform).toBe("");

    act(() => screen.getByRole("button", { name: "前の操作" }).focus());
    expect(lastItem()?.style.transform).not.toBe("");
  });

  it("focus の無い通知が閉じても、focus を動かさない", () => {
    render(<ToasterBesideButton toasts={[{ id: "1", title: "一件目" }]} />);
    const origin = screen.getByRole("button", { name: "前の操作" });

    act(() => origin.focus());
    fireEvent.click(screen.getByRole("button", { name: "通知を閉じる" }));

    expect(screen.queryByText("一件目")).not.toBeInTheDocument();
    expect(origin).toHaveFocus();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <Toaster
        toasts={[
          { action: { label: "元に戻す", onClick: vi.fn() }, id: "1", title: "保存しました" },
        ]}
      />,
    );
    expect((await axe(container)).violations).toEqual([]);
  });

  it("auto-close の progress に track と bar の色を適用する", () => {
    render(<Toaster toasts={[{ duration: 5000, id: "1", title: "保存しました" }]} />);
    expect(screen.getByRole("progressbar")).toHaveClass("bg-border");
    expect(screen.getByRole("progressbar").firstElementChild).toHaveClass("bg-foreground");
  });

  describe("duration を指定した場合", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      setDocumentHidden(false);
    });

    afterEach(() => {
      vi.useRealTimers();
      setDocumentHidden(false);
    });

    it("経過に応じて残り時間を減らす", () => {
      render(<Toaster toasts={[{ duration: 5000, id: "1", title: "保存しました" }]} />);

      act(() => {
        vi.advanceTimersByTime(2000);
      });

      const progress = screen.getByRole("progressbar");

      expect(progress).toHaveAttribute("aria-valuenow", "3000");
      expect(progress).toHaveAccessibleName("通知はあと3秒で閉じます");
    });

    it("onDismiss を渡さなくても自動閉じで通知を取り除く", () => {
      render(<Toaster toasts={[{ duration: 1000, id: "1", title: "保存しました" }]} />);

      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("duration が 0 以下なら自動で閉じず progress も表示しない", () => {
      const onDismiss = vi.fn();
      render(
        <Toaster
          onDismiss={onDismiss}
          toasts={[{ duration: 0, id: "1", title: "保存しました" }]}
        />,
      );

      act(() => {
        vi.advanceTimersByTime(5000);
      });

      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
      expect(onDismiss).not.toHaveBeenCalled();
    });

    it("duration を過ぎると自動で閉じる", () => {
      const onDismiss = vi.fn();
      render(
        <Toaster
          onDismiss={onDismiss}
          toasts={[{ duration: 1000, id: "1", title: "保存しました" }]}
        />,
      );

      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(onDismiss).toHaveBeenCalledWith("1");
    });

    it("hover している間は残り時間を減らさず、外れると再開する", async () => {
      const onDismiss = vi.fn();
      render(
        <Toaster
          onDismiss={onDismiss}
          toasts={[{ duration: 1300, id: "1", title: "保存しました" }]}
        />,
      );
      act(() => {
        vi.advanceTimersByTime(300);
      });

      const region = screen.getByRole("region", { name: "通知" });

      // この describe は偽の時計の下にある。`user-event` は入力の再現に自前の待ち合わせを
      // 挟むため、その下では止まったままになる。
      fireEvent.pointerOver(region);
      act(() => {
        vi.advanceTimersByTime(5000);
      });

      expect(onDismiss).not.toHaveBeenCalled();
      expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1000");

      fireEvent.pointerOut(region);
      expectToResume(onDismiss);
    });

    it("領域内へ focus が入っている間は残り時間を減らさず、外れると再開する", () => {
      const onDismiss = vi.fn();
      render(
        <Toaster
          onDismiss={onDismiss}
          toasts={[{ duration: 1300, id: "1", title: "保存しました" }]}
        />,
      );
      act(() => {
        vi.advanceTimersByTime(300);
      });

      const region = screen.getByRole("region", { name: "通知" });

      fireEvent.focus(region);
      act(() => {
        vi.advanceTimersByTime(5000);
      });

      expect(onDismiss).not.toHaveBeenCalled();

      fireEvent.blur(region);
      expectToResume(onDismiss);
    });

    it("掴んでいる間は残り時間を減らさず、離すと再開する", () => {
      const onDismiss = vi.fn();
      render(
        <Toaster
          onDismiss={onDismiss}
          toasts={[{ duration: 1300, id: "1", title: "保存しました" }]}
        />,
      );
      act(() => {
        vi.advanceTimersByTime(300);
      });

      const item = screen.getByRole("status");

      fireEvent.pointerDown(item, { button: 0, clientX: 0, clientY: 0 });
      act(() => {
        vi.advanceTimersByTime(5000);
      });

      expect(onDismiss).not.toHaveBeenCalled();

      fireEvent.pointerUp(item);
      expectToResume(onDismiss);
    });

    it("タブが背面にある間は残り時間を減らさず、戻ると再開する", () => {
      const onDismiss = vi.fn();
      render(
        <Toaster
          onDismiss={onDismiss}
          toasts={[{ duration: 1300, id: "1", title: "保存しました" }]}
        />,
      );
      act(() => {
        vi.advanceTimersByTime(300);
      });

      setDocumentHidden(true);
      act(() => {
        vi.advanceTimersByTime(5000);
      });

      expect(onDismiss).not.toHaveBeenCalled();
      expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1000");

      setDocumentHidden(false);
      expectToResume(onDismiss);
    });

    it("通知の外で離しても、残り時間の続きから数え直す", () => {
      const onDismiss = vi.fn();
      render(
        <Toaster
          onDismiss={onDismiss}
          toasts={[{ duration: 1300, id: "1", title: "保存しました" }]}
        />,
      );
      act(() => {
        vi.advanceTimersByTime(300);
      });

      fireEvent.pointerDown(screen.getByRole("status"), { button: 0, clientX: 0, clientY: 0 });
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      fireEvent.pointerUp(document.body);

      expectToResume(onDismiss);
    });

    it.each([
      { from: "ほかの操作", enter: () => screen.getByRole("button", { name: "前の操作" }).focus() },
      { from: "どこにも focus が無い所", enter: () => {} },
    ])("$fromから入って最後の通知を閉じたら、次の通知は自動で閉じる", ({ enter }) => {
      const onDismiss = vi.fn();
      const { rerender } = render(
        <ToasterBesideButton toasts={[{ duration: 1000, id: "1", title: "一件目" }]} />,
      );

      enter();
      closeByFocusedButton("一件目");
      rerender(
        <ToasterBesideButton
          onDismiss={onDismiss}
          toasts={[{ duration: 1000, id: "2", title: "二件目" }]}
        />,
      );

      expectToResume(onDismiss, "2");
    });

    it("閉じた通知の操作が focus を別の所へ移したら、その focus を奪わず、残りの通知を自動で閉じる", () => {
      const onDismiss = vi.fn();
      render(<ToasterWithFocusingAction onDismiss={onDismiss} />);
      const action = screen.getByRole("button", { name: "名前を直す" });

      act(() => action.focus());
      fireEvent.click(action);

      expect(screen.getByRole("textbox", { name: "名前" })).toHaveFocus();
      expect(onDismiss).toHaveBeenCalledExactlyOnceWith("1");
      onDismiss.mockClear();
      expectToResume(onDismiss, "2");
    });
  });
});

function ToastTrigger() {
  const { toast } = useToast();
  const notify = useCallback(() => {
    toast({ title: "保存しました" });
  }, [toast]);

  return (
    <button onClick={notify} type="button">
      保存
    </button>
  );
}

function MultiToastTrigger() {
  const { toast } = useToast();
  const notify = useCallback(() => {
    toast({ title: "一件目" });
    toast({ title: "二件目" });
  }, [toast]);

  return (
    <button onClick={notify} type="button">
      まとめて通知
    </button>
  );
}

function VisibleToastsControl() {
  const { visibleToasts, setVisibleToasts } = useToast();
  const widen = useCallback(() => {
    setVisibleToasts(5);
  }, [setVisibleToasts]);

  return (
    <>
      <span data-testid="visible-toasts">{visibleToasts}</span>
      <button onClick={widen} type="button">
        上限を広げる
      </button>
    </>
  );
}

/** 描画のたびに受け取った `toast` と `update` を記録する。参照が変わったかを後から比べる。 */
function ControlsProbe({ seen }: { seen: { toast: unknown[]; update: unknown[] } }) {
  const { toast, update } = useToast();

  seen.toast.push(toast);
  seen.update.push(update);

  return <VisibleToastsControl />;
}

function UpdateTrigger() {
  const { toast, update } = useToast();
  const idRef = useRef("");
  const start = useCallback(() => {
    idRef.current = toast({ title: "処理中です" });
  }, [toast]);
  const finish = useCallback(() => {
    update(idRef.current, { title: "完了しました" });
  }, [update]);

  return (
    <>
      <button onClick={start} type="button">
        処理を始める
      </button>
      <button onClick={finish} type="button">
        完了へ差し替える
      </button>
    </>
  );
}

function TimedToastTrigger() {
  const { toast } = useToast();
  const save = useCallback(() => {
    toast({ duration: 1000, title: "保存しました" });
  }, [toast]);

  return (
    <button onClick={save} type="button">
      保存
    </button>
  );
}

/** 区画の中から、時間で閉じる通知を 1 件出す。見え方は、区画も通知も一緒に、後から替えられる。 */
function toastFromRegion() {
  let view: PersonalView = { kind: "shown" };
  const arrive = vi.fn<(id: string) => void>();
  const watcher = {
    arrive,
    leave: vi.fn(),
    isShown: () => view.kind === "shown",
    reveal: () => view.kind === "shown",
    isConfirmed: () => view.kind === "shown",
    hear: vi.fn(),
  };
  const draw = () => (
    <PersonalWatch
      views={{ views: new Map(arrive.mock.calls.map(([id]) => [id, view])), reasons: new Set() }}
      watcher={watcher}
    >
      <ToastProvider>
        <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
          <TimedToastTrigger />
        </PersonalContent>
      </ToastProvider>
    </PersonalWatch>
  );
  const { rerender } = render(draw());
  fireEvent.click(screen.getByRole("button", { name: "保存" }));

  return (next: PersonalView) => {
    view = next;
    rerender(draw());
  };
}

/** 通知を出し、囲い方を外す差分で差し替える。 */
function UnenclosingTrigger() {
  const { toast, update } = useToast();
  const save = useCallback(() => {
    const patch = { enclose: undefined, title: "保存しました" };
    update(toast({ title: "保存しています" }), patch);
  }, [toast, update]);

  return (
    <button onClick={save} type="button">
      保存
    </button>
  );
}

describe("ToastProvider", () => {
  // ----- 人ごとの区画の中から出したとき -----
  it("区画が隠れている間は、通知も隠して時間を止め、戻したら残りの時間から続ける", () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const turn = toastFromRegion();
    act(() => void vi.advanceTimersByTime(600));

    turn({ kind: "hidden" });
    act(() => void vi.advanceTimersByTime(5000));
    expect(screen.getByText("保存しました").closest('[data-personal="hidden"]')).not.toBeNull();

    turn({ kind: "shown" });
    act(() => void vi.advanceTimersByTime(300));
    expect(screen.getByText("保存しました").closest("[data-personal]")).toBeNull();

    act(() => void vi.advanceTimersByTime(100));

    expect(screen.queryByText("保存しました")).not.toBeInTheDocument();
  });

  it("区画が捨てられたら、通知も取り除く", () => {
    const turn = toastFromRegion();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);

    turn({ kind: "discarded", reason: "changed" });

    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("掴んでいる間に隠れたら、元の位置へ戻し、戻した後の移動では動かさない", () => {
    const turn = toastFromRegion();
    const item = screen.getByText("保存しました").closest<HTMLElement>('[data-slot="toast"]');
    if (item === null) throw new Error("通知がありません。");
    fireEvent.pointerDown(item, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(item, { clientX: 20, clientY: 0 });
    expect(item.style.transform).toBe("translate(20px, 0px)");

    turn({ kind: "hidden" });
    turn({ kind: "shown" });
    fireEvent.pointerMove(item, { clientX: 40, clientY: 0 });

    expect(item.style.transform).toBe("");
  });

  // ----- 通知を出し、差し替えるとき -----
  it("配下から呼ぶだけで通知を表示する", async () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>,
    );

    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(screen.getByRole("status")).toHaveTextContent("保存しました");
  });

  it("閉じた通知を queue から取り除く", async () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await userEvent.click(screen.getByRole("button", { name: "通知を閉じる" }));

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("新しい通知を先頭へ積み、上限を超えた分は表示しない", async () => {
    render(
      <ToastProvider defaultVisibleToasts={1}>
        <MultiToastTrigger />
      </ToastProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "まとめて通知" }));

    expect(screen.getByText("二件目")).toBeInTheDocument();
    expect(screen.queryByText("一件目")).not.toBeInTheDocument();
  });

  it("上限を実行時に広げると、控えていた通知が現れる", async () => {
    render(
      <ToastProvider defaultVisibleToasts={1}>
        <MultiToastTrigger />
        <VisibleToastsControl />
      </ToastProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "まとめて通知" }));

    expect(screen.queryByText("一件目")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "上限を広げる" }));

    expect(screen.getByText("一件目")).toBeInTheDocument();
    expect(screen.getByText("二件目")).toBeInTheDocument();
  });

  it("現在の上限を読み出せる", async () => {
    render(
      <ToastProvider defaultVisibleToasts={2}>
        <VisibleToastsControl />
      </ToastProvider>,
    );

    expect(screen.getByTestId("visible-toasts")).toHaveTextContent("2");

    await userEvent.click(screen.getByRole("button", { name: "上限を広げる" }));

    expect(screen.getByTestId("visible-toasts")).toHaveTextContent("5");
  });

  it("上限を変えても、通知を出す関数と差し替える関数は同じ参照のまま", async () => {
    const seen: { toast: unknown[]; update: unknown[] } = { toast: [], update: [] };

    render(
      <ToastProvider defaultVisibleToasts={2}>
        <ControlsProbe seen={seen} />
      </ToastProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "上限を広げる" }));

    expect(screen.getByTestId("visible-toasts")).toHaveTextContent("5");
    expect(seen.toast.length).toBeGreaterThan(1);
    expect(new Set(seen.toast).size).toBe(1);
    expect(new Set(seen.update).size).toBe(1);
  });

  it("表示中の通知を差し替える", async () => {
    render(
      <ToastProvider>
        <UpdateTrigger />
      </ToastProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "処理を始める" }));

    expect(screen.getByRole("status")).toHaveTextContent("処理中です");

    await userEvent.click(screen.getByRole("button", { name: "完了へ差し替える" }));

    expect(screen.queryByText("処理中です")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("完了しました");
  });

  it("囲い方を外す差分が来ても、通知は出した区画に囲まれたままにする", () => {
    render(
      <ToastProvider>
        <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
          <UnenclosingTrigger />
        </PersonalContent>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(
      screen.getByText("保存しました").closest('[data-slot="personal-content"]'),
    ).not.toBeNull();
  });

  it("差し替えは対象の通知だけに当たる", async () => {
    render(
      <ToastProvider>
        <ToastTrigger />
        <UpdateTrigger />
      </ToastProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await userEvent.click(screen.getByRole("button", { name: "処理を始める" }));
    await userEvent.click(screen.getByRole("button", { name: "完了へ差し替える" }));

    expect(screen.getByText("完了しました")).toBeInTheDocument();
    expect(screen.getByText("保存しました")).toBeInTheDocument();
  });

  it("すでに閉じた通知を差し替えても何も起きない", async () => {
    render(
      <ToastProvider>
        <UpdateTrigger />
      </ToastProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "処理を始める" }));
    await userEvent.click(screen.getByRole("button", { name: "通知を閉じる" }));
    await userEvent.click(screen.getByRole("button", { name: "完了へ差し替える" }));

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("Provider の外で useToast を呼ぶと例外を投げる", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<ToastTrigger />)).toThrow(
      "useToast は ToastProvider の内側で呼ぶ必要があります。",
    );

    consoleError.mockRestore();
  });
});

function ToastConsumer() {
  useToast();

  return null;
}

describe("useToast", () => {
  // ----- 異常系 -----
  it("Provider の外では利用を断る", () => {
    expect(() => render(<ToastConsumer />)).toThrow();
  });
});
