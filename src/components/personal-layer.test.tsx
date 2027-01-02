// @vitest-environment jsdom

import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  SelectClient,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "./design-system/form/select-client/select-client";
import {
  Menubar,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarTrigger,
} from "./design-system/navigation/menubar/menubar";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "./design-system/overlay/alert-dialog/alert-dialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuPortal,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "./design-system/overlay/context-menu/context-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./design-system/overlay/dialog/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "./design-system/overlay/drawer/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./design-system/overlay/dropdown-menu/dropdown-menu";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "./design-system/overlay/hover-card/hover-card";
import { Popover, PopoverContent, PopoverTrigger } from "./design-system/overlay/popover/popover";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "./design-system/overlay/sheet/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./design-system/overlay/tooltip/tooltip";
import { PersonalContent } from "./personal-content";
import {
  isUnfocused,
  keepOpenedReadable,
  type PersonalFocus,
  PersonalFocusContext,
  PersonalLayer,
  registerPersonalFocus,
  runWhenElementShown,
  usePersonalFocus,
  usePersonalLayer,
} from "./personal-layer";

beforeAll(() => {
  // Radix と vaul が開くときに使う API を、jsdom は持たない。
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia ??= vi.fn().mockReturnValue({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
});

const OPENED: readonly { readonly part: string; readonly content: ReactNode }[] = [
  {
    part: "Dialog",
    content: (
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>題</DialogTitle>
          <DialogDescription>面の中身</DialogDescription>
        </DialogContent>
      </Dialog>
    ),
  },
  {
    part: "AlertDialog",
    content: (
      <AlertDialog defaultOpen>
        <AlertDialogContent>
          <AlertDialogTitle>題</AlertDialogTitle>
          <AlertDialogDescription>面の中身</AlertDialogDescription>
        </AlertDialogContent>
      </AlertDialog>
    ),
  },
  {
    part: "Sheet",
    content: (
      <Sheet defaultOpen>
        <SheetContent>
          <SheetTitle>題</SheetTitle>
          <SheetDescription>面の中身</SheetDescription>
        </SheetContent>
      </Sheet>
    ),
  },
  {
    part: "Drawer",
    content: (
      <Drawer defaultOpen>
        <DrawerContent>
          <DrawerTitle>題</DrawerTitle>
          <DrawerDescription>面の中身</DrawerDescription>
        </DrawerContent>
      </Drawer>
    ),
  },
  {
    part: "Popover",
    content: (
      <Popover defaultOpen>
        <PopoverTrigger>開く</PopoverTrigger>
        <PopoverContent>面の中身</PopoverContent>
      </Popover>
    ),
  },
  {
    part: "HoverCard",
    content: (
      <HoverCard defaultOpen>
        <HoverCardTrigger>開く</HoverCardTrigger>
        <HoverCardContent>面の中身</HoverCardContent>
      </HoverCard>
    ),
  },
  {
    part: "Tooltip",
    content: (
      <TooltipProvider>
        <Tooltip defaultOpen>
          <TooltipTrigger>開く</TooltipTrigger>
          <TooltipContent>面の中身</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    ),
  },
  {
    part: "DropdownMenu",
    content: (
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>開く</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>面の中身</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  },
  {
    part: "Menubar",
    content: (
      <Menubar defaultValue="file">
        <MenubarMenu value="file">
          <MenubarTrigger>開く</MenubarTrigger>
          <MenubarContent>
            <MenubarItem>面の中身</MenubarItem>
          </MenubarContent>
        </MenubarMenu>
      </Menubar>
    ),
  },
  {
    part: "SelectClient",
    content: (
      <SelectClient defaultOpen>
        <SelectTrigger aria-label="選択" />
        <SelectContent>
          <SelectItem value="one">面の中身</SelectItem>
        </SelectContent>
      </SelectClient>
    ),
  },
];

/** 描き先の要素を文書に置き、試験の終わりに外す。 */
function placeLayer(): HTMLElement {
  const layer = document.body.appendChild(document.createElement("div"));
  onTestFinished(() => layer.remove());

  return layer;
}

/** 配られた要素の中へ描く。 */
function renderInLayer(content: ReactNode): HTMLElement {
  const layer = placeLayer();
  render(<PersonalLayer value={layer}>{content}</PersonalLayer>);

  return layer;
}

/** 配られた描き先へ、中身を描く。 */
function Drawn({ children }: { readonly children: ReactNode }) {
  const layer = usePersonalLayer();

  return layer === undefined ? null : createPortal(children, layer);
}

describe("PersonalLayer", () => {
  it("内側で配り直したら、その中の物だけを、内側の要素に描く", () => {
    const outer = placeLayer();
    const inner = placeLayer();
    render(
      <PersonalLayer value={outer}>
        <Drawn>外の中身</Drawn>
        <PersonalLayer value={inner}>
          <Drawn>内の中身</Drawn>
        </PersonalLayer>
      </PersonalLayer>,
    );

    expect(outer).toHaveTextContent(/^外の中身$/);
    expect(inner).toHaveTextContent(/^内の中身$/);
  });
});

describe("isUnfocused", () => {
  it.each([
    { name: "要素が無い", read: () => null, expected: true },
    { name: "body", read: () => document.body, expected: true },
    { name: "欄", read: () => document.createElement("input"), expected: false },
  ])("$name なら $expected", ({ read, expected }) => {
    expect(isUnfocused(read())).toBe(expected);
  });
});

describe("PersonalFocusContext", () => {
  it("内側で配り直したら、その中では内側の口を使う", () => {
    const outer: PersonalFocus = { runWhenShown: vi.fn(), readFocused: () => null };
    const inner: PersonalFocus = { runWhenShown: vi.fn(), readFocused: () => null };
    const { result } = renderHook(usePersonalFocus, {
      wrapper: ({ children }) => (
        <PersonalFocusContext value={outer}>
          <PersonalFocusContext value={inner}>{children}</PersonalFocusContext>
        </PersonalFocusContext>
      ),
    });

    expect(result.current).toBe(inner);
  });
});

describe("usePersonalFocus", () => {
  it("囲まれていなければ、渡された処理をその場で行い、フォーカスのある要素をそのまま答える", () => {
    render(<input aria-label="検索" />);
    const { runWhenShown, readFocused } = renderHook(usePersonalFocus).result.current;
    const field = screen.getByLabelText("検索");
    const move = vi.fn((_isDelayed: boolean) => field.focus());
    runWhenShown(move);

    expect(move.mock.calls).toEqual([[false]]);
    expect(field).toHaveFocus();
    expect(readFocused()).toBe(field);
  });
});

describe("usePersonalLayer", () => {
  it("囲まれていれば、配られた要素を返す", () => {
    const layer = document.createElement("div");
    const wrapper = ({ children }: { children: ReactNode }) => (
      <PersonalLayer value={layer}>{children}</PersonalLayer>
    );

    expect(renderHook(usePersonalLayer, { wrapper }).result.current).toBe(layer);
  });

  it("囲まれていなければ、描き先を決めない", () => {
    expect(renderHook(usePersonalLayer).result.current).toBeUndefined();
  });

  it.each(OPENED)("$part の面を、配られた要素の中に描く", ({ content }) => {
    const layer = renderInLayer(content);

    for (const drawn of screen.getAllByText("面の中身")) expect(layer).toContainElement(drawn);
  });

  it("ContextMenu の面と、その中のサブメニューを、配られた要素の中に描く", () => {
    const layer = renderInLayer(
      <ContextMenu>
        <ContextMenuTrigger>対象</ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem>面の中身</ContextMenuItem>
          <ContextMenuSub defaultOpen>
            <ContextMenuSubTrigger>ほか</ContextMenuSubTrigger>
            <ContextMenuPortal>
              <ContextMenuSubContent>
                <ContextMenuItem>奥の中身</ContextMenuItem>
              </ContextMenuSubContent>
            </ContextMenuPortal>
          </ContextMenuSub>
        </ContextMenuContent>
      </ContextMenu>,
    );
    fireEvent.contextMenu(screen.getByText("対象"));

    expect(layer).toContainElement(screen.getByText("面の中身"));
    expect(layer).toContainElement(screen.getByText("奥の中身"));
  });
});

type StackProps = {
  /** 確認の描き先。 */
  readonly layer: HTMLElement;
  readonly isDrawerOpen: boolean;
  readonly isConfirming: boolean;
};

/** 引き出しと、描き先の中に開く確認。 */
function Stack({ layer, isDrawerOpen, isConfirming }: StackProps) {
  return (
    <>
      <button type="button">画面の操作</button>
      <Drawer open={isDrawerOpen}>
        <DrawerContent>
          <DrawerTitle>引き出し</DrawerTitle>
          <DrawerDescription>引き出しの中身</DrawerDescription>
        </DrawerContent>
      </Drawer>
      <PersonalLayer value={layer}>
        <AlertDialog open={isConfirming}>
          <AlertDialogContent>
            <AlertDialogTitle>確認</AlertDialogTitle>
            <AlertDialogDescription>確認の中身</AlertDialogDescription>
          </AlertDialogContent>
        </AlertDialog>
      </PersonalLayer>
    </>
  );
}

/** 描き先を見張り、試験の終わりにやめる。 */
function watchLayer(layer: HTMLElement): () => void {
  const stop = keepOpenedReadable(layer);
  onTestFinished(stop);

  return stop;
}

/** ほかの面が開いて、背後に回った要素にする。 */
function putBehind(element: HTMLElement): void {
  element.setAttribute("aria-hidden", "true");
  element.setAttribute("data-aria-hidden", "true");
}

/** 描き先に、中身のある物を開く。 */
function openIn(layer: HTMLElement): HTMLElement {
  const opened = document.createElement("div");
  opened.append("開いた物");
  layer.append(opened);

  return opened;
}

/** body に加わった要素を、加わった順に覚える。 */
function recordAdded(): readonly Node[] {
  const added: Node[] = [];
  const observer = new MutationObserver((records) => {
    for (const { addedNodes } of records) added.push(...addedNodes);
  });
  observer.observe(document.body, { childList: true });
  onTestFinished(() => observer.disconnect());

  return added;
}

/** 見張りに、要素の増減が届くまで待つ。 */
const mutationsDelivered = () => new Promise((resolve) => setTimeout(resolve));

/** 渡した順に文書に並んでいるかを調べる。同じ重なりの帯では、後ろの物ほど上に描かれる。 */
function isInPaintOrder(...nodes: readonly Element[]): boolean {
  const placed = [...document.querySelectorAll("body *")].filter((node) => nodes.includes(node));

  return placed.length === nodes.length && placed.every((node, index) => node === nodes[index]);
}

type RegionsProps = {
  readonly isDrawerOpen: boolean;
  readonly isConfirming: boolean;
};

/** 確認の区画を先に、引き出しの区画を後に置いた画面。 */
function Regions({ isDrawerOpen, isConfirming }: RegionsProps) {
  return (
    <>
      <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
        <AlertDialog open={isConfirming}>
          <AlertDialogContent>
            <AlertDialogTitle>確認</AlertDialogTitle>
            <AlertDialogDescription>確認の中身</AlertDialogDescription>
          </AlertDialogContent>
        </AlertDialog>
      </PersonalContent>
      <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
        <Drawer open={isDrawerOpen}>
          <DrawerContent>
            <DrawerTitle>引き出し</DrawerTitle>
            <DrawerDescription>引き出しの中身</DrawerDescription>
          </DrawerContent>
        </Drawer>
      </PersonalContent>
    </>
  );
}

describe("keepOpenedReadable", () => {
  it("引き出しの上に開いた確認を読めるようにし、閉じれば引き出しの中だけを、引き出しも閉じれば画面を読めるように戻す", async () => {
    const layer = placeLayer();
    watchLayer(layer);
    const { rerender } = render(<Stack isConfirming={false} isDrawerOpen layer={layer} />);
    await waitFor(() => expect(layer).toHaveAttribute("aria-hidden", "true"));

    rerender(<Stack isConfirming isDrawerOpen layer={layer} />);
    expect(await screen.findByRole("alertdialog", { name: "確認" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "引き出し" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "画面の操作" })).not.toBeInTheDocument();

    rerender(<Stack isConfirming={false} isDrawerOpen layer={layer} />);
    await waitFor(() => expect(layer).toHaveAttribute("aria-hidden", "true"));
    expect(screen.getByRole("dialog", { name: "引き出し" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "画面の操作" })).not.toBeInTheDocument();

    rerender(<Stack isConfirming={false} isDrawerOpen={false} layer={layer} />);
    expect(await screen.findByRole("button", { name: "画面の操作" })).toBeInTheDocument();
    expect(document.querySelector("[aria-hidden], [data-aria-hidden]")).toBeNull();
  });

  it.each([
    { order: "引き出しが先に閉じ、後から確認が閉じて", confirmsAlone: true },
    { order: "引き出しと確認が同時に閉じて", confirmsAlone: false },
  ])("$order、どこにも隠した印を残さず、次に開いた確認も読める", async ({ confirmsAlone }) => {
    const layer = placeLayer();
    watchLayer(layer);
    const { rerender } = render(<Stack isConfirming={false} isDrawerOpen layer={layer} />);
    await waitFor(() => expect(layer).toHaveAttribute("aria-hidden", "true"));
    rerender(<Stack isConfirming isDrawerOpen layer={layer} />);
    await screen.findByRole("alertdialog", { name: "確認" });

    if (confirmsAlone) {
      rerender(<Stack isConfirming isDrawerOpen={false} layer={layer} />);
      await waitFor(() => expect(screen.queryByText("引き出し")).not.toBeInTheDocument());
      expect(screen.getByRole("alertdialog", { name: "確認" })).toBeInTheDocument();
    }
    rerender(<Stack isConfirming={false} isDrawerOpen={false} layer={layer} />);

    expect(await screen.findByRole("button", { name: "画面の操作" })).toBeInTheDocument();
    await mutationsDelivered();
    expect(document.querySelector("[aria-hidden], [data-aria-hidden]")).toBeNull();

    rerender(<Stack isConfirming={false} isDrawerOpen layer={layer} />);
    await waitFor(() => expect(layer).toHaveAttribute("aria-hidden", "true"));
    rerender(<Stack isConfirming isDrawerOpen layer={layer} />);
    expect(await screen.findByRole("alertdialog", { name: "確認" })).toBeInTheDocument();
  });

  it("引き出しが先に閉じたら、確認を閉じても隠さない", async () => {
    const layer = placeLayer();
    watchLayer(layer);
    putBehind(layer);
    const opened = openIn(layer);
    await mutationsDelivered();
    expect(layer).not.toHaveAttribute("aria-hidden");

    layer.removeAttribute("data-aria-hidden");
    opened.remove();
    await mutationsDelivered();

    expect(layer).not.toHaveAttribute("aria-hidden");
  });

  it("囲む描き先が隠れていれば、それも読めるようにし、空になれば戻す", async () => {
    const outer = placeLayer();
    const inner = outer.appendChild(document.createElement("div"));
    watchLayer(outer);
    watchLayer(inner);
    putBehind(outer);
    const opened = openIn(inner);
    await mutationsDelivered();
    expect(outer).not.toHaveAttribute("aria-hidden");

    opened.remove();
    await mutationsDelivered();

    expect(outer).toHaveAttribute("aria-hidden", "true");
  });

  it("2 つ開いていれば、片方を閉じても読めるままにする", async () => {
    const layer = placeLayer();
    watchLayer(layer);
    putBehind(layer);
    const first = openIn(layer);
    const second = openIn(layer);
    await mutationsDelivered();

    first.remove();
    await mutationsDelivered();
    expect(layer).not.toHaveAttribute("aria-hidden");

    second.remove();
    await mutationsDelivered();
    expect(layer).toHaveAttribute("aria-hidden", "true");
  });

  it("間に開いて閉じた別の面が背後の印を外していても、開いた物を読めるようにする", async () => {
    const layer = placeLayer();
    watchLayer(layer);
    putBehind(layer);
    layer.removeAttribute("data-aria-hidden");

    openIn(layer);
    await mutationsDelivered();

    expect(layer).not.toHaveAttribute("aria-hidden");
  });

  it("区画の中から引き出しの上に開いたダイアログも読める", async () => {
    const draw = (isOpen: boolean) => (
      <>
        <Drawer open>
          <DrawerContent>
            <DrawerTitle>引き出し</DrawerTitle>
            <DrawerDescription>引き出しの中身</DrawerDescription>
          </DrawerContent>
        </Drawer>
        <PersonalContent attempt={null} pair="x" viewedAs="person" viewer="a">
          <Dialog open={isOpen}>
            <DialogContent>
              <DialogTitle>確認</DialogTitle>
              <DialogDescription>確認の中身</DialogDescription>
            </DialogContent>
          </Dialog>
        </PersonalContent>
      </>
    );
    const { rerender } = render(draw(false));
    await screen.findByRole("dialog", { name: "引き出し" });

    rerender(draw(true));

    expect(await screen.findByRole("dialog", { name: "確認" })).toBeInTheDocument();
  });

  it("中身の無い物が加わっただけでは、隠れたままにする", async () => {
    const layer = placeLayer();
    watchLayer(layer);
    putBehind(layer);

    layer.append(document.createElement("div"));
    await mutationsDelivered();

    expect(layer).toHaveAttribute("aria-hidden", "true");
  });

  it("人を確かめる間の隠し方と、ほかの部品が付けた aria-hidden には触らない", async () => {
    const outer = placeLayer();
    const layer = outer.appendChild(document.createElement("div"));
    watchLayer(layer);
    outer.setAttribute("aria-hidden", "true");
    layer.setAttribute("data-personal", "hidden");
    putBehind(layer);

    openIn(layer);
    await mutationsDelivered();

    expect(layer).not.toHaveAttribute("aria-hidden");
    expect(layer).toHaveAttribute("data-personal", "hidden");
    expect(outer).toHaveAttribute("aria-hidden", "true");
  });

  it("内側の 2 つの描き先に開いていれば、片方を閉じても、囲む描き先を読めるままにする", async () => {
    const outer = placeLayer();
    const firstLayer = outer.appendChild(document.createElement("div"));
    const secondLayer = outer.appendChild(document.createElement("div"));
    for (const layer of [outer, firstLayer, secondLayer]) watchLayer(layer);
    putBehind(outer);
    const first = openIn(firstLayer);
    const second = openIn(secondLayer);
    await mutationsDelivered();

    first.remove();
    await mutationsDelivered();
    expect(outer).not.toHaveAttribute("aria-hidden");

    second.remove();
    await mutationsDelivered();
    expect(outer).toHaveAttribute("aria-hidden", "true");
  });

  it("開いた物を残して見張り直しても、読めていた物は読めるままにし、囲む描き先だけを戻して外し直し、空になれば両方を戻す", async () => {
    const outer = placeLayer();
    const layer = outer.appendChild(document.createElement("div"));
    watchLayer(outer);
    const stop = watchLayer(layer);
    putBehind(outer);
    putBehind(layer);
    const opened = openIn(layer);
    await mutationsDelivered();

    stop();
    expect(outer).toHaveAttribute("aria-hidden", "true");
    expect(layer).not.toHaveAttribute("aria-hidden");

    watchLayer(layer);
    expect(outer).not.toHaveAttribute("aria-hidden");
    expect(layer).not.toHaveAttribute("aria-hidden");

    opened.remove();
    await mutationsDelivered();
    expect(outer).toHaveAttribute("aria-hidden", "true");
    expect(layer).toHaveAttribute("aria-hidden", "true");
  });

  it("後から開いた面に隠された物は、見張り直しても隠れたままにする", async () => {
    const layer = placeLayer();
    const stop = watchLayer(layer);
    openIn(layer);
    await mutationsDelivered();
    putBehind(layer);

    stop();
    watchLayer(layer);
    await mutationsDelivered();

    expect(layer).toHaveAttribute("aria-hidden", "true");
  });

  it("見張るのをやめた後に開いた物では、aria-hidden を外さない", async () => {
    const layer = placeLayer();
    const stop = watchLayer(layer);
    putBehind(layer);

    stop();
    openIn(layer);
    await mutationsDelivered();

    expect(layer).toHaveAttribute("aria-hidden", "true");
  });

  it("先に置いた区画で後から開いた確認を、引き出しの後ろに並べる", async () => {
    const { rerender } = render(<Regions isConfirming={false} isDrawerOpen={false} />);
    rerender(<Regions isConfirming={false} isDrawerOpen />);
    const drawer = await screen.findByRole("dialog", { name: "引き出し" });
    await mutationsDelivered();

    rerender(<Regions isConfirming isDrawerOpen />);
    const confirmation = await screen.findByRole("alertdialog", { name: "確認" });
    await mutationsDelivered();

    expect(isInPaintOrder(drawer, confirmation)).toBe(true);
  });

  it("先に開いた方を閉じてもう一度開けば、今度はそれを後ろに並べる", async () => {
    const [first, second] = [placeLayer(), placeLayer()];
    watchLayer(first);
    watchLayer(second);
    const opened = openIn(first);
    await mutationsDelivered();
    openIn(second);
    await mutationsDelivered();
    expect(isInPaintOrder(first, second)).toBe(true);

    opened.remove();
    await mutationsDelivered();
    openIn(first);
    await mutationsDelivered();

    expect(isInPaintOrder(second, first)).toBe(true);
  });

  it("物が開いている描き先は動かさない", async () => {
    const [first, second] = [placeLayer(), placeLayer()];
    watchLayer(first);
    watchLayer(second);
    const button = document.createElement("button");
    openIn(first).append(button);
    openIn(second);
    await mutationsDelivered();
    button.focus();

    openIn(first);
    await mutationsDelivered();

    expect(button).toHaveFocus();
    expect(isInPaintOrder(first, second)).toBe(true);
  });

  it("描き先の外に置いた物との前後は変えない", async () => {
    const before = placeLayer();
    const [first, second] = [placeLayer(), placeLayer()];
    const after = placeLayer();
    watchLayer(first);
    watchLayer(second);

    openIn(second);
    await mutationsDelivered();
    openIn(first);
    await mutationsDelivered();

    expect(isInPaintOrder(before, second, first, after)).toBe(true);
  });

  it("囲む描き先に先に開いた物があれば、内側の描き先で後から開いた物を、その後ろに並べる", async () => {
    const outer = placeLayer();
    const inner = outer.appendChild(document.createElement("div"));
    watchLayer(inner);
    watchLayer(outer);
    const first = openIn(outer);
    await mutationsDelivered();

    const second = openIn(inner);
    await mutationsDelivered();

    expect(isInPaintOrder(first, second)).toBe(true);
  });

  it("内側の描き先がどれも空なら囲む描き先も空と数え、内側の描き先は、その中だけで並べ替える", async () => {
    const [outer, other] = [placeLayer(), placeLayer()];
    const first = outer.appendChild(document.createElement("div"));
    const second = outer.appendChild(document.createElement("div"));
    for (const layer of [first, second, outer, other]) watchLayer(layer);

    openIn(other);
    await mutationsDelivered();
    expect(isInPaintOrder(other, outer)).toBe(true);

    openIn(second);
    await mutationsDelivered();
    openIn(first);
    await mutationsDelivered();

    expect(isInPaintOrder(outer, second, first)).toBe(true);
    expect(isInPaintOrder(other, outer)).toBe(true);
  });

  it("閉じる動きの途中で中身が空になった物も、外れるまでは開いた物と数えて、動かさない", async () => {
    const [first, second] = [placeLayer(), placeLayer()];
    watchLayer(first);
    watchLayer(second);
    const closing = openIn(first);
    await mutationsDelivered();
    closing.replaceChildren();

    openIn(second);
    await mutationsDelivered();
    expect(isInPaintOrder(first, second)).toBe(true);

    closing.remove();
    await mutationsDelivered();
    expect(isInPaintOrder(second, first)).toBe(true);
  });

  it("同時に開いても、並べ替えを繰り返さない", async () => {
    const [vacant, first, second] = [placeLayer(), placeLayer(), placeLayer()];
    for (const layer of [vacant, first, second]) watchLayer(layer);
    const moved = recordAdded();

    openIn(first);
    openIn(second);
    await mutationsDelivered();
    await mutationsDelivered();

    expect(isInPaintOrder(first, second, vacant)).toBe(true);
    expect(moved).toHaveLength(1);
    expect(moved[0]).toBe(vacant);
  });

  it("並べ替えた後も、引き出しと確認を閉じれば、隠した印をどこにも残さない", async () => {
    const { rerender } = render(<Regions isConfirming={false} isDrawerOpen={false} />);
    rerender(<Regions isConfirming={false} isDrawerOpen />);
    await screen.findByRole("dialog", { name: "引き出し" });
    rerender(<Regions isConfirming isDrawerOpen />);
    const confirmation = await screen.findByRole("alertdialog", { name: "確認" });
    await mutationsDelivered();
    expect(isInPaintOrder(screen.getByText("引き出しの中身"), confirmation)).toBe(true);

    rerender(<Regions isConfirming={false} isDrawerOpen />);
    expect(await screen.findByRole("dialog", { name: "引き出し" })).toBeInTheDocument();
    rerender(<Regions isConfirming={false} isDrawerOpen={false} />);

    await waitFor(() => expect(screen.queryByText("引き出し")).not.toBeInTheDocument());
    await mutationsDelivered();
    expect(document.querySelector("[aria-hidden], [data-aria-hidden]")).toBeNull();
  });

  it("描き先の外で先に開いた面の後ろに、後から開いた物を並べる", async () => {
    const layer = placeLayer();
    watchLayer(layer);
    const { rerender } = render(<Stack isConfirming={false} isDrawerOpen layer={layer} />);
    const drawer = await screen.findByRole("dialog", { name: "引き出し" });
    await mutationsDelivered();

    rerender(<Stack isConfirming isDrawerOpen layer={layer} />);
    const confirmation = await screen.findByRole("alertdialog", { name: "確認" });
    await mutationsDelivered();

    expect(isInPaintOrder(drawer, confirmation)).toBe(true);
  });

  it("描き先の物が先に開いていれば、後から外で開いた面を、その後ろに並べたままにする", async () => {
    const layer = placeLayer();
    watchLayer(layer);
    const { rerender } = render(<Stack isConfirming isDrawerOpen={false} layer={layer} />);
    const confirmation = await screen.findByRole("alertdialog", { name: "確認" });
    await mutationsDelivered();

    rerender(<Stack isConfirming isDrawerOpen layer={layer} />);
    const drawer = await screen.findByText("引き出しの中身");
    await mutationsDelivered();

    expect(isInPaintOrder(confirmation, drawer)).toBe(true);
  });

  it.each([
    { added: "中身の無い要素", create: () => document.createElement("div") },
    {
      added: "script",
      create: () => {
        const script = document.createElement("script");
        script.type = "application/json";
        script.append("{}");

        return script;
      },
    },
    {
      added: "同意の案内",
      create: () => {
        const banner = document.createElement("div");
        banner.setAttribute("data-slot", "consent-banner");
        banner.append("案内");

        return banner;
      },
    },
  ])("$added が body に加わっても、描き先を動かさない", async ({ create }) => {
    const layer = placeLayer();
    watchLayer(layer);
    const added = create();
    document.body.append(added);
    onTestFinished(() => added.remove());
    await mutationsDelivered();

    expect(isInPaintOrder(layer, added)).toBe(true);
  });

  it("同意の案内が出ている間は、その後に外の面が加わっても、案内の前に在る描き先に案内を越えさせず、案内が消えたら面の後ろへ送る", async () => {
    const [layer, banner] = [placeLayer(), placeLayer()];
    banner.setAttribute("data-slot", "consent-banner");
    banner.append("案内");
    watchLayer(layer);

    const surface = openIn(document.body);
    onTestFinished(() => surface.remove());
    await mutationsDelivered();
    expect(isInPaintOrder(layer, banner, surface)).toBe(true);

    banner.remove();
    await mutationsDelivered();
    expect(isInPaintOrder(surface, layer)).toBe(true);
  });

  it("外の面が加わっても、並べ替えを繰り返さない", async () => {
    const layer = placeLayer();
    watchLayer(layer);
    const added = recordAdded();

    const surface = openIn(document.body);
    onTestFinished(() => surface.remove());
    await mutationsDelivered();
    await mutationsDelivered();

    expect(isInPaintOrder(surface, layer)).toBe(true);
    expect(added).toHaveLength(2);
    expect(added[1]).toBe(layer);
  });

  it("描き先が 1 つも無くなったら、body を見張るのをやめ、次の描き先でまた見張る", async () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const observe = vi.spyOn(MutationObserver.prototype, "observe");
    onTestFinished(() => {
      disconnect.mockRestore();
      observe.mockRestore();
    });
    const watchesOfBody = () => observe.mock.calls.filter(([target]) => target === document.body);
    const [first, second] = [placeLayer(), placeLayer()];
    const stops = [watchLayer(first), watchLayer(second)];
    expect(watchesOfBody()).toHaveLength(1);

    for (const stop of stops) stop();
    expect(disconnect).toHaveBeenCalledTimes(3);

    watchLayer(first);
    expect(watchesOfBody()).toHaveLength(2);
  });

  it("物が残ったまま裏から戻った描き先を置き直しても、物の無い描き先をその後ろに並べる", async () => {
    const [first, second] = [placeLayer(), placeLayer()];
    const stop = watchLayer(first);
    watchLayer(second);
    openIn(first);
    await mutationsDelivered();
    stop();
    first.remove();

    document.body.append(first);
    watchLayer(first);

    expect(isInPaintOrder(first, second)).toBe(true);
  });
});

describe("runWhenElementShown", () => {
  it("要素を囲む区画のうち、最も近い区画へ預ける", () => {
    const outer = placeLayer();
    const inner = outer.appendChild(document.createElement("div"));
    const link = inner.appendChild(document.createElement("a"));
    const { readFocused } = renderHook(usePersonalFocus).result.current;
    const near = vi.fn();
    const far = vi.fn();
    onTestFinished(registerPersonalFocus([outer], { readFocused, runWhenShown: far }));
    onTestFinished(registerPersonalFocus([inner], { readFocused, runWhenShown: near }));
    const move = vi.fn();

    runWhenElementShown(link, move);

    expect(near).toHaveBeenCalledExactlyOnceWith(move);
    expect(far).not.toHaveBeenCalled();
  });

  it.each([
    { where: "区画の外の要素", find: () => placeLayer() },
    { where: "無い要素", find: () => null },
  ])("$whereなら、その場で行う", ({ find }) => {
    const move = vi.fn();

    runWhenElementShown(find(), move);

    expect(move).toHaveBeenCalledExactlyOnceWith(false);
  });
});

describe("registerPersonalFocus", () => {
  it("引けなくしたら、その区画へは預けない", () => {
    const region = placeLayer();
    const runWhenShown = vi.fn();
    const { readFocused } = renderHook(usePersonalFocus).result.current;
    const stop = registerPersonalFocus([region], { readFocused, runWhenShown });
    stop();
    const move = vi.fn();

    runWhenElementShown(region, move);

    expect(runWhenShown).not.toHaveBeenCalled();
    expect(move).toHaveBeenCalledExactlyOnceWith(false);
  });
});
