import type {
  DiscardReason,
  PersonalDrawing,
  ViewerAnswer,
  ViewerQuestion,
  ViewerReply,
} from "@/model/viewer";

/** 答えを待つ長さと、見えなくしたまま待つ長さ。 */
export const TURN_LIMIT_MS = 5000;

/** 訊けなかったとき、もう一度訊くまでの長さ。 */
export const TURN_RETRY_MS = 1000;

/** 区画の見え方。 */
export type RegionView =
  | { readonly kind: "shown" }
  /**
   * 見せてよいと決め、まだ見せていない。`until` を過ぎたら、その答えでは見せない。`remainingMs` は、
   * 見せずに戻すときに残っている時間。
   */
  | { readonly kind: "ready"; readonly until: number; readonly remainingMs: number }
  /** 見えなくしている。`remainingMs` を過ぎたら捨てる。 */
  | { readonly kind: "hidden"; readonly remainingMs: number }
  | { readonly kind: "discarded"; readonly reason: DiscardReason };

/** 人ごとの中身を出す区画。 */
type ViewerRegion = Omit<PersonalDrawing, "origin" | "startsHidden"> & {
  readonly id: string;
  /** いまの画面に出ているか。裏に残された画面の区画は false。 */
  readonly isOnScreen: boolean;
  /** これより後に送った照会の答えにだけ従う。 */
  readonly heedsAfter: number;
  /**
   * 要求が断られたために見えなくしたことがあるか。true の間は、断られても見えなくせず、訊くだけにする。
   * 印の組が替わるか、中身を取り直すか、画面が前に戻ると false に戻る。
   */
  readonly hasHiddenOnRefusal: boolean;
  readonly view: RegionView;
};

/** 答えを待っている照会。 */
export type ViewerAsk = {
  readonly id: number;
  readonly question: ViewerQuestion;
  readonly sentAt: number;
};

type Retry = { readonly question: ViewerQuestion; readonly at: number };

/** 区画の見え方と、照会の状態。 */
export type TurnState = {
  /** 最後に読んだログインの印の組。 */
  readonly pair: string;
  readonly now: number;
  readonly isFront: boolean;
  /** ページを離れているか。 */
  readonly isAway: boolean;
  readonly regions: readonly ViewerRegion[];
  /** 古い順に並ぶ。 */
  readonly waiting: readonly ViewerAsk[];
  readonly retries: readonly Retry[];
  /** これを過ぎたら、訊き直さない。 */
  readonly retryUntil: number;
  readonly lastAskId: number;
  /** 最後に要求が断られたときの `lastAskId`。本人だという答えは、これより後に送った照会の分だけに従う。 */
  readonly refusedAskId: number;
};

/** 画面で起きたこと。 */
export type TurnEvent =
  /** 区画が画面に出たか、中身を取り直した。問いが替わったら、別の `id` にする。 */
  | (PersonalDrawing & { readonly kind: "arrived"; readonly id: string })
  /** 区画が画面から外れた。 */
  | { readonly kind: "left"; readonly id: string }
  /** 区画が無くなった。 */
  | {
      readonly kind: "removed";
      readonly id: string;
      /** まだ送っていない照会。 */
      readonly unsentIds: readonly number[];
    }
  | { readonly kind: "focused" }
  /** 別の画面へ移った。 */
  | { readonly kind: "moved" }
  /** 区画に、見せる前に確かめる物が届いた。 */
  | { readonly kind: "delivered" }
  /** 誰がログインしているかを理由に、要求が断られた。 */
  | { readonly kind: "refused" }
  /** 区画を、これから見せる。 */
  | { readonly kind: "revealing"; readonly id: string }
  | { readonly kind: "went-back" }
  | { readonly kind: "came-front" }
  | { readonly kind: "page-left" }
  | { readonly kind: "page-returned" }
  | ({ readonly kind: "answered"; readonly askId: number } & ViewerReply)
  /** 組が替わったか、時間が過ぎた。 */
  | { readonly kind: "checked" };

/** 出来事が起きたときに読んだ、組と時刻。 */
export type TurnMoment = { readonly pair: string; readonly now: number };

/** 出来事の後の状態、新しく送る照会、従った答え。 */
export type TurnDecision = {
  readonly state: TurnState;
  readonly asks: readonly ViewerAsk[];
  /** 本人だという答えに従った照会。従っていなければ null。 */
  readonly confirmedId: number | null;
};

