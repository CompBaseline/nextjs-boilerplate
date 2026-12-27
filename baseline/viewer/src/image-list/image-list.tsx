import { type ReactNode, useCallback, useEffect, useRef } from "react";

import { cn } from "@/components/cn";
import { Button } from "@/components/design-system/action/button/button";
import { ScrollArea } from "@/components/design-system/container/scroll-area/scroll-area";
import { Badge } from "@/components/design-system/display/badge/badge";
import { ArrowDownIcon, ArrowUpIcon, MessageCircleIcon } from "@/components/icon";

import type { ImageChange } from "../../../lib/comparison";
import { PAGE_SIZE, pageOf } from "../paging/paging";
import { hasComment, isAccepted, type Review } from "../review/review";
import { useScrollEdges } from "../use-scroll-edges/use-scroll-edges";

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
  /** 承認とコメントの印を付けるための、書いたもの。 */
  readonly review: Review;
  /** 画像を選んだときと、ページを送ったときに呼ぶ。ページを送ったときは、送った先の先頭の位置を渡す。 */
  readonly onSelect: (index: number) => void;
};

/** 動いた画像を、種類ごとの枚数と一緒に並べる。 */
export function ImageList({ images, selected, review, onSelect }: ImageListProps) {
  const page = pageOf(selected, images.length);
  const list = useRef<HTMLOListElement>(null);
  const area = useRef<HTMLElement>(null);
  const edges = useScrollEdges(area);
  /** 一覧を上へ送る。 */
  const scrollUp = useCallback(() => scrollPages(area.current, -0.8), []);
  /** 一覧を下へ送る。 */
  const scrollDown = useCallback(() => scrollPages(area.current, 0.8), []);
  /** 前のページの先頭へ移る。最初のページでは動かない。 */
  const showPrevious = useCallback(() => {
    if (page.number > 1) onSelect(page.start - PAGE_SIZE);
  }, [page.number, page.start, onSelect]);
  /** 次のページの先頭へ移る。最後のページでは動かない。 */
  const showNext = useCallback(() => {
    if (page.number < page.count) onSelect(page.end);
  }, [page.number, page.count, page.end, onSelect]);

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
      <div className="relative flex min-h-0 flex-1 flex-col">
        {edges.above ? (
          <ScrollMark className="top-2" label="上の続きを見る" onClick={scrollUp}>
            <ArrowUpIcon aria-hidden="true" className="size-4" />
          </ScrollMark>
        ) : null}
        <ScrollArea aria-label="画像の一覧" className="min-h-0 flex-1 p-2" ref={area} tabIndex={-1}>
          <ol className="flex flex-col gap-1" ref={list} start={page.start + 1}>
            {images.slice(page.start, page.end).map((image, offset) => {
              const index = page.start + offset;

              return (
                <ImageListItem
                  accepted={isAccepted(review, image)}
                  chosen={index === selected}
                  commented={hasComment(review, image)}
                  image={image}
                  index={index}
                  key={image.path}
                  onSelect={onSelect}
                />
              );
            })}
          </ol>
        </ScrollArea>
        {edges.below ? (
          <ScrollMark className="bottom-2" label="下の続きを見る" onClick={scrollDown}>
            <ArrowDownIcon aria-hidden="true" className="size-4" />
          </ScrollMark>
        ) : null}
      </div>
      {page.count > 1 ? (
        <div className="flex items-center justify-between gap-2 border-border border-t p-2 text-sm">
          <Button
            aria-disabled={page.number === 1}
            className="aria-disabled:opacity-50"
            onClick={showPrevious}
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
            onClick={showNext}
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

/** 一覧の画像 1 枚。押すと選ぶ。 */
function ImageListItem({
  image,
  index,
  chosen,
  accepted,
  commented,
  onSelect,
}: {
  readonly image: ImageChange;
  readonly index: number;
  readonly chosen: boolean;
  readonly accepted: boolean;
  readonly commented: boolean;
  readonly onSelect: (index: number) => void;
}) {
  /** この画像を選ぶ。 */
  const select = useCallback(() => onSelect(index), [onSelect, index]);

  return (
    <li>
      <button
        aria-current={chosen}
        className={cn(
          "flex w-full items-start gap-2 rounded-md border-l-4 border-transparent px-3 py-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-active",
          chosen && "border-active bg-accent text-accent-foreground",
          accepted && "text-muted-foreground",
        )}
        onClick={select}
        type="button"
      >
        <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <span className="break-all">{imageName(image.path)}</span>
          <span className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
            <Badge
              className={cn(accepted && "text-muted-foreground")}
              variant={accepted ? "outline" : KIND[image.kind].variant}
            >
              {KIND[image.kind].label}
            </Badge>
            {imageArea(image.path)}
          </span>
        </span>
        <span className="flex w-5 shrink-0 flex-col items-center gap-1">
          <span className="h-5 text-base leading-tight">
            {accepted ? (
              <>
                <span aria-hidden="true">☆</span>
                <span className="sr-only">承認済み</span>
              </>
            ) : null}
          </span>
          {commented ? (
            <>
              <MessageCircleIcon aria-hidden="true" className="size-4" />
              <span className="sr-only">コメントあり</span>
            </>
          ) : null}
        </span>
      </button>
    </li>
  );
}

/** 一覧の続きがある側に出し、押すと送る印。キーでは一覧の画像そのものを選べるので、Tab では止まらない。 */
function ScrollMark({
  className,
  label,
  onClick,
  children,
}: {
  readonly className: string;
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      aria-label={label}
      className={cn(
        "absolute left-1/2 z-10 flex size-8 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full border-2 border-active bg-background text-foreground shadow-md hover:bg-accent",
        className,
      )}
      onClick={onClick}
      tabIndex={-1}
      type="button"
    >
      {children}
    </button>
  );
}

/**
 * 一覧を送る。
 *
 * @param area - スクロールする面
 * @param pages - 送る量。面の高さを 1 とし、上へは負の値
 */
function scrollPages(area: HTMLElement | null, pages: number) {
  area?.scrollBy({ top: area.clientHeight * pages });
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
