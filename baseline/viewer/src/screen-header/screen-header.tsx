import type { ReactNode } from "react";

import { Button } from "@/components/design-system/action/button/button";

import { KeyLabel } from "../key-label/key-label";

export type ScreenHeaderProps = {
  /** 起動したフォルダーの名前。 */
  readonly folder: string;
  /** 開いている PR。無ければ null。 */
  readonly pullRequest: { readonly number: number; readonly title: string } | null;
  /** 別の PR を開く操作をしたときに呼ぶ。 */
  readonly onSearch: () => void;
  /** 見出しの右の端に置く操作。 */
  readonly children?: ReactNode;
};

/** 画面の見出し。開いている PR の番号と題は、別の PR を開くボタンも兼ねる。 */
export function ScreenHeader({ folder, pullRequest, onSearch, children }: ScreenHeaderProps) {
  return (
    <header className="flex items-center gap-2 border-border max-sm:flex-wrap sm:gap-4 border-b px-4 py-2">
      <div className="shrink-0 lg:contents">
        <h1 className="shrink-0 font-semibold text-lg">基準画像の比較</h1>
        <p
          className="truncate text-muted-foreground text-xs max-lg:w-0 max-lg:min-w-full lg:max-w-40"
          title={folder}
        >
          <span className="sr-only">起動したフォルダー: </span>
          {folder}
        </p>
      </div>
      <Button
        aria-keyshortcuts="Control+F"
        className="min-w-0 shrink justify-start max-sm:order-last max-sm:w-full"
        onClick={onSearch}
        size="sm"
        title="別の PR を開く（Ctrl+F）"
        type="button"
        variant="ghost"
      >
        {pullRequest === null ? (
          <KeyLabel label="PR を開く" shortcut="Ctrl+F" />
        ) : (
          <span className="truncate">
            #{pullRequest.number} {pullRequest.title}
          </span>
        )}
      </Button>
      <div className="ml-auto shrink-0">{children}</div>
    </header>
  );
}