const ASKING: ReadonlySet<TurnEvent["kind"]> = new Set([
  "arrived",
  "focused",
  "moved",
  "delivered",
  "refused",
  "came-front",
  "page-returned",
]);

const SHOWN: RegionView = { kind: "shown" };
const HIDDEN: RegionView = { kind: "hidden", remainingMs: TURN_LIMIT_MS };

/**
 * 何も描いていないときの状態を作る。
 *
 * @param moment - いまの組と時刻
 * @param isFront - 開いたときに、画面が前にあるか
 * @returns 初めの状態
 */
export function startTurns({ pair, now }: TurnMoment, isFront: boolean): TurnState {
  return {
    pair,
    now,
    isFront,
    isAway: false,
    regions: [],
    waiting: [],
    retries: [],
    retryUntil: now,
    lastAskId: 0,
    refusedAskId: 0,
  };
}

/**
 * 同じことを訊いているかを比べる。
 *
 * @param a - 比べる問い
 * @param b - 比べる問い
 * @returns 人、立場、試行がすべて同じか
 */
export function isSameQuestion(a: ViewerQuestion, b: ViewerQuestion): boolean {
  return a.viewer === b.viewer && a.viewedAs === b.viewedAs && a.attempt === b.attempt;
}

/**
 * 訊かずに待つときかを答える。
 *
 * @param state - いまの状態
 * @returns 画面が裏にあるか、ページを離れているか
 */
function isQuiet(state: TurnState): boolean {
  return !state.isFront || state.isAway;
}

/**
 * まだ捨てていない区画の見え方を替える。
 *
 * @param state - いまの状態
 * @param change - 区画の新しい見え方を返す
 * @returns 替えた後の状態
 */
function changeViews(state: TurnState, change: (region: ViewerRegion) => RegionView): TurnState {
  return {
    ...state,
    regions: state.regions.map((region) =>
      region.view.kind === "discarded" ? region : { ...region, view: change(region) },
    ),
  };
}

/**
 * 見せないときの見え方にする。
 *
 * @param view - いまの見え方
 * @returns 見えなくした見え方。すでに見えない区画の、残りの時間は延ばさず、残りが無ければ捨てる
 */
function conceal(view: RegionView): RegionView {
  if (view.kind === "shown") return HIDDEN;
  if (view.kind !== "ready") return view;

  return view.remainingMs > 0
    ? { kind: "hidden", remainingMs: view.remainingMs }
    : { kind: "discarded", reason: "unconfirmed" };
}

/**
 * 見せてよいと決めた答えを、もう使えないか。
 *
 * @param view - 見え方
 * @param now - いまの時刻
 * @returns 見せてよいと決めた区画で、使える間を過ぎていれば true
 */
function isLapsed(view: RegionView, now: number): boolean {
  return view.kind === "ready" && now >= view.until;
}

/**
 * 見せている区画をすべて見えなくし、待っている照会をすべてやめる。
 *
 * @param state - いまの状態
 * @returns 見えなくした後の状態。すでに見えない区画の、残りの時間は延ばさない
 */
function hideAll(state: TurnState): TurnState {
  return changeViews({ ...state, waiting: [], retries: [] }, ({ view }) => conceal(view));
}

/**
 * 断られたために見えなくしたことを、すべての区画で忘れる。
 *
 * @param state - いまの状態
 * @returns 次に断られたら、また見えなくする状態
 */
function forgetRefusals(state: TurnState): TurnState {
  return {
    ...state,
    regions: state.regions.map((region) => ({ ...region, hasHiddenOnRefusal: false })),
  };
}

/**
 * 要求が断られたことを当てる。
 *
 * @remarks
 * 見えなくした中身が戻ると、画面は同じ要求を送り直すことがあります。それがまた断られても見えなくすると、
 * 隠すことと見せることを繰り返すので、見えなくするのは区画ごとに 1 度だけにします。
 *
 * @param state - いまの状態
 * @returns まだ断られて見えなくしたことの無い区画と、見せる前の区画を見えなくした状態。待っている照会は、別の人だという答えに従うため、やめない
 */
