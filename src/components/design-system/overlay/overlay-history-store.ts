/** 履歴の 1 件に付ける名札の置き場所。 */
const TAG_KEY = "overlayHistory";
/** 手前の画面が替わった組を、読み込み直しても覚えておく置き場所。 */
const RETIRED_KEY = "overlayHistoryRetired";
/** 組ごとの最後の URL を、読み込み直しても覚えておく置き場所。 */
const URLS_KEY = "overlayHistoryUrls";
/** URL を覚えておく組の数。古いものから捨てる。 */
const REMEMBERED_PAIRS = 50;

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
   * `rewrite` で書いた URL を、ルーターが後から知って伝えてきたときは、同じ画面とみなします。
   *
   * 画面を区別できれば、どんな文字列でも構いません。画面の切り替えを待つことがあるか、`rewrite` を使うなら、
   * 経路と検索条件を `?` でつないで渡します（検索条件が空でも `?` を付けます）。違う形では、切り替わる前に
   * 戻ってきた面を、戻る操作で閉じられるよう合わせ直せず、書いた URL を伝えられたときに面を閉じます。
   */
  sync: (screen: string) => void;
  /**
   * 画面を変えずに、いまの 1 件の URL を書き換える。
   *
   * @remarks
   * 面を開いたことのある画面では、同じ組のほかの 1 件へ着いたときにも、ここで書いた URL に直します。
   *
   * 戻る操作で別の画面の 1 件へ着き、その画面がまだ描かれていない間は、何もしません。後から
   * 書き換えることもありません。
   */
  rewrite: (url: URL) => void;
  /**
   * 描き終えて、いま見えている画面への URL かを見る。
   *
   * @remarks
   * 比べるのは `sync` で知らされた画面です。`rewrite` で書いた検索条件も、読み込み直した後や戻った後には
   * 画面の一部として知らされるので、違いを数えない条件の名前を渡します。
   */
  isCurrent: (url: URL, ignoredKeys?: readonly string[]) => boolean;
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
 * 組ごとの最後の URL を読む。
 *
 * @returns 組の名前から URL への対応。保管場所を使えなければ空
 */
function readUrls(): ReadonlyMap<string, string> {
  try {
    return new Map<string, string>(JSON.parse(window.sessionStorage.getItem(URLS_KEY) ?? "[]"));
  } catch {
    return new Map();
  }
}

/**
 * 組ごとの最後の URL を残す。
 *
 * @param urls - 組の名前から URL への対応
 */
function writeUrls(urls: ReadonlyMap<string, string>): void {
  try {
    window.sessionStorage.setItem(URLS_KEY, JSON.stringify([...urls]));
  } catch {
    // 前に残せた値だけが残ると、読み込み直した後に、古い URL へ戻してしまう。
    forgetUrls();
  }
}

