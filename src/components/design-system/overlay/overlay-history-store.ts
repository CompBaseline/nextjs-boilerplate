/** 履歴の 1 件に付ける名札の置き場所。 */
const TAG_KEY = "overlayHistory";
/** 手前の画面が替わった組を、読み込み直しても覚えておく置き場所。 */
const RETIRED_KEY = "overlayHistoryRetired";

/**
 * 履歴の 1 件に付ける名札。
 *
 * @remarks
 * 面のために積んだ 1 件と、その手前の 1 件は同じ `pair` を持ちます。`step` は手前が 0 で、
 * 積んだ側が 1 以上です。`isRewritten` は、画面を変えずに URL を書き換えた印です。
 */
type Tag = { readonly pair: string; readonly step: number; readonly isRewritten?: boolean };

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
  /** 戻る操作の通知を受け取り始める。何度呼んでも登録は 1 回で、文書が終わるまで外さない。 */
  listen: () => void;
  /** 面が開いたと知らせる。 */
  show: (surface: Surface) => void;
  /** 面が閉じたか、無くなったと知らせる。 */
  hide: (surface: Surface) => void;
  /** 閉じるよう頼まれた面が、答えを出したと知らせる。閉じていなければ、断ったものとする。 */
  answer: (surface: Surface) => void;
  /**
   * 描き終えた画面を知らせる。前と違えば、開いている面をすべて閉じる。同じ画面でも、描き直すたびに呼ぶ。
   *
   * @remarks
   * 画面を区別できれば、どんな文字列でも構いません。画面の切り替えを待つことがあるなら、経路と検索条件を
   * `?` でつないで渡します（検索条件が空でも `?` を付けます）。違う形では、切り替わる前に戻ってきた面を、
   * 戻る操作で閉じられるよう合わせ直せません。
   */
  sync: (screen: string) => void;
  /**
   * 画面を変えずに、いまの 1 件の URL を書き換える。
   *
   * @remarks
   * 戻る操作で別の画面の 1 件へ着き、その画面がまだ描かれていない間は、何もしません。後から
   * 書き換えることもありません。
   */
  rewrite: (url: URL) => void;
  /** 開いている面をすべて閉じる。断れない。 */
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
    ? {
        pair: tag.pair,
        step: tag.step,
        isRewritten: "isRewritten" in tag && tag.isRewritten === true,
      }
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
 * URL から、画面の区別に使う文字列を作る。
 *
 * @param url - 見る URL
 * @returns 経路と検索条件
 */
function screenOf({ pathname, search }: Pick<URL, "pathname" | "search">): string {
  return `${pathname}?${new URLSearchParams(search).toString()}`;
}

/**
 * 手前の画面が替わった組を読む。
 *
 * @returns 組の名前。保管場所を使えなければ空
 */
function readRetired(): string[] {
  try {
    return window.sessionStorage.getItem(RETIRED_KEY)?.split(" ") ?? [];
  } catch {
    return [];
  }
}

/**
 * 手前の画面が替わった組を残す。
 *
 * @param pairs - 組の名前
 */
function writeRetired(pairs: ReadonlySet<string>): void {
  try {
    window.sessionStorage.setItem(RETIRED_KEY, [...pairs].join(" "));
  } catch {
    // 保管場所を使えない設定では、この文書の間だけ覚える。
  }
}

