"use client";

import {
  type ComponentProps,
  createContext,
  type MouseEvent,
  type UIEvent,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";

import { assignRef } from "@/components/assign-ref";
import { cn } from "@/components/cn";
import { ArrowDownIcon } from "@/components/icon";
import { isUnfocused, usePersonalFocus } from "@/components/personal-layer";
import { useIsInBrowser } from "@/components/use-is-in-browser";

import { Button } from "../../action/button/button";
import { BUTTON_SIZE, BUTTON_VARIANT } from "../../action/button/button.definition";

/** 末尾から何 px までを「末尾にいる」とみなすか。 */
const DEFAULT_SCROLL_EDGE_THRESHOLD = 8;

/** scroll 位置の比較で無視する誤差。小数の scrollTop が上方向の操作に化けるのを防ぐ。 */
const SCROLL_POSITION_EPSILON = 0.5;

/** 上に足されたときに位置を合わせる項目の印。 */
const ANCHOR_SELECTOR = "[data-scroll-anchor]";

/** 読んでいる項目と、枠の上端からの距離。 */
type ReadingPlace = {
  readonly first: Element;
  readonly element: Element;
  readonly offset: number;
};

/**
 * いま読んでいる項目を測る。
 *
 * @param viewport - スクロールする枠
 * @param content - 項目を並べる領域
 * @returns 枠の上端より下に見えている最初の項目。印の付いた項目が見えていなければ null
 */
function measureReadingPlace(viewport: HTMLElement, content: HTMLElement): ReadingPlace | null {
  const anchors = [...content.querySelectorAll(ANCHOR_SELECTOR)];
  const top = viewport.getBoundingClientRect().top;
  const element = anchors.find((anchor) => anchor.getBoundingClientRect().bottom > top);
  const first = anchors.at(0);

  if (element === undefined || first === undefined) {
    return null;
  }

  return { first, element, offset: element.getBoundingClientRect().top - top };
}

/**
 * 最初に末尾を映す CSS の指定を、ブラウザーが持つかを判定する。
 *
 * @remarks
 * 持つブラウザーは、動かされるまで、寸法が変わっても末尾を映し続ける。末尾にいなければ、動かされた後である。
 *
 * @param viewport - スクロールする枠
 * @returns 持っていれば true
 */
function canStartAtEnd(viewport: HTMLElement): boolean {
  return "scrollInitialTarget" in viewport.style;
}

type MessageScrollerContextValue = {
  atEnd: boolean;
  /** サーバーが描いた HTML から引き継いだ枠を知らせる。 */
  handOverViewport: (element: HTMLElement) => void;
  scrollToEnd: (behavior?: ScrollBehavior) => void;
  setButtonElement: (element: HTMLElement | null) => void;
  setContentElement: (element: HTMLElement | null) => void;
  setViewportElement: (element: HTMLElement | null) => void;
  syncAfterScroll: (viewport: HTMLElement) => void;
};

const MessageScrollerContext = createContext<MessageScrollerContextValue | null>(null);

/**
 * 最も近い {@link MessageScroller} が配る context を読む。
 *
 * @param part - 例外の文面に出す、呼び出し元の component 名
 * @returns 末尾にいるかどうかと、位置を合わせる操作
 * @throws {@link MessageScroller} の外で呼ばれたとき
 */
function useMessageScrollerContext(part: string): MessageScrollerContextValue {
  const context = useContext(MessageScrollerContext);

  if (context === null) {
    throw new Error(`${part} は MessageScroller の中で使ってください。`);
  }

  return context;
}

/** {@link MessageScroller} の props。 */
export type MessageScrollerProps = ComponentProps<"div"> & {
  /**
   * 末尾にいる間、内容が増えたら末尾へ追従するか。
   *
   * @defaultValue true
   */
  autoFollow?: boolean;
  /**
   * 末尾から何 px までを「末尾にいる」とみなすか。
   *
   * @defaultValue 8
   */
  scrollEdgeThreshold?: number;
};

/**
 * 増え続ける一覧の scroll 位置を扱う client island の root。
 *
 * @remarks
 * 末尾にいる間だけ新着へ追従し、利用者が上へ動かしたら追従をやめる。scroll 位置の観測と
 * 要素の寸法変化の検出に browser API を使うため hydration が必要な client island である。
 *
 * 追従を外す条件は「利用者が上へ動かしたこと」だけである。内容が増えて末尾から離れた状態も
 * 見かけ上は同じだが、それで追従を外すと新着のたびに追従が止まる。
 *
 * 上に足されたときは、末尾にいても追従せず、読んでいた項目の位置を保つ。項目に
 * `data-scroll-anchor` を付けたときだけ働く。
 *
 * 一覧の中身・取得・並び順は持たない。1 件ぶんの表示は `Message` や `Bubble` を子として組む。
 * 局所スクロールだけが必要で追従が要らない場合は、client runtime を持たない `ScrollArea` を使う。
 *
 * 高さは持たないため、`max-h-*` や `h-*` を `className` で与える。与えない場合は内容が伸びる
 * だけでスクロールしない。
 *
 * @example
 * ```tsx
 * <MessageScroller className="h-96">
 *   <MessageScrollerViewport aria-label="やり取り">
 *     <MessageScrollerContent>{items}</MessageScrollerContent>
 *   </MessageScrollerViewport>
 *   <MessageScrollerButton />
 * </MessageScroller>
 * ```
 *
 * @see Storybook `Container/MessageScroller`
 */
export function MessageScroller({
  autoFollow = true,
  className,
  scrollEdgeThreshold = DEFAULT_SCROLL_EDGE_THRESHOLD,
  ...props
}: MessageScrollerProps) {
  const [viewportElement, setViewportElement] = useState<HTMLElement | null>(null);
  const [contentElement, setContentElement] = useState<HTMLElement | null>(null);
  // 要素が付くまで scroll 位置は測れない。初期表示は末尾を映すため、その間も末尾にいるものとして
  // 扱う。false から始めると、末尾へ戻す操作が一瞬現れる。
  const [atEnd, setAtEnd] = useState(true);
  const handedOverRef = useRef<HTMLElement | null>(null);
  const followingRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const returningRef = useRef(false);
  const placeRef = useRef<ReadingPlace | null>(null);
  const buttonRef = useRef<HTMLElement | null>(null);
  const { runWhenShown, readFocused } = usePersonalFocus();

  const handOverViewport = useCallback((element: HTMLElement) => {
    handedOverRef.current = element;
  }, []);

  const setButtonElement = useCallback((element: HTMLElement | null) => {
    buttonRef.current = element;
  }, []);

  /**
   * 末尾にいるかを反映する。操作が focus を持ったまま消えるときは、先に focus を枠へ移す。
   *
   * @param viewport - スクロールする枠
   * @param next - 末尾にいるものとして扱うか
   */
  const showAtEnd = useCallback(
    (viewport: HTMLElement, next: boolean) => {
      const button = buttonRef.current;

      if (next && button !== null && readFocused() === button) {
        runWhenShown((isDelayed) => {
          if (isDelayed && !isUnfocused(document.activeElement)) return;

          viewport.focus({ preventScroll: true });
        });
      }

      setAtEnd(next);
    },
    [readFocused, runWhenShown],
  );

  const isAtEdge = useCallback(
    (viewport: HTMLElement) =>
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= scrollEdgeThreshold,
    [scrollEdgeThreshold],
  );

  /**
   * 読んでいる項目と、その位置を覚える。
   *
   * @param viewport - スクロールする枠
   */
  const rememberPlace = useCallback(
    (viewport: HTMLElement) => {
      placeRef.current = contentElement && measureReadingPlace(viewport, contentElement);
    },
    [contentElement],
  );

  const scrollToEnd = useCallback(
    /* istanbul ignore next -- 呼び出し元は器の中の 2 箇所だけで、どちらも値を渡す。context は
       外へ出していないため、引数を省いた呼び出しが起こる経路が無い。 */
    (behavior: ScrollBehavior = "auto") => {
      if (!viewportElement) {
        return;
      }

      followingRef.current = true;
      viewportElement.scrollTo({ behavior, top: viewportElement.scrollHeight });
      lastScrollTopRef.current = viewportElement.scrollTop;
      returningRef.current = !isAtEdge(viewportElement);
      rememberPlace(viewportElement);
      showAtEnd(viewportElement, true);
    },
    [isAtEdge, rememberPlace, showAtEnd, viewportElement],
  );

  /**
   * 末尾へ向かう途中という扱いを終え、いまの位置で判定し直す。
   *
   * @param viewport - スクロールする枠
   */
  const settleScroll = useCallback(
    (viewport: HTMLElement) => {
      returningRef.current = false;
      showAtEnd(viewport, isAtEdge(viewport));
    },
    [isAtEdge, showAtEnd],
  );

  const syncAfterScroll = useCallback(
    (viewport: HTMLElement) => {
      rememberPlace(viewport);

      const moved = viewport.scrollTop - lastScrollTopRef.current;
      const scrolledUp = moved < -SCROLL_POSITION_EPSILON;
      const scrolledDown = moved > SCROLL_POSITION_EPSILON;

      lastScrollTopRef.current = viewport.scrollTop;

      const nextAtEnd = isAtEdge(viewport);

      // 枠の拡大や内容の減少で位置が詰められたときも、上へ動いて末尾に着く。位置を合わせた後は、
      // 動かないまま末尾で通知が届く。どちらも追従は変えない。
      if (nextAtEnd ? scrolledDown : scrolledUp) {
        followingRef.current = nextAtEnd;
      }

      if (nextAtEnd || scrolledUp) {
        returningRef.current = false;
      }

      showAtEnd(viewport, nextAtEnd || returningRef.current);
    },
    [isAtEdge, rememberPlace, showAtEnd],
  );

  /**
   * 枠が付いたときの位置を決める。末尾を映し、先に利用者が動かしていれば、その位置から始める。
   *
   * @param viewport - スクロールする枠
   */
  const startReading = useEffectEvent((viewport: HTMLElement) => {
    const isHandedOver = handedOverRef.current === viewport;
    const isMovedEarly = isHandedOver && canStartAtEnd(viewport) && !isAtEdge(viewport);

    handedOverRef.current = null;
    followingRef.current = !isMovedEarly;
    returningRef.current = false;

    if (!isMovedEarly) {
      viewport.scrollTo({ behavior: "auto", top: viewport.scrollHeight });
    }

    lastScrollTopRef.current = viewport.scrollTop;
  });

  useEffect(() => {
    if (viewportElement) {
      startReading(viewportElement);
    }
  }, [viewportElement]);

  useEffect(() => {
    if (!viewportElement) {
      return;
    }

    /** 途中で止まったときも、止まった位置で操作の有無を決める。 */
    const settle = () => settleScroll(viewportElement);

    viewportElement.addEventListener("scrollend", settle);

    return () => {
      viewportElement.removeEventListener("scrollend", settle);
    };
  }, [settleScroll, viewportElement]);

  useEffect(() => {
    if (!contentElement || !viewportElement) {
      return;
    }

    /** 上に足されていれば、読んでいた項目を元の位置へ戻す。末尾へ向かう途中なら、増えた後の末尾へ移す。 */
    const keepReadingPlace = () => {
      const held = placeRef.current;
      const isPrepended =
        held !== null &&
        contentElement.contains(held.first) &&
        contentElement.contains(held.element) &&
        contentElement.querySelector(ANCHOR_SELECTOR) !== held.first;

      if (isPrepended) {
        if (returningRef.current) {
          viewportElement.scrollTop = viewportElement.scrollHeight;
        } else {
          const offset =
            held.element.getBoundingClientRect().top - viewportElement.getBoundingClientRect().top;

          viewportElement.scrollTop += offset - held.offset;
          followingRef.current = followingRef.current && isAtEdge(viewportElement);
        }

        lastScrollTopRef.current = viewportElement.scrollTop;
        settleScroll(viewportElement);
      }

      rememberPlace(viewportElement);
    };

    rememberPlace(viewportElement);

    // 寸法や scroll の通知を待つと、足された後に利用者が動かした分まで、足された分として戻してしまう。
    const observer = new MutationObserver(keepReadingPlace);

    observer.observe(contentElement, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
    };
  }, [contentElement, isAtEdge, rememberPlace, settleScroll, viewportElement]);

  useEffect(() => {
    if (!contentElement || typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => {
      if (viewportElement) {
        rememberPlace(viewportElement);
      }

      if (autoFollow && followingRef.current) {
        scrollToEnd("auto");
        return;
      }

      if (viewportElement) {
        if (returningRef.current && "onscrollend" in viewportElement) {
          return;
        }

        // 止まったことを知らせないブラウザーでは、途中の扱いを続けると操作が出ないまま残る。
        settleScroll(viewportElement);
      }
    });

    observer.observe(contentElement);

    if (viewportElement) {
      observer.observe(viewportElement);
    }

    return () => {
      observer.disconnect();
    };
  }, [autoFollow, contentElement, rememberPlace, scrollToEnd, settleScroll, viewportElement]);

  const context = useMemo<MessageScrollerContextValue>(
    () => ({
      atEnd,
      handOverViewport,
      scrollToEnd,
      setButtonElement,
      setContentElement,
      setViewportElement,
      syncAfterScroll,
    }),
    [atEnd, handOverViewport, scrollToEnd, setButtonElement, syncAfterScroll],
  );

  return (
    <MessageScrollerContext.Provider value={context}>
      <div
        className={cn(
          "relative flex min-h-0 flex-col overflow-hidden has-[>section:focus-visible]:outline-2 has-[>section:focus-visible]:outline-offset-2 has-[>section:focus-visible]:outline-active",
          className,
        )}
        data-at-end={atEnd}
        data-slot="message-scroller"
        {...props}
      />
    </MessageScrollerContext.Provider>
  );
}

/**
 * 実際にスクロールする枠。
 *
 * @remarks
 * `tabIndex` は `0` で、外すと keyboard だけでは到達できなくなる。`region` として公開する。**アクセシブルな名前は呼び出し元が必ず与える**。名前が
 * ないと landmark にならず、focus したときに何の領域へ入ったのか判らない。
 *
 * **{@link MessageScroller} の直接の子に置く。** focus の線はそちらが描くため、間に要素を挟むと
 * 線が出ない。
 *
 * @see Storybook `Container/MessageScroller`
 */
export function MessageScrollerViewport({
  children,
  className,
  onScroll,
  ref,
  ...props
}: ComponentProps<"section">) {
  const { handOverViewport, setViewportElement, syncAfterScroll } =
    useMessageScrollerContext("MessageScrollerViewport");
  // 隠れて戻ったときも要素は付き直す。引き継いだと知らせるのは、最初の 1 回だけにする。
  const isHandedOverRef = useRef(!useIsInBrowser());

  const handleScroll = useCallback(
    (event: UIEvent<HTMLElement>) => {
      syncAfterScroll(event.currentTarget);
      onScroll?.(event);
    },
    [onScroll, syncAfterScroll],
  );

  const attachRef = useCallback(
    (element: HTMLElement) => {
      if (isHandedOverRef.current) {
        isHandedOverRef.current = false;
        handOverViewport(element);
      }

      setViewportElement(element);
      const release = assignRef(ref, element);

      return () => {
        setViewportElement(null);
        release();
      };
    },
    [handOverViewport, ref, setViewportElement],
  );

  return (
    <section
      className={cn(
        "min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain focus-visible:outline-hidden",
        className,
      )}
      data-slot="message-scroller-viewport"
      onScroll={handleScroll}
      ref={attachRef}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: スクロール可能な領域は非対話でも focus 可能にする必要がある。外すと keyboard だけではスクロールできず WCAG 2.1.1 に反する
      tabIndex={0}
      {...props}
    >
      {children}
      <div
        className="[scroll-initial-target:nearest]"
        data-slot="message-scroller-initial-target"
      />
    </section>
  );
}

/**
 * 中身を縦に並べる領域。
 *
 * @remarks
 * 足した項目は読み上げない。読み上げる分は {@link MessageScrollerLog} に入れる。
 *
 * @see Storybook `Container/MessageScroller`
 */
export function MessageScrollerContent({ className, ref, ...props }: ComponentProps<"div">) {
  const { setContentElement } = useMessageScrollerContext("MessageScrollerContent");

  const attachRef = useCallback(
    (element: HTMLDivElement) => {
      setContentElement(element);
      const release = assignRef(ref, element);

      return () => {
        setContentElement(null);
        release();
      };
    },
    [ref, setContentElement],
  );

  return (
    <div
      className={cn("flex flex-col gap-4", className)}
      data-slot="message-scroller-content"
      ref={attachRef}
      {...props}
    />
  );
}

/**
 * 足した項目を読み上げる枠。{@link MessageScrollerContent} の中に置く。
 *
 * @remarks
 * 前からある分や上に足す分は、この枠の外に置く。中に入れると、足したときに新着として読み上げられる。
 *
 * **1 件も無い間も置き続ける。** 最初の 1 件と同時に置くと、その 1 件が読み上げられないことがある。
 *
 * 伝えるのは追加だけで、変更と削除は伝えない。
 *
 * @see Storybook `Container/MessageScroller`
 */
export function MessageScrollerLog({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      aria-relevant="additions"
      className={cn("flex flex-col gap-4", className)}
      data-slot="message-scroller-log"
      role="log"
      {...props}
    />
  );
}

/** {@link MessageScrollerButton} の props。 */
export type MessageScrollerButtonProps = ComponentProps<typeof Button> & {
  /**
   * scroll の動き方。
   *
   * @defaultValue "smooth"
   */
  behavior?: ScrollBehavior;
};

/**
 * 末尾にいる間は render しない、末尾へ戻すための操作。
 *
 * @remarks
 * 見えないまま focus だけ残ると、keyboard 利用者が行き先の判らない操作へ到達してしまう。
 * focus を持ったまま消えるときは、focus を {@link MessageScrollerViewport} へ移す。
 *
 * 既定では下向きの装飾アイコンと読み上げ用の文言だけを持つ。文言を変える場合は `children` に
 * 渡す。
 *
 * @see Storybook `Container/MessageScroller`
 */
export function MessageScrollerButton({
  behavior = "smooth",
  children,
  className,
  onClick,
  ref,
  ...props
}: MessageScrollerButtonProps) {
  const { atEnd, scrollToEnd, setButtonElement } =
    useMessageScrollerContext("MessageScrollerButton");

  const handleClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      scrollToEnd(behavior);
      onClick?.(event);
    },
    [behavior, onClick, scrollToEnd],
  );

  const attachRef = useCallback(
    (element: HTMLButtonElement) => {
      setButtonElement(element);
      const release = assignRef(ref, element);

      return () => {
        setButtonElement(null);
        release();
      };
    },
    [ref, setButtonElement],
  );

  if (atEnd) {
    return null;
  }

  return (
    <Button
      className={cn("absolute bottom-4 left-1/2 -translate-x-1/2", className)}
      data-slot="message-scroller-button"
      onClick={handleClick}
      ref={attachRef}
      size={BUTTON_SIZE.SMALL}
      variant={BUTTON_VARIANT.OUTLINE}
      {...props}
    >
      {children ?? (
        <>
          <ArrowDownIcon aria-hidden="true" />
          <span className="sr-only">最新へ移動</span>
        </>
      )}
    </Button>
  );
}