/** 残してある、組ごとの最後の URL を捨てる。 */
function forgetUrls(): void {
  try {
    window.sessionStorage.removeItem(URLS_KEY);
  } catch {
    // 保管場所を使えない設定では、残っているものも読めない。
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
 * **組の 1 件へ着いたら、その組の最後の URL に直します。** ルーターは後から通知を受けて
 * `window.location` を読むので、画面も直した URL で復元します。描き直しのたびには直しません。
 * 直すとルーターが持つ URL と食い違ったままになり、Server Action のたびに履歴が 1 件増えます。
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
  /** 描き終えた画面で URL を書き換える前と後の、画面の文字列。 */
  let screens: ReadonlySet<string> = new Set();
  /** 描き終えた画面で最後に書いた URL。 */
  let latest: string | null = null;
  /** 組ごとの最後の URL。 */
  let urls: ReadonlyMap<string, string> = new Map();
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

  /**
   * 組の最後の URL を覚える。
   *
   * @param pair - 組の名前
   * @param href - 最後の URL
   */
  function remember(pair: string, href: string) {
    const others = [...urls].filter(([known]) => known !== pair);
    urls = new Map([...others, [pair, href] as const].slice(-REMEMBERED_PAIRS));
    writeUrls(urls);
  }

  /**
   * 組の最後の URL を忘れる。
   *
   * @param pair - 組の名前
   */
  function forget(pair: string) {
    urls = new Map([...urls].filter(([known]) => known !== pair));
    writeUrls(urls);
  }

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

    // 移った先がまだ描かれていなければ、最後に書いた URL は、前の画面のものである。
    if (!isAway) {
      remember(pair, isOnScreen() ? currentUrl() : window.location.href);
    }
  }

  /**
   * いま居る 1 件が、描き終えた画面のものかを見る。
   *
   * @returns 画面の下で URL を書き換えていれば、書き換える前と後のどちらでも真
   */
  function isOnScreen(): boolean {
    const landed = screenOf(window.location);

    return landed === screen || screens.has(landed);
  }

  /**
   * 描き終えた画面の、いまの URL を求める。
   *
   * @returns 最後に書いた URL。ルーターが古い URL へ戻していても、書いた方を返す。書いていないか、その後
   * `#` へ移っていれば、いま居る所の URL
   */
  function currentUrl(): string {
    return latest !== null && new URL(latest).hash === window.location.hash
      ? latest
      : window.location.href;
  }

  /**
   * 着いた 1 件に居るものとして覚え、その組の最後の URL に直す。
   *
   * @param tag - 着いた 1 件の名札。付いていなければ `null`
   */
  function arriveAt(tag: Tag | null) {
    settleAt(tag);
    const href = tag === null ? undefined : urls.get(tag.pair);

    if (href !== undefined && href !== window.location.href) {
      window.history.replaceState(window.history.state, "", href);
      settleAt(tag);
    }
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
    arriveAt(tag);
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

    arriveAt(tag);

    if (tag === null || tag.pair !== from?.pair) {
      latest = null;
      isAway = !isOnScreen();

      // 画面が替わらないうちに離れた先から戻ると、開いた面が、積んだ 1 件の上に居ないことがある。
      if (!isAway) {
        schedule();
      }

      return;
    }

    event.stopImmediatePropagation();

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
    stamp({ pair: place.pair, step: isPushed ? place.step + 1 : place.step });
  }

  /**
   * 描き終えたと知らされた画面が、画面の下で最後に書いた URL のものかを見る。
   *
   * @param next - 知らされた画面
   * @returns 最後に書いた URL が、いま居る所でもあり、知らされた画面でもあれば真
   */
  function isWritten(next: string): boolean {
    return (
      latest !== null && next === screenOf(new URL(latest)) && next === screenOf(window.location)
    );
  }

  /**
   * 知らされた画面が、画面の下で最後に書いた URL への、新しい移動かを見る。
   *
   * @remarks
   * 書いた URL をルーターが後から読み直しただけなら、名札は残る。ルーターの移動は名札を消す。
   *
   * @param next - 知らされた画面
   * @returns いまの画面と違い、組の名札も消えていれば真
   */
  function isRevisited(next: string): boolean {
    return screen !== null && screen !== next && place !== null && readTag() === null;
  }

  /**
   * 戻る・進むで着いた 1 件をルーターが取り直して、名札だけが消えていれば、付け直す。
   *
   * @remarks
   * 着いた後に別の画面へ移っても名札は消えます。URL と履歴の件数が着いたときのままなら、取り直しとみなします。
   */
  function repairArrival() {
    if (
      isAway &&
      place !== null &&
      readTag() === null &&
      window.location.href === place.href &&
      window.history.length === place.length
    ) {
      stamp({ pair: place.pair, step: place.step });
    }
  }

  /** 保存されたページが戻ってきたときに、居る場所と、離れていた間に変わった URL を読み直す。 */
  function handlePageShow() {
    urls = new Map([...urls, ...readUrls()]);
    arriveAt(readTag());
  }

  return {
    listen() {
      if (isListening) {
        return;
      }

      isListening = true;
      retired = new Set(readRetired());
      urls = readUrls();
      // 画面の変化を知らせる側は遅れて動き始める。それまでに移った分も、変化として数える。
      screen ??= screenOf(window.location);
      const tag = readTag();
      settleAt(tag);

      // 読み込み直した画面は、いまの URL で描かれる。前に覚えた URL より新しい。
      if (tag !== null) {
        remember(tag.pair, window.location.href);
      }

      window.addEventListener("popstate", handlePopState, { capture: true });
      window.addEventListener("pageshow", handlePageShow);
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
      if (screen === null || screen === next || isWritten(next)) {
        const isMoved = isRevisited(next);
        screen = next;
        isAway = isAway && !isOnScreen();
        repair();

        if (isMoved) {
          dismissAll();
        }

        return;
      }

      screen = next;
      repairArrival();
      const tag = readTag();

      // 履歴の移動は名札を残し、ルーターの移動は消す。手前に居る間に後者が起きると、積んだ 1 件の
      // 手前は別の画面に替わる。
      if (tag === null && place?.step === 0) {
        retired.add(place.pair);
        writeRetired(retired);
        forget(place.pair);
        stray = advancing === null ? stray : { pair: advancing, distance };
      }

      advancing = null;
      screens = new Set();
      latest = null;
      isAway = false;
      settleAt(tag);
      dismissAll();
    },
    rewrite(url) {
      if (isAway) {
        return;
      }

      const before = screenOf(window.location);
      const isShown = isOnScreen();
      const tag = readTag();
      // state に `null` を渡すとルーターへ伝わり、応答を待っている移動が取り消される。
      window.history.replaceState(window.history.state, "", url);

      // 移った先の画面は、描き終えたと知らせるより先に URL を書くことがある。覚えている居場所は移る前の
      // 画面のものなので、いまの 1 件に付いている名札の組にだけ付ける。
      if (!isShown) {
        if (tag !== null) {
          remember(tag.pair, url.href);
        }

        return;
      }

      latest = url.href;
      screens = new Set([...screens, before, screenOf(url)]);

      // 名札が消えている間は、覚えている居場所の URL を変えない。変えると、描き直しで 1 件積まれた
      // ことに気づけなくなる。
      if (tag !== null) {
        settleAt(tag);
      }

      if (place !== null) {
        remember(place.pair, url.href);
      }
    },
    isCurrent(url, ignoredKeys = []) {
      if (isAway || screen === null) {
        return false;
      }

      const [shown, wanted] = [new URL(screen, url), new URL(url)];

      for (const key of ignoredKeys) {
        shown.searchParams.delete(key);
        wanted.searchParams.delete(key);
      }

      return screenOf(shown) === screenOf(wanted);
    },
    dismissAll,
  };
}

/** アプリで 1 つだけ使う持ち主。履歴はタブに 1 本しか無い。 */
export const overlayHistoryStore = createOverlayHistoryStore();