function refuse(state: TurnState): TurnState {
  return {
    ...state,
    refusedAskId: state.lastAskId,
    regions: state.regions.map((region) =>
      region.hasHiddenOnRefusal && region.view.kind === "shown"
        ? region
        : { ...region, hasHiddenOnRefusal: true, view: conceal(region.view) },
    ),
  };
}

/**
 * 前の出来事から過ぎた時間を当てる。
 *
 * @param state - 前の状態
 * @param now - いまの時刻
 * @returns 時間を過ぎた照会をやめ、画面に出ている区画の残りの時間を減らした状態。残りが尽きた区画は捨て、使えなくなった答えで見せてよいとしていた区画は、見せないときの見え方に戻す。訊かずに待つ間は、時刻だけを進める
 */
function pass(state: TurnState, now: number): TurnState {
  const elapsed = Math.max(now - state.now, 0);
  const passed = { ...state, now: state.now + elapsed };
  if (isQuiet(state)) return passed;

  return changeViews(
    {
      ...passed,
      waiting: state.waiting.filter(({ sentAt }) => passed.now - sentAt < TURN_LIMIT_MS),
    },
    ({ isOnScreen, view }) => {
      if (!("remainingMs" in view) || !isOnScreen) return view;
      const remainingMs = view.remainingMs - elapsed;
      if (view.kind === "ready") {
        const waited = { ...view, remainingMs };

        return isLapsed(view, passed.now) ? conceal(waited) : waited;
      }

      return remainingMs > 0
        ? { kind: "hidden", remainingMs }
        : { kind: "discarded", reason: "unconfirmed" };
    },
  );
}

/**
 * 捨てていない区画が訊くことを、重なりを除いて集める。
 *
 * @param state - いまの状態
 * @returns 訊くこと
 */
function openQuestions(state: TurnState): readonly ViewerQuestion[] {
  return state.regions
    .filter(({ view }) => view.kind !== "discarded")
    .map(({ question }) => question)
    .filter(
      (question, index, all) => all.findIndex((other) => isSameQuestion(other, question)) === index,
    );
}

/** 答えの届いた照会と、従う答え。 */
type TakenAnswer = {
  readonly ask: ViewerAsk;
  readonly answer: ViewerAnswer;
  /** 答えを使える間の終わり。 */
  readonly until: number;
  /** 本人だと確かめ終えたか。最後に断られる前に送った照会なら、同じ人でも false。 */
  readonly isConfirmed: boolean;
};

/**
 * 届いた答えを、従ってよい物に直す。
 *
 * @param state - 時間と組を当てた後の状態
 * @param event - 起きたこと
 * @returns 照会と、従う答え。答えが届いたのではないか、もう待っていなければ null。使える間を過ぎた「同じ人」は `failed`
 */
function takeAnswer(state: TurnState, event: TurnEvent): TakenAnswer | null {
  if (event.kind !== "answered") return null;
  const ask = state.waiting.find(({ id }) => id === event.askId);
  if (ask === undefined) return null;
  const until = ask.sentAt + Math.min(event.validForMs ?? TURN_LIMIT_MS, TURN_LIMIT_MS);
  const isLate = state.now >= until;
  const answer = event.answer === "same" && isLate ? "failed" : event.answer;

  return { ask, answer, until, isConfirmed: answer === "same" && ask.id > state.refusedAskId };
}

/**
 * 届いた答えに従う。
 *
 * @param state - いまの状態
 * @param taken - 答えの届いた照会と、従う答え
 * @returns 従った後の状態
 */
function follow(state: TurnState, { ask, answer, until, isConfirmed }: TakenAnswer): TurnState {
  const { id: askId, question } = ask;
  /**
   * 答えの届いた問いと同じ問いを持つかを見る。
   *
   * @param other - 問いを持つ物
   * @returns 同じ問いなら true
   */
  const isSame = (other: { readonly question: ViewerQuestion }) =>
    isSameQuestion(other.question, question);
  const waiting = state.waiting.filter(({ id }) => id !== askId);

  if (answer === "failed") {
    if (waiting.some((other) => other.id > askId && isSame(other))) return { ...state, waiting };
    const at = state.now + TURN_RETRY_MS;

    return {
      ...state,
      waiting,
      retries: state.retries.some(isSame) ? state.retries : [...state.retries, { question, at }],
    };
  }

  // 使えない「同じ人」で、別の人だと分かるかもしれない前の照会をやめない。
  if (answer === "same" && !isConfirmed) return { ...state, waiting };

  const settled = {
    ...state,
    waiting: waiting.filter((other) => other.id > askId || !isSame(other)),
  };

  return changeViews(settled, (region) => {
    if (askId <= region.heedsAfter) return region.view;
    if (answer === "same") {
      return isSame(region) && "remainingMs" in region.view
        ? { kind: "ready", until, remainingMs: region.view.remainingMs }
        : region.view;
    }
    const applies =
      answer === "lapsed" ? isSame(region) : region.question.viewer === question.viewer;

    return applies ? { kind: "discarded", reason: answer } : region.view;
  });
}

