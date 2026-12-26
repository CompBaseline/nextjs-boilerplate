import { useEffect, useRef } from "react";

import { cn } from "@/components/cn";
import { Button } from "@/components/design-system/action/button/button";
import { ScrollArea } from "@/components/design-system/container/scroll-area/scroll-area";
import { Badge } from "@/components/design-system/display/badge/badge";

import type { ImageChange } from "../../../lib/comparison";
import { PAGE_SIZE, pageOf } from "../paging/paging";

const KIND = {
  added: { label: "新規", variant: "success" },
  changed: { label: "変更", variant: "secondary" },
  removed: { label: "削除", variant: "destructive" },
} as const;

export type ImageListProps = {
  /** 並べる画像。 */
  readonly images: readonly ImageChange[];
  /** 選んでいる画像の位置。この画像のあるページを出す。 */
  readonly selected: number;
  /** 画像を選んだときと、ページを送ったときに呼ぶ。ページを送ったときは、送った先の先頭の位置を渡す。 */
  readonly onSelect: (index: number) => void;
};

/** 動いた画像を、種類ごとの枚数と一緒に並べる。 */
export function ImageList({ images, selected, onSelect }: ImageListProps) {
  const page = pageOf(selected, images.length);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    list.current?.children[selected - page.start]?.scrollIntoView({ block: "nearest" });
  }, [selected, page.start]);

  return (
    <nav aria-label="動いた画像" className="flex min-h-0 flex-col border-border border-r">
      <p className="flex flex-wrap items-center gap-2 border-border border-b p-3 text-sm">
        {Object.entries(KIND).map(([kind, { label, variant }]) => (
          <Badge key={kind} variant={variant}>
            {label} {images.filter((image) => image.kind === kind).length}
          </Badge>
        ))}
      </p>
      <ScrollArea aria-label="画像の一覧" className="min-h-0 flex-1 p-2" tabIndex={-1}>
        <ol className="flex flex-col gap-1" ref={list} start={page.start + 1}>
          {images.slice(page.start, page.end).map((image, offset) => {
            const index = page.start + offset;
            const chosen = index === selected;

            return (
              <li key={image.path}>
                <button
                  aria-current={chosen}
                  className={cn(
                    "flex w-full flex-col items-start gap-1 rounded-md px-3 py-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-active",
                    chosen && "bg-accent text-accent-foreground",
                  )}
                  onClick={() => onSelect(index)}
                  type="button"
                >
                  <span className="break-all">{imageName(image.path)}</span>
                  <span className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
                    <Badge variant={KIND[image.kind].variant}>{KIND[image.kind].label}</Badge>
                    {imageArea(image.path)}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </ScrollArea>
      {page.count > 1 ? (
        <div className="flex items-center justify-between gap-2 border-border border-t p-2 text-sm">
          <Button
            aria-disabled={page.number === 1}
            className="aria-disabled:opacity-50"
            onClick={() => {
              if (page.number > 1) onSelect(page.start - PAGE_SIZE);
            }}
            size="sm"
            variant="outline"
          >
            前のページ
          </Button>
          <span>
            {page.number} / {page.count} ページ
          </span>
          <Button
            aria-disabled={page.number === page.count}
            className="aria-disabled:opacity-50"
            onClick={() => {
              if (page.number < page.count) onSelect(page.end);
            }}
            size="sm"
            variant="outline"
          >
            次のページ
          </Button>
        </div>
      ) : null}
    </nav>
  );
}

/**
 * 画像の位置から、画面に出す名前を取る。
 *
 * @param path - 置き場での位置
 * @returns 拡張子を除いたファイル名
 */
export function imageName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).replace(/\.png$/, "");
}

/**
 * 画像の位置から、画面に出す区画を取る。
 *
 * @param path - 置き場での位置
 * @returns ファイル名を除いた位置
 */
function imageArea(path: string): string {
  return path.split("/").slice(0, -1).join(" / ");
}
