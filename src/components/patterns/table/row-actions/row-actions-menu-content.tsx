"use client";

import Link from "next/link";
import { useCallback } from "react";

import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/design-system/overlay/dropdown-menu/dropdown-menu";
import { useRunAfterClose } from "@/components/use-run-after-close";
import { type CommandRowAction, ROW_ACTION_KIND, type RowAction } from "./row-actions.definition";

/** {@link RowActionsMenuContent} の props。 */
export type RowActionsMenuContentProps = {
  /** 並べる操作。区切り・link・command のいずれか。 */
  items: readonly RowAction[];
};

/**
 * 行の操作メニューの中身。
 *
 * @remarks
 * **command は、選んだ瞬間ではなくメニューが閉じて focus が trigger へ戻ってから実行する**
 * （{@link useRunAfterClose}）。
 */
export function RowActionsMenuContent({ items }: RowActionsMenuContentProps) {
  const { choose, runChosen } = useRunAfterClose();

  return (
    <DropdownMenuContent align="end" onCloseAutoFocus={runChosen}>
      {items.map((action) => {
        if (action.kind === ROW_ACTION_KIND.SEPARATOR) {
          return <DropdownMenuSeparator key={action.id} />;
        }

        if (action.kind === ROW_ACTION_KIND.LINK) {
          return (
            <DropdownMenuItem asChild disabled={action.disabled} key={action.id}>
              <Link href={action.href}>{action.label}</Link>
            </DropdownMenuItem>
          );
        }

        return <CommandItem action={action} key={action.id} onChoose={choose} />;
      })}
    </DropdownMenuContent>
  );
}

/** {@link CommandItem} の props。 */
type CommandItemProps = {
  /** 選んだときに実行する command。 */
  action: CommandRowAction;
  /** 選ばれた command を預ける先。実行は、メニューが閉じた後に呼び出し側が行う。 */
  onChoose: (run: () => void) => void;
};

/**
 * command の 1 項目。選ばれた command を預けるだけで、ここでは実行しない。
 */
function CommandItem({ action, onChoose }: CommandItemProps) {
  const select = useCallback(() => onChoose(action.onSelect), [action.onSelect, onChoose]);

  return (
    <DropdownMenuItem disabled={action.disabled} onSelect={select} variant={action.variant}>
      {action.label}
    </DropdownMenuItem>
  );
}
