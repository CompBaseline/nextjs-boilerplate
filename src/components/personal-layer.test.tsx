// @vitest-environment jsdom

import { fireEvent, render, renderHook, screen } from "@testing-library/react";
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
import { PersonalLayer, usePersonalLayer } from "./personal-layer";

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