/**
 * 初めて画面に出た区画の見え方を決める。
 *
 * @remarks
 * 通知のように、区画の外へ描く写しは、元の区画とは別の区画として現れます。
 *
 * @param state - いまの状態
 * @param drawing - 画面に出た区画。`origin` は、写しなら元の区画
 * @returns 元の見え方と、その期限。元がもう無ければ、見えなくする。写しでなければ、見せる。確かめ終えるまで見せない区画なら、見えなくする
 */
function firstView(
  { regions }: TurnState,
  { origin, startsHidden }: Pick<PersonalDrawing, "origin" | "startsHidden">,
): RegionView {
  if (startsHidden === true) return HIDDEN;
  if (origin === null) return SHOWN;

  return regions.find(({ id }) => id === origin)?.view ?? HIDDEN;
}

/**
 * 画面に出た区画を加える。
 *
 * @param state - いまの状態
 * @param arrived - 画面に出た区画
 * @returns 加えた後の状態。知っている区画なら、見え方を引き継ぐ。中身が、前に描いた組とも、いまの組とも違う組で描かれていれば見えなくする
 */
function arrive(
  state: TurnState,
  {
    id,
    question,
    pair,
    renderId,
    origin,
    startsHidden,
  }: Extract<TurnEvent, { readonly kind: "arrived" }>,
): TurnState {
  const known = state.regions.find((other) => other.id === id);
  const view = known?.view ?? firstView(state, { origin, startsHidden });
  const isStale = pair !== known?.pair && pair !== state.pair;
  const isRedrawn = known !== undefined && known.renderId !== renderId;
  const source = known ?? state.regions.find((other) => other.id === origin);
  const region: ViewerRegion = {
    id,
    question,
    pair,
    renderId,
    isOnScreen: true,
    heedsAfter: known?.heedsAfter ?? (startsHidden === true ? state.lastAskId : 0),
    hasHiddenOnRefusal: !isRedrawn && source?.hasHiddenOnRefusal === true,
    view: isStale ? conceal(view) : view,
  };

  return {
    ...state,
    regions: [...state.regions.filter((other) => other.id !== id), region],
  };
}

/**
 * 無くなった区画を除く。
 *
 * @param state - いまの状態
 * @param removed - 無くなった区画と、まだ送っていない照会
 * @returns 除いた後の状態。まだ送っていない照会のうち、同じ問いの区画が残っていない分はやめる
 */
function remove(
  state: TurnState,
  { id, unsentIds }: Extract<TurnEvent, { readonly kind: "removed" }>,
): TurnState {
  const removed = { ...state, regions: state.regions.filter((region) => region.id !== id) };
  const open = openQuestions(removed);

  return {
    ...removed,
    waiting: state.waiting.filter(
      (ask) =>
        !unsentIds.includes(ask.id) || open.some((other) => isSameQuestion(other, ask.question)),
    ),
  };
}

/**
 * 答えを当てる区画が残っていない照会をやめる。別の人だという答えは立場を問わず当たるので、人だけを比べる。
 *
 * @param state - いまの状態
 * @returns やめた後の状態
 */
function dropUseless(state: TurnState): TurnState {
  const open = openQuestions(state);

  return {
    ...state,
    waiting: state.waiting.filter(({ question }) =>
      open.some(({ viewer }) => viewer === question.viewer),
    ),
  };
}

/**
 * 出来事そのものを状態に当てる。
 *
 * @param state - 時間と組を当てた後の状態
 * @param event - 起きたこと
 * @param taken - 従う答え。無ければ null
 * @returns 当てた後の状態
 */
