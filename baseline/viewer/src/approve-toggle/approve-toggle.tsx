import type { KeyboardEvent } from "react";

import { cn } from "@/components/cn";
import { Button } from "@/components/design-system/action/button/button";

import { KeyLabel } from "../key-label/key-label";

export type ApproveToggleProps = {
  /** 承認しているか。 */
  readonly accepted: boolean;
  /** 画像がまだ見えていないなど、承認できないか。 */
  readonly disabled: boolean;
  /** 押したときに呼ぶ。承認できないときは呼ばない。 */
  readonly onToggle: () => void;
};

/** 見ている画像の承認を付け外しするボタン。 */
export function ApproveToggle({ accepted, disabled, onToggle }: ApproveToggleProps) {
  return (
    <Button
      aria-disabled={disabled}
      aria-keyshortcuts="Enter"
      className={cn(
        "h-20 px-4 text-base",
        accepted && [
          "bg-success text-success-foreground hover:bg-success hover:text-success-foreground",
          "aria-disabled:border-border aria-disabled:text-success-foreground aria-disabled:opacity-50",
          "aria-disabled:active:bg-success aria-disabled:hover:bg-success aria-disabled:hover:text-success-foreground",
        ],
      )}
      onClick={onToggle}
      onKeyDown={ignoreHeldEnter}
      type="button"
      variant="outline"
    >
      <span className="grid justify-items-center">
        {[true, false].map((state) => (
          <span
            aria-hidden={state !== accepted}
            className={cn("col-start-1 row-start-1", state !== accepted && "invisible")}
            key={String(state)}
          >
            <KeyLabel label={state ? "承認済み" : "承認"} shortcut="Enter" />
          </span>
        ))}
      </span>
    </Button>
  );
}

/**
 * 押し続けた Enter では、押したことにしない。
 *
 * @param event - ボタンでの打鍵
 */
function ignoreHeldEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
}
