"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { type ActionState, isRefusedForViewer } from "@/model/action-state";
import type {
  DiscardReason,
  PersonalDrawing,
  PersonalView,
  PersonalViews,
  ViewerGate,
  ViewerHearing,
  ViewerHearingHandle,
  ViewerQuestion,
} from "@/model/viewer";

import {
  isUnfocused,
  keepOpenedReadable,
  type PersonalFocus,
  PersonalFocusContext,
  PersonalLayer,
  registerPersonalFocus,
  usePersonalFocus,
} from "./personal-layer";

/** 人ごとの中身を見張る側。見張りが無ければ、中身は見せたままになる。 */
export type PersonalWatcher = {
  /** 区画が画面に出たか、中身を取り直したことを知らせる。 */
  readonly arrive: (id: string, drawing: PersonalDrawing, element: Element) => void;
  /** 区画が画面から外れたことを知らせる。 */
  readonly leave: (id: string) => void;
  /** 区画をいま見せてよいか。見せる直前に訊く。よければ、見せた物として数える。 */
  readonly reveal: (id: string) => boolean;
  /** 区画がいま見えているか。描画を待たずに、ログインの印を読み直して答える。 */
  readonly isShown: (id: string) => boolean;
  /** 区画を見ている人を、確かめ終えているか。見せる前から true になる。 */
  readonly isConfirmed: (id: string) => boolean;
  /** 区画の照会の行方を聞き始める。 */
  readonly hear: (id: string, hearing: ViewerHearing) => ViewerHearingHandle;
};

/** 囲んでいる区画の見え方。 */
export type PersonalVisibility = ViewerGate & {
  /** いま見えているか。描画の外で、動く直前に確かめるときに使う。 */
  readonly readIsShown: () => boolean;
  /** 見ている人を確かめ終えているか。届いた物を渡す前に確かめるときに使う。 */
  readonly readIsConfirmed: () => boolean;
};

/**
 * 描く物を、読んだ場所と同じ区画で囲む関数。
 *
 * @param content - 囲む物
 * @param onDiscard - 囲んだ物が捨てられたときの知らせ
 * @returns 囲んだ物
 */
export type PersonalEnclosure = (content: ReactNode, onDiscard: () => void) => ReactNode;

const VIEW_ATTRIBUTE = "data-personal";
const HIDING_CLASS =
  "data-[personal=hidden]:invisible! data-[personal=hidden]:**:invisible! data-personal:**:transition-none!";
const MODAL_SELECTOR = ["dialog", "alert-dialog", "sheet", "drawer"]
  .map((name) => `[data-slot="${name}-content"]`)
  .join();
const OPERATIONS = [
  "keydown",
  "keypress",
  "keyup",
  "beforeinput",
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "touchstart",
  "click",
  "focusin",
  "submit",
];
const SHOWN: PersonalView = { kind: "shown" };

/** 訊くだけで、答えを聞かない側。中身を隠すのも外すのも、囲んでいる区画が行う。 */
const UNHEARD: ViewerHearing = {
  onAsked: () => {},
  onConfirmed: () => {},
  onDropped: () => {},
};

/**
 * 見張りが無い場所で、訊かずに本人として答える。
 *
 * @param hearing - 照会の行方を聞く側
 * @returns 訊くとその場で答える口
 */
function confirmAtOnce({ onAsked, onConfirmed }: ViewerHearing): ViewerHearingHandle {
  /** 訊いたことと、本人だと確かめたことを、続けて知らせる。 */
  const confirm = () => {
    onAsked(0);
    onConfirmed(0);
  };

  return {
    ask: confirm,
    refuse: confirm,
    look: () => {},
    stop: () => {},
  };
}

const WatcherContext = createContext<PersonalWatcher>({
  arrive: () => {},
  leave: () => {},
  reveal: () => true,
  isShown: () => true,
  isConfirmed: () => true,
  hear: (_id, hearing) => confirmAtOnce(hearing),
});
const ViewsContext = createContext<PersonalViews>({ views: new Map(), reasons: new Set() });

const VisibilityContext = createContext<PersonalVisibility>({
  isShown: true,
  readIsShown: () => true,
  readIsConfirmed: () => true,
  hear: confirmAtOnce,
});

const EnclosureContext = createContext<PersonalEnclosure>((content) => content);

