// @vitest-environment jsdom

import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import {
  Activity,
  type ReactNode,
  StrictMode,
  use,
  useCallback,
  useLayoutEffect,
  useState,
} from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AlertDialog, AlertDialogContent, AlertDialogTitle } from "./alert-dialog/alert-dialog";
import { Dialog, DialogContent, DialogTitle } from "./dialog/dialog";
import { Drawer, DrawerContent, DrawerTitle } from "./drawer/drawer";
import { overlayHistoryStore } from "./overlay-history-store";
import { Sheet, SheetContent, SheetTitle } from "./sheet/sheet";
import { OverlayDepth, type OverlayHistoryOptions, useOverlayHistory } from "./use-overlay-history";

const ON_TOP = { overlayHistory: { pair: expect.any(String), step: 1 } };

beforeEach(() => {
  window.history.pushState(null, "", "/base");
  // 前の試験が頼んだままの移動を、画面が変わったものとして捨てさせる。
  overlayHistoryStore.sync("/reset?");
  overlayHistoryStore.sync("/base?");
  // 前の試験が積んだ 1 件を使い回さないよう、いま居る 1 件を読み直させる。
  window.dispatchEvent(new Event("pageshow"));
});

function opened(): Promise<void> {
  return waitFor(() => expect(window.history.state).toMatchObject(ON_TOP));
}

/** 画面を移す。ルーターの代わりに、履歴と store の両方を進める。 */
function navigate() {
  act(() => {
    window.history.pushState(null, "", "/moved");
    overlayHistoryStore.sync("/moved?");
  });
}

function Nested({
  children,
  name,
  ...options
}: OverlayHistoryOptions & { children?: ReactNode; name: string }) {
  const history = useOverlayHistory(options);

  return (
    <OverlayDepth value={history.innerDepth}>
      {history.open ? <p>{name}</p> : null}
      {children}
    </OverlayDepth>
  );
}

function Depth() {
  return <p>深さ {use(OverlayDepth)}</p>;
}

function Owner({ failures }: { failures: number }) {
  const [open, setOpen] = useState(true);
  const [seen, setSeen] = useState(failures);
  const history = useOverlayHistory({ onOpenChange: setOpen, open });

  if (seen !== failures) {
    setSeen(failures);
    setOpen(true);
  }

  const show = useCallback(() => setOpen(true), []);

  return (
    <>
      <button onClick={show} type="button">
        開く
      </button>
      {history.open ? <p>面</p> : null}
    </>
  );
}

function goBelow() {
  const { overlayHistory } = window.history.state;
  window.history.replaceState({ overlayHistory: { ...overlayHistory, step: 0 } }, "");
  window.dispatchEvent(new PopStateEvent("popstate"));
}

function Notice({ notify }: { notify?: () => void }) {
  useLayoutEffect(() => notify?.(), [notify]);

  return null;
}

function Screens({ children, path }: { children: ReactNode; path: string }) {
  useLayoutEffect(() => overlayHistoryStore.sync(`${path}?`), [path]);

  return <Activity mode={path === "/base" ? "visible" : "hidden"}>{children}</Activity>;
}

function at(path: string, failures: number) {
  return (
    <Screens path={path}>
      <Owner failures={failures} />
    </Screens>
  );
}

describe("OverlayDepth", () => {
  it.each([
    { name: "Dialog", Root: Dialog, Content: DialogContent, Title: DialogTitle },
    { name: "Sheet", Root: Sheet, Content: SheetContent, Title: SheetTitle },
    { name: "Drawer", Root: Drawer, Content: DrawerContent, Title: DrawerTitle },
    {
      name: "AlertDialog",
      Root: AlertDialog,
      Content: AlertDialogContent,
      Title: AlertDialogTitle,
    },
  ])("$name は、中に置く面へ 1 つ深い深さを渡す", ({ Root, Content, Title }) => {
    render(
      <Root defaultOpen>
        <Content aria-describedby={undefined}>
          <Title>外側</Title>
          <Depth />
        </Content>
      </Root>,
    );

    expect(screen.getByText("深さ 1")).toBeInTheDocument();
  });
});