/**
 * 面と履歴を合わせる持ち主を作る。
 *
 * @remarks
 * 面が開くと 1 件だけ積み、閉じても戻しません。次に開くときは、その上に居れば使い回します。
 *
 * **画面が変わらない、同じ組の中の `popstate` は、ルーターへ渡しません。** 渡すと、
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
  /** 進めすぎた分を戻している組。戻り着いたら消す。 */
  let undoing: string | null = null;
  /** 描き終えた画面で書き換えた、最後の URL と、書き換える前と後の画面の文字列。 */
  let rewritten: { screens: ReadonlySet<string>; to: string } | null = null;
  /** 描き終えた画面とは別の画面の 1 件へ着き、まだ描かれていないか。 */
  let isAway = false;
  let isScheduled = false;
  let isListening = false;
  let retired = new Set<string>();

  /**
   * いま居る 1 件として覚える。
   *
   * @param tag - そこに付いている名札。付いていなければ `null`
   */
  const settleAt = (tag: Tag | null) => {
    place = tag && { ...tag, href: window.location.href, length: window.history.length };
  };

  /**
   * いまの 1 件に名札を付けて、そこに居るものとして覚える。
   *
   * @param tag - 付ける名札。`null` なら外す
   */
  const stamp = (tag: Tag | null) => {
    window.history.replaceState(stateWith(tag), "");
    settleAt(tag);
  };

  /** 開いている面があるのに積んだ 1 件の上に居なければ、進めて戻すか、新しく積む。 */
  function settle() {
    surfaces = [...surfaces, ...[...arrivals].sort((a, b) => a.depth - b.depth)];
    arrivals = [];

    if (asking !== null || advancing !== null || undoing !== null) {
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

  /**
   * いま居る 1 件が、描き終えた画面のものかを見る。
   *
   * @returns 画面の下で URL を書き換えていれば、書き換える前と後のどちらでも真
   */
  function isOnScreen(): boolean {
    const landed = screenOf(window.location);

    return landed === screen || rewritten?.screens.has(landed) === true;
  }

  /**
   * 同じ組の別の 1 件へ着いたとき、画面は替わらないので、書き換えた URL に合わせる。
   *
   * @param from - 離れた 1 件
   * @param to - 着いた 1 件
   */
  function carryUrl(from: Place, to: Tag) {
    // 読み込み直した後など、この画面ではまだ書き換えていなければ、離れた 1 件の印を頼りに写す。
    const marked = from.isRewritten === true ? from.href : null;
    const href = rewritten === null || isAway ? marked : rewritten.to;

    if (href === null || href === window.location.href) {
      return;
    }

    const tag = { ...to, isRewritten: true };
    window.history.replaceState(stateWith(tag), "", href);
    settleAt(tag);
  }

  /** 同じ描画で起きた開閉がそろってから、1 度だけ履歴を合わせる。 */
  function schedule() {
    if (isScheduled) {
      return;
    }

    isScheduled = true;
    queueMicrotask(() => {
      isScheduled = false;
      settle();
    });
  }

  /**
   * 進めすぎた分を戻し終えたかを見て、終わっていれば、着いた先に居るものとする。
   *
   * @param event - 届いた通知
   * @param tag - 着いた 1 件の名札
   */
  function finishUndoing(event: PopStateEvent, tag: Tag | null) {
    // 同じ組の名札が残っていれば、手前は置き換わらず、新しい画面はその上に積まれている。そこへ進み直す。
    if (tag?.pair === undoing) {
      event.stopImmediatePropagation();
      window.history.go(1);
      return;
    }

    undoing = null;
    settleAt(tag);
    schedule();
    isAway = !isOnScreen();

    // ほかの移動が割り込むと、別の画面へ着く。そのときはルーターに画面を合わせてもらう。
    if (!isAway) {
      event.stopImmediatePropagation();
    }
  }

  /**
   * 着いた 1 件を見て、面に閉じるよう頼むか、前の画面まで戻すか、ルーターへ任せるかを決める。
   *
   * @param event - 届いた通知
   */
  function handlePopState(event: PopStateEvent) {
    const tag = readTag();
    const from = place;

    if (undoing !== null) {
      finishUndoing(event, tag);
      return;
    }

    if (tag !== null && tag.step > 0 && stray?.pair === tag.pair) {
      const back = stray.distance;
      stray = null;
      undoing = tag.pair;
      event.stopImmediatePropagation();
      window.history.go(-back);
      return;
    }

    const isBack = advancing === null;
    advancing = null;

    // 手前の画面が替わった組。積んだ側から戻っても同じ画面へは着かないので、ただの 1 件に戻す。
    if (tag !== null && retired.has(tag.pair)) {
      stamp(null);
      isAway = !isOnScreen();
      return;
    }

    settleAt(tag);

    if (tag === null || from === null || tag.pair !== from.pair) {
      isAway = !isOnScreen();

      // 画面が替わらないうちに離れた先から戻ると、開いた面が、積んだ 1 件の上に居ないことがある。
      if (!isAway) {
        schedule();
      }

      return;
    }

    event.stopImmediatePropagation();

    carryUrl(from, tag);

    // 番号が同じになるのは、積まれたことに気づけなかったときだけである。戻ったものとして扱う。
    if (tag.step > from.step || !isBack) {
      schedule();
      return;
    }

    const top = surfaces.at(-1);

    if (top === undefined) {
      // 何も開いていないので、利用者が戻りたいのは前の画面である。タブの先頭より手前を指すと 1 件も
      // 動かないので、まず手前の 1 件まで戻し、そこからもう 1 件戻す。
      window.history.go(-Math.max(tag.step, 1));
      return;
    }

    owed = Math.max(from.step - tag.step, 1);
    asking = top;
    top.ask();
  }

  /** いまの 1 件の名札から、居る場所を覚え直す。 */
  function restore() {
    settleAt(readTag());
  }

  /** 開いている面を、手前のものから順にすべて閉じる。 */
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

    const isMoved = window.location.href !== place.href;

    // 断られて進む前か、進みを待つ間に URL が変わると、進む先が残っているか分からない。進みは待たず、
    // いま居る所から合わせ直す。
    if (isMoved && (advancing !== null || owed > 0)) {
      advancing = null;
      owed = 0;
      settleAt(null);
      schedule();
      return;
    }

    const isPushed = isMoved && window.history.length > place.length;
    // 積まれた 1 件の URL は、書き換える前のものであることがある。印は引き継がない。
    stamp({
      pair: place.pair,
      step: isPushed ? place.step + 1 : place.step,
      isRewritten: !isPushed && place.isRewritten,
    });
  }

  return {
    listen() {
      if (isListening) {
        return;
      }

      isListening = true;
      retired = new Set(readRetired());
      // 画面の変化を知らせる側は遅れて動き始める。それまでに移った分も、変化として数える。
      screen ??= screenOf(window.location);
      restore();
      window.addEventListener("popstate", handlePopState, { capture: true });
      window.addEventListener("pageshow", restore);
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
        isAway = isAway && !isOnScreen();
        repair();
        return;
      }

      screen = next;
      const tag = readTag();

      // 履歴の移動は名札を残し、ルーターの移動は消す。手前に居る間に後者が起きると、積んだ 1 件の
      // 手前は別の画面に替わる。
      if (tag === null && place?.step === 0) {
        retired.add(place.pair);
        writeRetired(retired);
        stray = advancing === null ? stray : { pair: advancing, distance };
      }

      advancing = null;
      rewritten = null;
      isAway = false;
      settleAt(tag);
      dismissAll();
    },
    rewrite(url) {
      // ここで書くと、着いた先の画面の URL が変わる。
      if (isAway) {
        return;
      }

      const tag = readTag();

      rewritten = {
        screens: new Set([...(rewritten?.screens ?? []), screenOf(window.location), screenOf(url)]),
        to: url.href,
      };

      if (tag === null) {
        // 覚えている URL は変えない。変えると、描き直しで 1 件積まれたことに気づけなくなる。
        place = place && { ...place, isRewritten: true };
        // state に `null` を渡すとルーターへ伝わり、応答を待っている移動が取り消される。
        window.history.replaceState(window.history.state, "", url);
        return;
      }

      const marked = { ...tag, isRewritten: true };
      window.history.replaceState(stateWith(marked), "", url);
      settleAt(marked);
    },
    dismissAll,
  };
}

/** アプリで 1 つだけ使う持ち主。履歴はタブに 1 本しか無い。 */
export const overlayHistoryStore = createOverlayHistoryStore();