/** {@link PersonalWatch} の props。 */
export type PersonalWatchProps = {
  /** 見張る側。同じ物を渡し続ける。 */
  readonly watcher: PersonalWatcher;
  /** 見張る側が最後に知らせた見え方。 */
  readonly views: PersonalViews;
  readonly children: ReactNode;
};

/** 配下の {@link PersonalContent} を、見張る側とつなぐ。根に 1 つだけ置く。 */
export function PersonalWatch({ watcher, views, children }: PersonalWatchProps) {
  return (
    <WatcherContext value={watcher}>
      <ViewsContext value={views}>{children}</ViewsContext>
    </WatcherContext>
  );
}

/**
 * いまの画面で中身を捨てた理由を読む。
 *
 * @returns 捨てた理由。捨てた物が無ければ空
 */
export function useDiscardReasons(): ReadonlySet<DiscardReason> {
  return useContext(ViewsContext).reasons;
}

/**
 * 囲んでいる区画の見え方を読む。
 *
 * @returns 見え方。囲まれていない場所では、いつも見えている
 */
export function usePersonalVisibility(): PersonalVisibility {
  return useContext(VisibilityContext);
}

/**
 * 誰がログインしているかを理由に断られたとき、囲んでいる区画に、中身を見えなくしてから、いまの人を確かめさせる関数を読む。
 *
 * @remarks
 * 断られた理由は見ません。呼ぶ側が、断られた結果 1 つにつき 1 度だけ呼びます。区画の外では何も起きません。
 * 呼んだその場で、中身は見えていない扱いになります。見えているかで動きを変える側は、断られた結果を画面へ渡してから呼びます。
 * 返す関数は、同じ区画にいる間は替わりません。
 *
 * @returns 確かめさせる関数
 */
export function useViewerRecheck(): () => void {
  const { hear } = usePersonalVisibility();

  return useCallback(() => {
    const hearing = hear(UNHEARD);
    hearing.refuse();
    hearing.stop();
  }, [hear]);
}

/**
 * 誰がログインしているかを理由に断られたとき、画面に出ている区画のすべてに、中身を見えなくしてから、いまの人を確かめさせる関数を読む。
 *
 * @remarks
 * 誰が見ても同じ画面に置き、区画に囲まれていない操作が使います。区画の中の操作は {@link useViewerRecheck} を使います。
 * 呼ぶ側の中身は隠れません。断られた結果 1 つにつき 1 度だけ呼びます。
 *
 * @returns 確かめさせる関数
 */
export function useScreenRecheck(): () => void {
  const id = useId();
  const watcher = useContext(WatcherContext);

  return useCallback(() => {
    const hearing = watcher.hear(id, UNHEARD);
    hearing.refuse();
    hearing.stop();
  }, [id, watcher]);
}

/**
 * 届いた送信の結果が、誰がログインしているかを理由に断られたものなら、囲んでいる区画に、いまの人を確かめさせる。
 *
 * @remarks
 * 新しく届いた結果 1 つにつき 1 度だけ確かめさせます。`useActionState` が返す結果を、読み替えずに渡します。
 *
 * 最初に描いたときに既にあった結果では、確かめさせません。画面がつながる前に送って断られた後の画面は、
 * いまの人が開いたものだからです。
 *
 * @param state - `useActionState` が返す現在の結果
 */
export function useRefusedResultRecheck(state: ActionState<unknown>): void {
  const recheckViewer = useViewerRecheck();
  const seen = useRef(state);

  useEffect(() => {
    if (seen.current === state) return;
    seen.current = state;
    if (isRefusedForViewer(state)) recheckViewer();
  }, [recheckViewer, state]);
}

/**
 * 続けて送れる操作を、ログインの理由で断られた結果を受けるたびに、いまの人を確かめさせる形に包む。
 *
 * @remarks
 * 1 つの `useActionState` へ応答を待たずに続けて送れる画面が、`useActionState` に渡す前の操作を包みます。
 * まとめて届いた結果は最後の 1 件しか描かれないので、{@link useRefusedResultRecheck} では途中の結果を見落とします。
 *
 * 包んだ操作は画面の側の関数になるので、JavaScript が動く前の送信には使えません。
 *
 * @typeParam S - 操作が返す結果の型
 * @param action - 送る操作
 * @returns 結果を変えずに返す、包んだ操作
 */