describe("useOverlayHistory", () => {
  // ----- 開閉の指定 -----
  it("開いている間だけ、履歴に 1 件を持つ", async () => {
    const { rerender } = renderHook((props: { open: boolean }) => useOverlayHistory(props), {
      initialProps: { open: false },
    });
    await act(async () => {});
    expect(window.history.state).toBeNull();

    rerender({ open: true });
    await opened();
  });

  it("初めから開いている場合も、履歴に 1 件を持つ", async () => {
    renderHook(() => useOverlayHistory({ defaultOpen: true }));

    await opened();
  });

  it("open が false なら、defaultOpen が true でも閉じている", () => {
    const { result } = renderHook(() => useOverlayHistory({ defaultOpen: true, open: false }));

    expect(result.current.open).toBe(false);
  });

  it("制御しない場合は、自分で開閉を持つ", () => {
    const { result } = renderHook(() => useOverlayHistory({}));

    act(() => result.current.setOpen(true));

    expect(result.current.open).toBe(true);
  });

  it("制御される場合、切り替えの求めは持ち主へ渡すだけにする", () => {
    const onOpenChange = vi.fn();
    const { result } = renderHook(() => useOverlayHistory({ onOpenChange, open: false }));

    act(() => result.current.setOpen(true));

    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(result.current.open).toBe(false);
  });

  // ----- 戻る操作 -----
  it("戻る操作で、最新の持ち主に閉じるよう求める", async () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { rerender } = renderHook(
      (props: { onOpenChange: (open: boolean) => void }) =>
        useOverlayHistory({ ...props, open: true }),
      { initialProps: { onOpenChange: first } },
    );
    await opened();
    rerender({ onOpenChange: latest });

    window.history.back();

    await waitFor(() => expect(latest).toHaveBeenCalledExactlyOnceWith(false));
    expect(first).not.toHaveBeenCalled();
  });

  it.each([
    { args: [false], name: "戻る操作", notify: goBelow },
    { args: [false, true], name: "画面の移動", notify: () => overlayHistoryStore.sync("/moved?") },
  ])("$name では、いつも最新の持ち主に閉じるよう求める", async ({ args, notify }) => {
    const first = vi.fn();
    const latest = vi.fn();
    const tree = (onOpenChange: typeof first, arrived?: () => void) => (
      <>
        <Notice notify={arrived} />
        <Nested name="面" onOpenChange={onOpenChange} open />
      </>
    );
    const { rerender } = render(tree(first));
    await opened();

    rerender(tree(latest, notify));

    expect(latest).toHaveBeenCalledExactlyOnceWith(...args);
    expect(first).not.toHaveBeenCalled();
  });

  it("持ち主が断ると、開いたまま履歴の 1 件を持ち直す", async () => {
    const onOpenChange = vi.fn();
    const { result } = renderHook(() => useOverlayHistory({ onOpenChange, open: true }));
    await opened();

    window.history.back();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    await opened();

    expect(result.current.open).toBe(true);
    window.history.back();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledTimes(2));
  });

  it("同じ描画で開いた親子では、戻る操作は子だけを閉じる", async () => {
    render(
      <Nested defaultOpen name="外側">
        <Nested defaultOpen name="内側" />
      </Nested>,
    );
    await opened();

    window.history.back();

    await waitFor(() => expect(screen.queryByText("内側")).not.toBeInTheDocument());
    expect(screen.getByText("外側")).toBeInTheDocument();
  });

  it("effect が 2 度走っても、積むのは 1 件で、戻る操作で閉じる", async () => {
    const pushState = vi.spyOn(window.history, "pushState");
    render(<Nested defaultOpen name="面" />, { wrapper: StrictMode });
    await opened();
    expect(pushState).toHaveBeenCalledOnce();
    pushState.mockRestore();

    window.history.back();

    await waitFor(() => expect(screen.queryByText("面")).not.toBeInTheDocument());
  });

  // ----- 画面を離れたとき -----
  it("制御しない場合、画面を移すと閉じる", async () => {
    const { result } = renderHook(() => useOverlayHistory({ defaultOpen: true }));
    await opened();

    navigate();

    expect(result.current.open).toBe(false);
  });

  it("持ち主が値を下ろさなくても、画面を移すと閉じ、離れて閉じたことを伝える", async () => {
    const onOpenChange = vi.fn();
    const { result } = renderHook(() => useOverlayHistory({ onOpenChange, open: true }));
    await opened();

    navigate();

    expect(result.current.open).toBe(false);
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false, true);
  });

  it("画面を離れて閉じた面も、持ち主が閉じてから開き直せば、また開く", async () => {
    const { rerender, result } = renderHook(
      (props: { open: boolean }) => useOverlayHistory(props),
      { initialProps: { open: true } },
    );
    await opened();
    navigate();

    rerender({ open: false });
    rerender({ open: true });

    expect(result.current.open).toBe(true);
  });

  it("画面が見えたままなら、持ち主が値を下ろさなくても、描き直しでは開き直さない", async () => {
    const { rerender, result } = renderHook(
      (props: { open: boolean }) => useOverlayHistory(props),
      { initialProps: { open: true } },
    );
    await opened();
    navigate();

    rerender({ open: true });
    await act(async () => {});

    expect(result.current.open).toBe(false);
  });

  it.each([
    { timing: "画面の移動と同じ描画で", steps: [at("/moved", 1)] },
    { timing: "画面の移動より後の描画で", steps: [at("/moved", 0), at("/moved", 1)] },
  ])(
    "$timing 持ち主が開き直した面は、戻ると開いていて、閉じた後にもまた開ける",
    async ({ steps }) => {
      const { rerender } = render(at("/base", 0));
      await opened();
      await steps.reduce(async (previous, step) => {
        await previous;
        rerender(step);
        await act(async () => {});
      }, Promise.resolve());
      expect(screen.getByText("面")).not.toBeVisible();

      rerender(at("/base", 1));
      await opened();
      expect(screen.getByText("面")).toBeVisible();

      window.history.back();
      await waitFor(() => expect(screen.queryByText("面")).not.toBeInTheDocument());
      act(() => screen.getByRole("button", { name: "開く" }).click());
      expect(screen.getByText("面")).toBeVisible();
    },
  );

  it("離れて閉じても持ち主が値を下ろさなければ、画面へ戻ると開いていて、戻る操作も届く", async () => {
    const onOpenChange = vi.fn();
    const tree = (path: string) => (
      <Screens path={path}>
        <Nested name="面" onOpenChange={onOpenChange} open />
      </Screens>
    );
    const { rerender } = render(tree("/base"));
    await opened();
    rerender(tree("/moved"));
    await act(async () => {});
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false, true);

    rerender(tree("/base"));
    await act(async () => {});
    expect(screen.getByText("面")).toBeVisible();

    window.history.back();
    await waitFor(() => expect(onOpenChange).toHaveBeenLastCalledWith(false));
  });

  it("持ち主が開き直さなければ、戻っても閉じている", async () => {
    const { rerender } = render(at("/base", 0));
    await opened();

    rerender(at("/moved", 0));
    await act(async () => {});
    rerender(at("/base", 0));
    await act(async () => {});

    expect(screen.queryByText("面")).not.toBeInTheDocument();
  });
});
