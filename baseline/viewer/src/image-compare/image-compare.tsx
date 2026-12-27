import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/design-system/action/button/button";
import { Toggle } from "@/components/design-system/action/toggle/toggle";
import { Alert, AlertDescription, AlertTitle } from "@/components/design-system/status/alert/alert";

import type { Comparison, ImageChange } from "../../../lib/comparison";
import { ApproveToggle } from "../approve-toggle/approve-toggle";
import type { CompareClient } from "../client/compare-client";
import { CommentBox } from "../comment-box/comment-box";
import { imageName } from "../image-list/image-list";
import { ImageStage, type StageView } from "../image-stage/image-stage";
import { KeyLabel } from "../key-label/key-label";
import { usePageKeys } from "../page-keys/page-keys";
import {
  isAccepted,
  isOutdated,
  markSeen,
  removeComment,
  restoreComment,
  setAccepted,
  writeComment,
} from "../review/review";
import { type ImagePairState, useImagePair } from "../use-image-pair/use-image-pair";
import type { ReviewState } from "../use-review/use-review";

export type ImageCompareProps = ReviewState & {
  /** 比較のサーバーの呼び出し。 */
  readonly client: Pick<CompareClient, "image">;
  /** 開いている比較。 */
  readonly comparison: Comparison;
  /** 見せる画像。`selected` の位置の画像を渡す。 */
  readonly image: ImageChange;
  /** 見せる画像の、一覧での位置。 */
  readonly selected: number;
  /** 隣の画像へ移るときに呼ぶ。渡す位置は、必ず一覧の中にある。 */
  readonly onSelect: (index: number) => void;
  /** ヘルプを出す操作をしたときに呼ぶ。 */
  readonly onHelp: () => void;
};

/** Ctrl か Shift と一緒に押したときに、画像の面を動かす量（px）。 */
const SCROLL_STEPS: ReadonlyMap<string, ScrollToOptions> = new Map([
  ["ArrowLeft", { left: -80 }],
  ["ArrowRight", { left: 80 }],
  ["ArrowUp", { top: -80 }],
  ["ArrowDown", { top: 80 }],
]);

/** 選んだ見せ方と、それを選んだ画像。画像が替わったら使わない。 */
type Shown = { readonly path: string; readonly view: StageView };

/**
 * 画像 1 枚の前後を、キーとボタンで入れ替えて見せる。
 *
 * @remarks
 * 次の画像を先に読んでおく。その失敗は伝えず、移ったときの読み込みに任せる。
 */
