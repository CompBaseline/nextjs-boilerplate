import { Toggle } from "@/components/design-system/action/toggle/toggle";

import { KeyLabel } from "../key-label/key-label";

export type ApproveToggleProps = {
  /** 承認しているか。 */
  readonly accepted: boolean;
  /** 画像がまだ見えていないなど、承認できないか。 */
  readonly disabled: boolean;
  /** 押したときに呼ぶ。承認できないときにも呼ぶ。 */
  readonly onToggle: () => void;
};

/** 見ている画像の承認を付け外しするボタン。 */
export function ApproveToggle({ accepted, disabled, onToggle }: ApproveToggleProps) {
  return (
    <Toggle
      aria-disabled={disabled}
      aria-keyshortcuts="Enter"
      className="h-20 min-w-36 px-4 text-base aria-disabled:opacity-50 aria-pressed:bg-success aria-pressed:text-success-foreground"
      onClick={onToggle}
      pressed={accepted}
      variant="outline"
    >
      <KeyLabel label="承認" shortcut="Enter" />
    </Toggle>
  );
}