export function useRecheckOnRefusal<S extends ActionState<unknown>>(
  action: (previous: S, formData: FormData) => Promise<S>,
): (previous: S, formData: FormData) => Promise<S> {
  const recheckViewer = useViewerRecheck();

  return useCallback(
    async (previous: S, formData: FormData) => {
      const result = await action(previous, formData);
      if (isRefusedForViewer(result)) recheckViewer();

      return result;
    },
    [action, recheckViewer],
  );
}

/**
 * 区画の外へ描く物を、いまの区画と一緒に隠し、一緒に捨てるための囲い方を読む。
 *
 * @returns 囲む関数。囲まれていない場所では、そのまま返す
 */
export function usePersonalEnclosure(): PersonalEnclosure {
  return useContext(EnclosureContext);
}

/**
 * 描き終えた後に在る要素だけを並べる。
 *
 * @param elements - 要素。まだ描いていなければ null
 * @returns 在る要素
 */
function existing(elements: readonly (HTMLElement | null)[]): readonly HTMLElement[] {
  return elements.filter((element) => element !== null);
}

/**
 * 見えなくした中身への操作を止める。ダイアログが開いたままなら、画面の全部で止める。
 *
 * @param elements - 見えなくした要素
 * @param layer - 中身が開いた層の描き先
 * @returns 止めるのをやめる関数
 */
