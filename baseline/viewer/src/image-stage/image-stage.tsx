import { type Ref, useEffect, useRef } from "react";

import { cn } from "@/components/cn";
import { ScrollArea } from "@/components/design-system/container/scroll-area/scroll-area";

import type { PixelDiff } from "../pixel-diff/pixel-diff";
import type { ImagePair, Picture } from "../use-image-pair/use-image-pair";

/** 見せ方。 */
export type StageView = "after" | "before" | "diff";

export type ImageStageProps = {
  /** 読み上げに使う、画像の名前。 */
  readonly name: string;
  /** 前後の画像。少なくとも片方を渡す。 */
  readonly pair: ImagePair;
  /** 見せ方。 */
  readonly view: StageView;
  /** 面の幅に収めるか。収めないときは、撮ったときの大きさで見せる。 */
  readonly fit: boolean;
  /** スクロールする面を受け取る。 */
  readonly scrollRef?: Ref<HTMLElement>;
};

const FRAME = {
  before: "border-warning",
  after: "border-active",
  diff: "border-border",
} as const;

/**
 * 前後の画像と違う所を同じ場所に重ね、1 枚だけを見せる。
 *
 * @remarks
 * 見せない画像も消さずに隠しておく。入れ替えたときに位置も大きさも動かず、差だけが動いて見える。
 */
export function ImageStage({ name, pair, view, fit, scrollRef }: ImageStageProps) {
  const sizes = [pair.before, pair.after].filter((picture) => picture !== null);
  const width = Math.max(...sizes.map((picture) => picture.width));

  return (
    <ScrollArea
      aria-label="画像"
      className="min-h-60 flex-1 bg-muted p-4 md:min-h-0"
      orientation="both"
      ref={scrollRef}
    >
      <div
        className={cn("grid border-2 bg-background", FRAME[view])}
        // 4 は、左右の枠線の幅の合計。
        style={{ width: `${width + 4}px`, maxWidth: fit ? "100%" : undefined }}
      >
        <StagePicture
          alt={`変更前: ${name}`}
          canvasWidth={width}
          picture={pair.before}
          shown={view === "before"}
        />
        <StagePicture
          alt={`変更後: ${name}`}
          canvasWidth={width}
          picture={pair.after}
          shown={view === "after"}
        />
        {pair.diff === null ? null : (
          <DiffPicture diff={pair.diff} label={`違う所: ${name}`} shown={view === "diff"} />
        )}
      </div>
    </ScrollArea>
  );
}

type StagePictureProps = {
  /** 読み上げる文面。 */
  readonly alt: string;
  /** 前後で広いほうの幅。これを基準に、2 枚を同じ縮尺で置く。 */
  readonly canvasWidth: number;
  /** 置く画像。 */
  readonly picture: Picture | null;
  /** 見せるか。見せないときも場所は取る。 */
  readonly shown: boolean;
};

/** 重ねる画像 1 枚。無ければ何も置かない。 */
function StagePicture({ alt, canvasWidth, picture, shown }: StagePictureProps) {
  if (picture === null) return null;

  return (
    // biome-ignore lint/performance/noImgElement: 画面は Vite で組み、next/image は動かない。
    <img
      alt={alt}
      className={cn("col-start-1 row-start-1 h-auto", !shown && "invisible")}
      height={picture.height}
      src={picture.url}
      style={{ width: `${(picture.width / canvasWidth) * 100}%` }}
      width={picture.width}
    />
  );
}

type DiffPictureProps = {
  /** 塗る画素。 */
  readonly diff: PixelDiff;
  /** 読み上げる文面。 */
  readonly label: string;
  /** 見せるか。見せないときも場所は取る。 */
  readonly shown: boolean;
};

/** 違う所を塗った画像。 */
function DiffPicture({ diff, label, shown }: DiffPictureProps) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const pixels = context.createImageData(diff.width, diff.height);
    pixels.data.set(diff.data);
    context.putImageData(pixels, 0, 0);
  }, [diff]);

  return (
    <figure aria-label={label} className={cn("col-start-1 row-start-1", !shown && "invisible")}>
      <canvas
        className="block h-auto w-full"
        height={diff.height}
        ref={canvas}
        width={diff.width}
      />
    </figure>
  );
}
