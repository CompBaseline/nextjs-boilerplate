/** 履歴の 1 件に付ける名札の置き場所。 */
const TAG_KEY = "overlayHistory";

/**
 * 履歴の 1 件に付ける名札。
 *
 * @remarks
 * 面のために積んだ 1 件と、その手前の 1 件は同じ `pair` を持ちます。`step` は手前が 0 で、
 * 積んだ側が 1 以上です。
 */
type Tag = { readonly pair: string; readonly step: number };

/** いま居る 1 件。名札が消えたときに付け直せるよう、付けた時点の様子も持つ。 */
type Place = Tag & { readonly href: string; readonly length: number };

/** 履歴の側から見た、開いている面。 */
export type Surface = {
  /** 重なりの深さ。同じ描画で開いた親子を、親から順に並べるために使う。 */
  readonly depth: number;
  /** 閉じるよう頼む。断られることがある。 */
  readonly ask: () => void;
  /** 画面を離れたので閉じる。断れない。 */
  readonly dismiss: () => void;
};

/** 面の開閉と画面の変化を受け取り、履歴を合わせる口。 */
export type OverlayHistoryStore = {
  listen: () => () => void;
  show: (surface: Surface) => void;
  hide: (surface: Surface) => void;
  answer: (surface: Surface) => void;
  sync: (screen: string) => void;
  dismissAll: () => void;
};

/**
 * いまの 1 件に付いている名札を読む。
 *
 * @returns 名札。付いていないか読めなければ `null`
 */
function readTag(): Tag | null {
  const state: unknown = window.history.state;

  if (typeof state !== "object" || state === null || !(TAG_KEY in state)) {
    return null;
  }

  const tag: unknown = state[TAG_KEY];

  return typeof tag === "object" &&
    tag !== null &&
    "pair" in tag &&
    typeof tag.pair === "string" &&
    "step" in tag &&
    typeof tag.step === "number"
    ? { pair: tag.pair, step: tag.step }
    : null;
}

/**
 * 名札を付けた、履歴の state を作る。
 *
 * @param tag - 付ける名札。`null` なら外す
 * @returns ルーターの持ち分をそのまま残した state
 */
function stateWith(tag: Tag | null): unknown {
  return { ...window.history.state, [TAG_KEY]: tag ?? undefined };
}

/**
 * 面と履歴を合わせる持ち主を作る。
 *
 * @remarks
 * 面が開くと 1 件だけ積み、閉じても戻しません。次に開くときは、その上に居れば使い回します。
 *
 * **同じ組の中を行き来する `popstate` は、ルーターへ渡しません。** 画面は変わらないのに渡すと、
 * ルーターは応答を待っている移動を捨てて、いまの画面を復元します。
 *
 * @returns 開閉と画面の変化を受け取る口
 */