export function ImageCompare({
  client,
  comparison,
  image,
  selected,
  review,
  changeReview,
  saved,
  onSelect,
  onHelp,
}: ImageCompareProps) {
  const { images, key } = comparison;
  const state = useImagePair(client, key, image);
  const [shown, setShown] = useState<Shown | null>(null);
  const [fit, setFit] = useState(true);
  const stage = useRef<HTMLElement>(null);
  const commentField = useRef<HTMLTextAreaElement>(null);
  const accepted = isAccepted(review, image);
  const ready = state.status === "ready";
  const comparable = image.kind === "changed";
  const following = images[selected + 1];
  const initialView = image.after === null ? "before" : "after";
  const view = shown?.path === image.path ? shown.view : initialView;

  useEffect(() => {
    for (const sha of [following?.before, following?.after]) {
      if (sha) client.image(key, sha).catch(() => undefined);
    }
  }, [client, key, following]);

  useEffect(() => {
    if (ready) changeReview((current) => markSeen(current, image));
  }, [ready, changeReview, image]);

  /**
   * 見せ方を替える。片方しか無い画像では替えない。
   *
   * @param next - 次の見せ方
   */
  const show = useCallback(
    (next: StageView) => {
      if (comparable) setShown({ path: image.path, view: next });
    },
    [comparable, image.path],
  );
  /** 変更前を見せる。 */
  const showBefore = useCallback(() => show("before"), [show]);
  /** 変更後を見せる。 */
  const showAfter = useCallback(() => show("after"), [show]);
  /** 違う所を塗るか、はじめの見せ方へ戻す。 */
  const toggleDiff = useCallback(
    () => show(view === "diff" ? initialView : "diff"),
    [show, view, initialView],
  );
  /**
   * 隣の画像へ移る。端では動かない。
   *
   * @param step - 進む向きと枚数
   */
  const move = useCallback(
    (step: number) => {
      if (images[selected + step] !== undefined) onSelect(selected + step);
    },
    [images, selected, onSelect],
  );
  /** 上の画像へ移る。 */
  const moveUp = useCallback(() => move(-1), [move]);
  /** 下の画像へ移る。 */
  const moveDown = useCallback(() => move(1), [move]);
  /** 承認を付け外しする。付けたときは次の画像へ移る。画像が見えていなければ何もしない。 */
  const toggleAccepted = useCallback(() => {
    if (!ready) return;
    changeReview((current) => setAccepted(current, image, !accepted));
    if (!accepted) moveDown();
  }, [ready, changeReview, image, accepted, moveDown]);
  /**
   * 見ている画像へのコメントを残す。
   *
   * @param text - 欄の文
   */
  const write = useCallback(
    (text: string) => changeReview((current) => writeComment(current, comparison, image, text)),
    [changeReview, comparison, image],
  );
  /** 見ている画像へのコメントを消す。 */
  const remove = useCallback(
    () => changeReview((current) => removeComment(current, image)),
    [changeReview, image],
  );
  /** 消したコメントを元に戻す。 */
  const restore = useCallback(
    () => changeReview((current) => restoreComment(current, image)),
    [changeReview, image],
  );
  const actions = new Map<string, () => void>([
    ["ArrowLeft", showBefore],
    ["ArrowRight", showAfter],
    ["ArrowUp", moveUp],
    ["ArrowDown", moveDown],
    ["d", toggleDiff],
    ["f", () => setFit(!fit)],
    [" ", () => commentField.current?.focus()],
    ["Enter", toggleAccepted],
    ["Delete", remove],
    ["Backspace", remove],
  ]);

  usePageKeys(({ key: pressed, repeated, shifted, withControl }) => {
    const step = shifted || withControl ? SCROLL_STEPS.get(pressed) : undefined;
    if (step !== undefined) {
      stage.current?.scrollBy(step);
      return true;
    }
    if (withControl) return false;
    const act = actions.get(pressed);
    if (act === undefined) return false;
    if (!repeated || pressed.startsWith("Arrow")) act();
    return true;
  });

  return (
    <main className="flex min-h-0 min-w-0 flex-col overflow-y-auto md:overflow-visible">
      <div className="flex flex-wrap items-center gap-2 border-border border-b px-4 py-2">
        <fieldset aria-label="表示する画像" className="flex">
          <Toggle
            aria-disabled={image.before === null}
            aria-keyshortcuts="ArrowLeft"
            className="rounded-r-none aria-disabled:opacity-50"
            onClick={showBefore}
            pressed={view === "before"}
            variant="outline"
          >
            <KeyLabel label="変更前" shortcut="←" />
          </Toggle>
          <Toggle
            aria-disabled={image.after === null}
            aria-keyshortcuts="ArrowRight"
            className="-ml-px rounded-l-none aria-disabled:opacity-50"
            onClick={showAfter}
            pressed={view === "after"}
            variant="outline"
          >
            <KeyLabel label="変更後" shortcut="→" />
          </Toggle>
        </fieldset>
        <Toggle
          aria-disabled={!comparable}
          aria-keyshortcuts="D"
          className="aria-disabled:opacity-50"
          onClick={toggleDiff}
          pressed={view === "diff"}
          variant="outline"
        >
          <KeyLabel label="違う所を塗る" shortcut="D" />
        </Toggle>
        <Button
          aria-disabled={selected === 0}
          aria-keyshortcuts="ArrowUp"
          className="aria-disabled:opacity-50"
          onClick={moveUp}
          size="sm"
          type="button"
          variant="outline"
        >
          <KeyLabel label="上の画像" shortcut="↑" />
        </Button>
        <Button
          aria-disabled={following === undefined}
          aria-keyshortcuts="ArrowDown"
          className="aria-disabled:opacity-50"
          onClick={moveDown}
          size="sm"
          type="button"
          variant="outline"
        >
          <KeyLabel label="下の画像" shortcut="↓" />
        </Button>
        <Button aria-keyshortcuts="H" onClick={onHelp} size="sm" type="button" variant="outline">
          <KeyLabel label="ヘルプ" shortcut="H" />
        </Button>
        <output className="ml-auto text-muted-foreground text-sm">
          {selected + 1} / {images.length} 枚 {summaryOf(image, state)}
          {fit ? "" : "・原寸"}
        </output>
      </div>
      <StageBody fit={fit} image={image} scrollRef={stage} state={state} view={view} />
      <section
        aria-label="コメントと承認"
        className="flex shrink-0 items-end gap-3 border-border border-t px-4 pt-1 pb-3"
      >
        <CommentBox
          fieldRef={commentField}
          key={image.path}
          outdated={isOutdated(review, image)}
          onRemove={remove}
          onRestore={restore}
          onWrite={write}
          removed={review.removed[image.path] !== undefined}
          saved={saved}
          text={review.comments[image.path]?.text ?? ""}
        />
        <ApproveToggle accepted={accepted} disabled={!ready} onToggle={toggleAccepted} />
      </section>
    </main>
  );
}

type StageBodyProps = {
  /** 面の幅に収めるか。 */
  readonly fit: boolean;
  /** 見せる画像。 */
  readonly image: ImageChange;
  /** スクロールする面を受け取る。 */
  readonly scrollRef: RefObject<HTMLElement | null>;
  /** 読み込みの状態。 */
  readonly state: ImagePairState;
  /** 見せ方。 */
  readonly view: StageView;
};

/** 読み込みの状態に合わせて、画像の面を描く。 */
function StageBody({ fit, image, scrollRef, state, view }: StageBodyProps) {
  if (state.status === "loading") {
    return <p className="flex-1 bg-muted p-6 text-muted-foreground">画像を読み込んでいます。</p>;
  }
  if (state.status === "failed") {
    return (
      <div className="flex-1 bg-muted p-6">
        <Alert variant="destructive">
          <AlertTitle>画像を読み込めませんでした</AlertTitle>
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <ImageStage
      fit={fit}
      name={imageName(image.path)}
      pair={state.pair}
      scrollRef={scrollRef}
      view={view}
    />
  );
}

/**
 * 読み終えた画像について、一言で伝える。
 *
 * @param image - 見せている画像
 * @param state - 読み込みの状態
 * @returns 文面。読み終えていなければ空文字
 */
function summaryOf(image: ImageChange, state: ImagePairState): string {
  if (state.status !== "ready") return "";
  if (state.pair.diff !== null) {
    return `・違う画素 ${state.pair.diff.count.toLocaleString("ja-JP")}`;
  }

  return image.kind === "added" ? "・新規の画像" : "・削除された画像";
}