function apply(state: TurnState, event: TurnEvent, taken: TakenAnswer | null): TurnState {
  switch (event.kind) {
    case "arrived":
      return arrive(state, event);
    case "left":
      return {
        ...state,
        regions: state.regions.map((region) =>
          region.id === event.id ? { ...region, isOnScreen: false } : region,
        ),
      };
    case "removed":
      return remove(state, event);
    case "went-back":
      return { ...state, isFront: false, waiting: [], retries: [] };
    case "came-front":
      return { ...forgetRefusals(state), isFront: true };
    case "page-left":
      return { ...hideAll(state), isAway: true };
    case "page-returned":
      return { ...forgetRefusals(state), isAway: false };
    case "revealing":
      return changeViews(state, ({ id, view }) => {
        if (id !== event.id || view.kind !== "ready") return view;

        return isLapsed(view, state.now) ? conceal(view) : SHOWN;
      });
    case "refused":
      return refuse(state);
    case "answered":
      return taken === null ? state : follow(state, taken);
    case "focused":
    case "moved":
    case "delivered":
    case "checked":
      return state;
  }
}

/**
 * 画面で起きたことから、区画の見え方と、サーバーに訊くことを決める。
 *
 * @remarks
 * 通信も時計も持ちません。呼ぶ側は、出来事のたびに組と時刻を読み直して渡し、返った照会を送ります。
 * `waiting` から消えた照会は、やめてください。その答えを後から渡しても、何も変わりません。
 *
 * 組が替わると、答えを待っている照会をすべてやめて、訊き直します。見えなくした区画は、
 * その後に送った照会の答えだけで戻ります。
 *
 * @param before - 前の状態
 * @param event - 起きたこと
 * @param moment - いま読んだ組と時刻
 * @returns 次の状態、新しく送る照会、従った答え
 */
export function decideTurn(
  before: TurnState,
  event: TurnEvent,
  { pair, now }: TurnMoment,
): TurnDecision {
  const passed = pass(before, now);
  const isTurned = passed.pair !== pair;
  const current = isTurned ? { ...forgetRefusals(hideAll(passed)), pair } : passed;
  const taken = takeAnswer(current, event);
  const confirmedId = taken?.isConfirmed === true ? taken.ask.id : null;
  const applied = dropUseless(apply(current, event, taken));
  if (isQuiet(applied)) return { state: applied, asks: [], confirmedId };

  const state = isQuiet(before)
    ? changeViews(applied, ({ view }) =>
        "remainingMs" in view ? { ...view, remainingMs: TURN_LIMIT_MS } : view,
      )
    : applied;
  const open = openQuestions(state);
  const lapsed = before.regions.filter(({ view }) => isLapsed(view, current.now));
  const isAsking =
    isTurned ||
    ASKING.has(event.kind) ||
    state.regions.some(
      ({ id, view }) => view.kind === "hidden" && lapsed.some((other) => other.id === id),
    );
  const retries = state.retries.filter(
    ({ question, at }) =>
      at < state.retryUntil && open.some((other) => isSameQuestion(other, question)),
  );
  const questions = isAsking
    ? open
    : retries.filter(({ at }) => at <= state.now).map(({ question }) => question);
  const asks = questions.map((question, index) => ({
    id: state.lastAskId + index + 1,
    question,
    sentAt: state.now,
  }));

  return {
    state: {
      ...state,
      waiting: [...state.waiting, ...asks],
      retries: isAsking ? [] : retries.filter(({ at }) => at > state.now),
      retryUntil: isAsking ? state.now + TURN_LIMIT_MS : state.retryUntil,
      lastAskId: state.lastAskId + asks.length,
    },
    asks,
    confirmedId,
  };
}

/**
 * 次に時間を当て直す時刻を返す。
 *
 * @param state - いまの状態
 * @returns 時刻。待つものが無ければ null
 */
export function nextTurnAt(state: TurnState): number | null {
  if (isQuiet(state)) return null;

  const times = [
    ...state.waiting.map(({ sentAt }) => sentAt + TURN_LIMIT_MS),
    ...state.retries.map(({ at }) => at),
    ...state.regions.flatMap(({ isOnScreen, view }) =>
      view.kind === "hidden" && isOnScreen ? [state.now + view.remainingMs] : [],
    ),
  ];

  return times.length === 0 ? null : Math.min(...times);
}