export function createOverlayHistoryStore(): OverlayHistoryStore {
  let surfaces: Surface[] = [];
  let arrivals: Surface[] = [];
  let place: Place | null = null;
  let screen: string | null = null;
  /** 閉じてよいか、答えを待っている面。 */
  let asking: Surface | null = null;
  /** 断られたときに進める件数。戻る操作を受けていなければ 0。 */
  let owed = 0;
  /** こちらから進めている組。届いたら消す。 */
  let advancing: string | null = null;
  /** 進めている間に画面が変わった組。届いたら、進めた分を戻す。 */
  let stray: { pair: string; distance: number } | null = null;
  let distance = 0;
  let undoing = false;
  let scheduled = false;
  let listeners = 0;
  const retired = new Set<string>();

  /** 名札を付けて、いま居る 1 件として覚える。 */
  const settleAt = (tag: Tag | null) => {
    place = tag && { ...tag, href: window.location.href, length: window.history.length };
  };
  const stamp = (tag: Tag | null) => {
    window.history.replaceState(stateWith(tag), "");
    settleAt(tag);
  };

  /** 開いている面があるのに積んだ 1 件の上に居なければ、進めて戻すか、新しく積む。 */
  function settle() {
    surfaces = [...surfaces, ...arrivals.toSorted((a, b) => a.depth - b.depth)];
    arrivals = [];

    if (asking !== null || advancing !== null || undoing) {
      return;
    }

    const steps = owed;
    owed = 0;

    if (surfaces.length === 0 || (place !== null && place.step > 0)) {
      return;
    }

    if (steps > 0 && place !== null) {
      advancing = place.pair;
      distance = steps;
      window.history.go(steps);
      return;
    }

    // `randomUUID` は安全でない接続（LAN の http など）に無い。
    const pair = crypto.getRandomValues(new Uint32Array(2)).join("-");
    stamp({ pair, step: 0 });
    window.history.pushState(stateWith({ pair, step: 1 }), "");
    settleAt({ pair, step: 1 });
  }

  function schedule() {
    if (scheduled) {
      return;
    }

    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      settle();
    });
  }

  function handlePopState(event: PopStateEvent) {
    const tag = readTag();
    const from = place;

    if (undoing) {
      undoing = false;
      event.stopImmediatePropagation();
      settleAt(tag);
      schedule();
      return;
    }

    if (tag !== null && tag.step > 0 && stray?.pair === tag.pair) {
      const back = stray.distance;
      stray = null;
      undoing = true;
      event.stopImmediatePropagation();
      window.history.go(-back);
      return;
    }

    advancing = null;

    // 手前の画面が替わった組。積んだ側から戻っても同じ画面へは着かないので、ただの 1 件に戻す。
    if (tag !== null && retired.has(tag.pair)) {
      stamp(null);
      return;
    }

    settleAt(tag);

    if (tag === null || from === null || tag.pair !== from.pair) {
      return;
    }

    event.stopImmediatePropagation();

    if (tag.step >= from.step) {
      schedule();
      return;
    }

    const top = surfaces.at(-1);

    if (top === undefined) {
      // 何も開いていないので、利用者が戻りたいのは前の画面である。
      window.history.go(-(tag.step + 1));
      return;
    }

    owed = from.step - tag.step;
    asking = top;
    top.ask();
  }

  function restore() {
    settleAt(readTag());
  }

  function dismissAll() {
    asking = null;
    owed = 0;

    for (const surface of [...surfaces, ...arrivals].reverse()) {
      surface.dismiss();
    }
  }

  /** 同じ画面のまま消えた名札を付け直す。取り直しは state を作り直すので、名札が消える。 */
  function repair() {
    if (place === null || readTag() !== null) {
      return;
    }

    const pushed = window.location.href !== place.href && window.history.length > place.length;
    stamp({ pair: place.pair, step: pushed ? place.step + 1 : place.step });
  }

  return {
    listen() {
      listeners += 1;

      if (listeners === 1) {
        restore();
        window.addEventListener("popstate", handlePopState, { capture: true });
        window.addEventListener("pageshow", restore);
      }

      return () => {
        listeners -= 1;

        if (listeners === 0) {
          window.removeEventListener("popstate", handlePopState, { capture: true });
          window.removeEventListener("pageshow", restore);
        }
      };
    },
    show(surface) {
      arrivals = [...arrivals, surface];
      schedule();
    },
    hide(surface) {
      surfaces = surfaces.filter((candidate) => candidate !== surface);
      arrivals = arrivals.filter((candidate) => candidate !== surface);

      if (asking === surface) {
        asking = null;
      }

      schedule();
    },
    answer(surface) {
      if (asking === surface) {
        asking = null;
        schedule();
      }
    },
    sync(next) {
      if (screen === null || screen === next) {
        screen = next;
        repair();
        return;
      }

      screen = next;
      const tag = readTag();

      // 履歴の移動は名札を残し、ルーターの移動は消す。手前に居る間に後者が起きると、積んだ 1 件の
      // 手前は別の画面に替わる。
      if (tag === null && place?.step === 0) {
        retired.add(place.pair);
        stray = advancing === null ? stray : { pair: advancing, distance };
      }

      advancing = null;
      settleAt(tag);
      dismissAll();
    },
    dismissAll,
  };
}

/** アプリで 1 つだけ使う持ち主。履歴はタブに 1 本しか無い。 */
export const overlayHistoryStore = createOverlayHistoryStore();