function shut(elements: readonly HTMLElement[], layer: HTMLElement | null): () => void {
  /**
   * 見えなくした中身に向いた操作なら、届く前に止める。
   *
   * @param event - 起きた操作
   */
  const stop = (event: Event) => {
    const { target } = event;
    const isInside = target instanceof Node && elements.some((element) => element.contains(target));
    if (!isInside && !layer?.querySelector(MODAL_SELECTOR)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const options = { capture: true, passive: false };
  for (const type of OPERATIONS) window.addEventListener(type, stop, options);

  return () => {
    for (const type of OPERATIONS) window.removeEventListener(type, stop, options);
  };
}

/**
 * フォーカスが中にあれば、その要素を返す。
 *
 * @param elements - 調べる範囲
 * @returns フォーカスのある要素。範囲の外なら null
 */
function focusedWithin(elements: readonly HTMLElement[]): HTMLElement | null {
  const { activeElement } = document;

  return activeElement instanceof HTMLElement &&
    elements.some((element) => element.contains(activeElement))
    ? activeElement
    : null;
}

/**
 * 見え方に合わせて要素を隠し、戻すときはフォーカスも戻す。
 *
 * @remarks
 * **中身を描き直さずに隠します。** 打ちかけの文と、開いたままの層を残すためです。
 *
 * **見せる前には、いつも見張る側に訊きます。** 裏に残された画面では、隠した跡が要素に付かず、`views` も
 * 古いことがあるためです。断られたら隠したままにし、`views` が替わったときにもう一度訊きます。
 *
 * **預かった処理は、区画が外れたときと捨てたときに必ず捨てます。** 前の人の操作で預かったフォーカスの
 * 移動を、次の人の画面で行わないためです。外側の区画が預かっている分も、`waiting` が替わったことで捨てます。
 * 裏に残された画面から遅れて届いた分も、戻った後に行わないよう、預からずに捨てます。
 *
 * @param root - 中身を囲む要素
 * @param layer - 中身が開いた層の描き先
 * @param id - 区画
 * @param views - 見張る側が最後に知らせた見え方
 * @param watcher - 見張る側
 * @returns 中身に配る、フォーカスを読み、移す口と、中身が現れ直す前に呼ぶ関数
 */
function useHiding(
  root: { readonly current: HTMLElement | null },
  layer: HTMLElement | null,
  id: string,
  views: PersonalViews,
  watcher: PersonalWatcher,
): { readonly focus: PersonalFocus; readonly resume: () => void } {
  const focused = useRef<HTMLElement | null>(null);
  const reopen = useRef<(() => void) | null>(null);
  const gate = useRef<"open" | "closed" | "discarded" | "detached">("open");
  const waiting = useRef<(() => void)[]>([]);
  const { runWhenShown: runWhenOuterShown, readFocused: readOuterFocused } = usePersonalFocus();

  const runWhenShown = useCallback(
    (task: (isDelayed: boolean) => void) => {
      const issued = waiting.current;
      /**
       * 見えていれば行い、見えなければ預かる。捨てた後なら、何もしない。
       *
       * @param isDelayed - 外側の区画が預かった後か
       */
      const settle = (isDelayed: boolean) => {
        if (waiting.current !== issued) return;
        if (gate.current === "discarded" || gate.current === "detached") return;
        if (gate.current === "closed") issued.push(() => task(true));
        else task(isDelayed);
      };
      if (gate.current === "open") runWhenOuterShown(settle);
      else settle(false);
    },
    [runWhenOuterShown],
  );
  const readFocused = useCallback(() => {
    const element = readOuterFocused();

    return gate.current === "closed" && isUnfocused(element)
      ? (focused.current ?? element)
      : element;
  }, [readOuterFocused]);

  useLayoutEffect(
    () => () => {
      reopen.current?.();
      reopen.current = null;
      gate.current = "detached";
      waiting.current = [];
    },
    [],
  );
  const resume = useCallback(() => {
    if (gate.current === "detached") gate.current = "closed";
  }, []);

  useLayoutEffect(() => {
    const { kind } = views.views.get(id) ?? SHOWN;
    const elements = existing([root.current, layer]);
    if (kind === "hidden" || (kind !== "discarded" && !watcher.reveal(id))) {
      gate.current = "closed";
      if (reopen.current !== null) return;
      focused.current = focusedWithin(elements) ?? focused.current;
      for (const element of elements) element.setAttribute(VIEW_ATTRIBUTE, "hidden");
      const open = shut(elements, layer);
      reopen.current = () => {
        for (const element of elements) element.setAttribute(VIEW_ATTRIBUTE, "settling");
        open();
      };

      return;
    }

    reopen.current?.();
    reopen.current = null;
    if (kind !== "discarded" && isUnfocused(document.activeElement))
      focused.current?.focus({ preventScroll: true });
    focused.current = null;
    root.current?.getBoundingClientRect();
    for (const element of elements) element.removeAttribute(VIEW_ATTRIBUTE);

    if (kind === "discarded") {
      gate.current = "discarded";
      waiting.current = [];

      return;
    }

    gate.current = "open";
    for (const task of waiting.current.splice(0)) runWhenShown(task);
  }, [id, layer, root, runWhenShown, views, watcher]);

  const focus = useMemo(() => ({ runWhenShown, readFocused }), [readFocused, runWhenShown]);

  return { focus, resume };
}

/**
 * 並びの後ろにある中身より先に、現れたことを知らせる。何も描かない。
 *
 * @param props - 現れるたびに呼ぶ関数
 */
function AppearanceSignal({ onAppear }: { readonly onAppear: () => void }) {
  useLayoutEffect(() => onAppear(), [onAppear]);

  return null;
}

/** {@link PersonalContent} の props。 */
export type PersonalContentProps = ViewerQuestion & {
  /** 中身を描いたときの、ログインの印の組。 */
  readonly pair: string;
  /** サーバーで描くたびに替わる値。替わると、中身を取り直したと知らせる。 */
  readonly renderId?: string;
  /** 見ている人を確かめ終えるまで、見せずに始めるか。 */
  readonly startsHidden?: boolean;
  /** 中身を捨てたときの知らせ。 */
  readonly onDiscard?: () => void;
  readonly children: ReactNode;
};

/**
 * 問いごとに区画を作り直すための鍵を作る。
 *
 * @param question - 区画の問い
 * @returns 問いが同じなら同じになる文字列
 */
function keyOf({ viewer, viewedAs, attempt }: ViewerQuestion): string {
  return JSON.stringify([viewer, viewedAs, attempt]);
}

/**
 * 中身が開いた層の描き先を作る。
 *
 * @returns まだどこにも置いていない要素。サーバーで描くときは null
 */
function createLayer(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const layer = document.createElement("div");
  layer.className = HIDING_CLASS;

  return layer;
}

type PersonalRegionProps = PersonalContentProps & Pick<PersonalDrawing, "origin">;

/** 1 つの問いに答える区画。問いが替わったら作り直す。 */
function PersonalRegion({
  viewer,
  viewedAs,
  attempt,
  pair,
  renderId,
  origin,
  startsHidden,
  onDiscard,
  children,
}: PersonalRegionProps) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const outer = useContext(PersonalLayer);
  const [layer] = useState(createLayer);
  const watcher = useContext(WatcherContext);
  const personalViews = useContext(ViewsContext);
  const view = personalViews.views.get(id) ?? SHOWN;
  const outerVisibility = usePersonalVisibility();
  const {
    isShown: isOuterShown,
    readIsShown: readIsOuterShown,
    readIsConfirmed: readIsOuterConfirmed,
  } = outerVisibility;
  const drawnId = renderId ?? outerVisibility.renderId;
  const isShown = isOuterShown && view.kind === "shown";
  const readIsShown = useCallback(
    () => readIsOuterShown() && watcher.isShown(id),
    [id, readIsOuterShown, watcher],
  );
  const readIsConfirmed = useCallback(
    () => readIsOuterConfirmed() && watcher.isConfirmed(id),
    [id, readIsOuterConfirmed, watcher],
  );
  const hear = useCallback(
    (hearing: ViewerHearing) =>
      watcher.hear(id, {
        ...hearing,
        onConfirmed: (askId) =>
          readIsOuterConfirmed() ? hearing.onConfirmed(askId) : hearing.onDropped(askId),
      }),
    [id, readIsOuterConfirmed, watcher],
  );
  const visibility = useMemo(
    () => ({ isShown, readIsShown, readIsConfirmed, hear, renderId: drawnId }),
    [drawnId, hear, isShown, readIsConfirmed, readIsShown],
  );

  const encloseOuter = usePersonalEnclosure();
  const enclose = useCallback<PersonalEnclosure>(
    (enclosed, onEnclosedDiscard) =>
      encloseOuter(
        <PersonalCopy
          attempt={attempt}
          key={keyOf({ viewer, viewedAs, attempt })}
          onDiscard={onEnclosedDiscard}
          origin={id}
          pair={pair}
          viewedAs={viewedAs}
          viewer={viewer}
        >
          {enclosed}
        </PersonalCopy>,
        onEnclosedDiscard,
      ),
    [attempt, encloseOuter, id, pair, viewedAs, viewer],
  );

  useLayoutEffect(() => {
    const layers = existing([layer]);
    (outer ?? document.body).append(...layers);
    const stops = layers.map((placed) => keepOpenedReadable(placed));

    return () => {
      for (const stop of stops) stop();
      layer?.remove();
    };
  }, [layer, outer]);

  useLayoutEffect(() => {
    const drawing = {
      question: { viewer, viewedAs, attempt },
      pair,
      renderId,
      origin,
      startsHidden,
    };
    for (const element of existing([root.current])) watcher.arrive(id, drawing, element);

    return () => watcher.leave(id);
  }, [watcher, id, viewer, viewedAs, attempt, pair, renderId, origin, startsHidden]);

  const { focus, resume } = useHiding(root, layer, id, personalViews, watcher);

  useLayoutEffect(
    () => registerPersonalFocus(existing([root.current, layer]), focus),
    [focus, layer],
  );

  useEffect(() => {
    if (view.kind === "discarded") onDiscard?.();
  }, [onDiscard, view.kind]);

  const content = view.kind === "discarded" ? null : children;

  return (
    <div className={`contents ${HIDING_CLASS}`} data-slot="personal-content" ref={root}>
      <AppearanceSignal onAppear={resume} />
      <VisibilityContext value={visibility}>
        <EnclosureContext value={enclose}>
          <PersonalFocusContext value={focus}>
            <PersonalLayer value={layer}>{content}</PersonalLayer>
          </PersonalFocusContext>
        </EnclosureContext>
      </VisibilityContext>
    </div>
  );
}

/**
 * 区画の外へ描く写し。現れたときの見え方を、元の区画から引き継ぐ。
 *
 * @param props - 元の区画と、元の中身を描いたときの人と組、囲む写し
 */
function PersonalCopy(props: PersonalContentProps & { readonly origin: string }) {
  return <PersonalRegion {...props} />;
}

/**
 * 人ごとの中身を囲む。
 *
 * @remarks
 * 見ている人が替わったかもしれない間は、場所を保ったまま見えなくし、操作も止めます。同じ人なら
 * 打ちかけのまま戻し、違う人なら外します。だれが見ても同じ中身は囲みません。
 *
 * 区画の外へ描く物は {@link usePersonalEnclosure} で囲みます。
 *
 * @param props - 中身を描いたときの人と組、囲む中身
 * @see Storybook `Feedback/PersonalContent`
 */
export function PersonalContent(props: PersonalContentProps) {
  const question = keyOf(props);
  const [shown, setShown] = useState({ question, generation: 0 });
  if (shown.question !== question) setShown({ question, generation: shown.generation + 1 });

  return <PersonalRegion key={shown.generation} {...props} origin={null} />;
}
