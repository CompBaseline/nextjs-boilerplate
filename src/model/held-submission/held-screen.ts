/** 画面から見た、控え 1 件の状態。 */
export type HeldPhase =
  /** 画面が隠れている。 */
  | "resting"
  /** 控えを開けてもらっている。 */
  | "checking"
  /** 控えが無い。新しい送信を受ける。 */
  | "clear"
  /** 封を頼んでいる。まだ何も送っていない。 */
  | "sealing"
  /** 送って、答えを待っている。 */
  | "sending"
  /** 控えを開けた。同じキーと同じ内容で送り直せる。 */
  | "restored"
  /** 控えを確かめられない。 */
  | "unverifiable"
  /** 成立したが、控えを消せていない。消せれば、新しい送信を受ける。 */
  | "uncleared";

/** 控えと向き合う画面。 */
export type HeldScreen = {
  readonly phase: HeldPhase;
  /** 見える物が変わるたびに進む番号。古い答えと、描き直す前のボタンを見分ける。 */
  readonly revision: number;
  /** 画面が固定している、ログインの印の組。 */
  readonly pair: string;
  /** いま扱っている封。無ければ null。 */
  readonly seal: string | null;
  /** その封を何回目に送ったか。 */
  readonly round: number;
  /** 開けた中身か、成立した後も残した中身を持っているか。 */
  readonly keepsContent: boolean;
};

/** 保存値を読んだ結果。`settled` は、成立したがまだ知らせていない控え、`told` は、知らせたのに消せなかった控え。 */
export type StoredHeld =
  | { readonly kind: "none" | "broken" | "newer" | "unreadable" }
  | { readonly kind: "item" | "settled" | "told"; readonly seal: string; readonly round: number };

/** 出来事を受けた瞬間の、画面の外の様子。 */
export type HeldSurroundings = {
  /** いまの、ログインの印の組。 */
  readonly pair: string;
  /** 画面を開いた人の保存値。 */
  readonly stored: StoredHeld;
  /** 封を頼む順番が空いているか。 */
  readonly slotFree: boolean;
};

/** 送信の答えに付く、送った時の様子。 */
type Answered = {
  /** 送った封。 */
  readonly seal: string;
  /** 何回目の送信か。 */
  readonly round: number;
  /** 送った時の、ログインの印の組。 */
  readonly pair: string;
  /** その封の成立を、もう本人に知らせたか。 */
  readonly isTold: boolean;
};

/** 送信の答え。`expired-unsent` は、期限を過ぎたので送っていないこと。 */
type AnswerEvent = Answered & {
  readonly type: "completed" | "refused" | "unanswered" | "expired-unsent";
  /**
   * 成立を見せた後も、送った中身を画面に残すか。
   *
   * @defaultValue false
   */
  readonly keepsContent?: boolean;
};

/** 本人が押したこと。 */
type PressEvent = {
  readonly type: "press-send" | "press-recheck" | "press-revise";
  /** 押したボタンが描かれた時の番号。 */
  readonly revision: number;
};

/** 控えを開ける頼みへの答え。`found-completed` は、もう成立していたこと。 */
type CheckEvent = {
  readonly type: "opened" | "found-completed" | "found-expired" | "not-opened";
  /** 頼んだ時の番号。 */
  readonly revision: number;
};

/** 封の頼みへの答え。 */
type SealEvent =
  | { readonly type: "sealed"; readonly revision: number; readonly seal: string }
  | { readonly type: "seal-failed"; readonly revision: number };

/** 画面そのものに起きたこと。`swept` は、期限の掃除がこの控えを消したこと。 */
type ScreenEvent = { readonly type: "appear" | "leave" | "pair-changed" | "swept" };

/** 行おうとした保存の操作の失敗。`remove-broken-failed` は、同じログインのまま、壊れた控えを消せなかったこと。 */
type StorageFailure =
  | { readonly type: "write-failed" | "remove-failed" | "remove-broken-failed" }
  | { readonly type: "remove-completed-failed"; readonly seal: string };

/** 画面が受ける出来事。 */
export type HeldEvent =
  ScreenEvent | PressEvent | CheckEvent | SealEvent | AnswerEvent | StorageFailure;

/** 画面、保存、通信が、並んだ順に行うこと。保存に失敗したら、残りを行わずに失敗の出来事を渡す。 */
export type HeldAction =
  | {
      readonly type:
        | "drop-notice"
        | "drop-content"
        | "show-content"
        | "show-refusal"
        | "show-unsent"
        | "show-unanswered"
        | "open-fields"
        | "take-slot"
        | "return-slot";
    }
  | {
      readonly type: "remove-broken";
      /** 消せなかったときに渡す出来事。 */
      readonly failure: "remove-failed" | "remove-broken-failed";
    }
  | {
      readonly type:
        | "remember-completed"
        | "show-completed"
        | "tell-completed"
        | "remove-completed"
        | "remove";
      readonly seal: string;
    }
  | { readonly type: "request-seal"; readonly revision: number }
  | { readonly type: "request-open"; readonly revision: number; readonly seal: string }
  | {
      readonly type: "store" | "update-round" | "send";
      readonly seal: string;
      readonly round: number;
    };

/** 画面の次の状態と、行うこと。 */
export type HeldStep = readonly [screen: HeldScreen, actions: readonly HeldAction[]];

/** 保存の操作より先に行うこと。保存に失敗すると残りを行わないので、失われては困る物を先に置く。 */
const BEFORE_STORAGE: readonly HeldAction["type"][] = [
  "drop-notice",
  "drop-content",
  "remember-completed",
  "show-completed",
  "tell-completed",
];

/** 組の比べを先に行わない出来事。 */
const CHECKED_BY_ITSELF: ReadonlySet<HeldEvent["type"]> = new Set([
  "appear",
  "leave",
  "pair-changed",
  "write-failed",
  "remove-failed",
  "remove-broken-failed",
  "remove-completed-failed",
]);

/**
 * まだ見えていない画面を作る。
 *
 * @param pair - ログインの印の組
 * @returns 画面
 */
export function createHeldScreen(pair: string): HeldScreen {
  return { phase: "resting", revision: 0, pair, seal: null, round: 0, keepsContent: false };
}

/**
 * 出来事を 1 つ受けて、画面の次の状態と、行うことを決める。
 *
 * @remarks
 * 何も行いません。行うことは、呼んだ側が並んだ順に行います。保存値は、出来事を受けた瞬間に読み直して渡します。
 *
 * 画面が固定した組と、いまの組が違えば、先に読み直します。押したことは、そこで捨てます。ただし、
 * 戻した中身の無い画面で送ろうとし、控えも無いか片付けるだけの物なら、読み直した後の画面で受けます。
 * 封を頼んでいる間に替わり、戻した中身も控えも無ければ、いまの組で頼み直します。前の頼みの答えは使いません。
 *
 * @param screen - いまの画面
 * @param event - 受けた出来事
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと。変わらなければ、受け取った画面をそのまま返す
 */
export function stepHeldScreen(
  screen: HeldScreen,
  event: HeldEvent,
  around: HeldSurroundings,
): HeldStep {
  if (
    screen.phase !== "resting" &&
    screen.pair !== around.pair &&
    !CHECKED_BY_ITSELF.has(event.type)
  ) {
    return stepAfterPairChange(screen, event, around);
  }
  if (isPress(event) && event.revision !== screen.revision) return [screen, []];

  const [next, actions] = advanceRevision(screen, respond(screen, event, around));
  const drops = includes(actions, "drop-content");
  const holdsOn = (screen.keepsContent || next.keepsContent) && !drops;
  const leaves = next.phase === "resting";
  const keepsContent = includes(actions, "show-content") || (holdsOn && !leaves);

  return [
    next.keepsContent === keepsContent ? next : { ...next, keepsContent },
    inOrder(holdsOn && leaves ? [...actions, { type: "drop-content" }] : actions),
  ];
}

/**
 * ログインの印の組が替わっていた画面で、読み直してから出来事を受ける。
 *
 * @param screen - いまの画面
 * @param event - 受けた出来事
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function stepAfterPairChange(
  screen: HeldScreen,
  event: HeldEvent,
  around: HeldSurroundings,
): HeldStep {
  const [afterReread, first] = respond(screen, { type: "pair-changed" }, around);
  if (!isPress(event)) {
    const [next, rest] = advanceRevision(afterReread, respond(afterReread, event, around));

    return [next, inOrder([...first, ...rest])];
  }
  if (!startsAfresh(screen, event) || afterReread.phase !== "clear") {
    return [afterReread, inOrder(first)];
  }

  const [next, rest] = onPressSend(afterReread, { ...around, stored: { kind: "none" } });

  return [next, inOrder([...first, ...rest])];
}

/**
 * 新しい送信を始めるつもりで押したのかを答える。
 *
 * @param screen - 押した時の画面
 * @param event - 押したこと
 * @returns 戻した中身も、結果の分からない送信も無い画面で、いま見えている送るボタンを押したのなら true
 */
function startsAfresh(screen: HeldScreen, event: PressEvent): boolean {
  return (
    event.type === "press-send" &&
    event.revision === screen.revision &&
    takesNew(screen) &&
    !screen.keepsContent
  );
}

/**
 * 組も番号も確かめ終えた出来事を受ける。
 *
 * @param screen - いまの画面
 * @param event - 受けた出来事
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function respond(screen: HeldScreen, event: HeldEvent, around: HeldSurroundings): HeldStep {
  switch (event.type) {
    case "completed":
      return onCompleted(screen, event, around);
    case "refused":
      return onRefused(screen, event, around);
    case "unanswered":
      return onUnanswered(screen, event, around);
    case "expired-unsent":
      return onExpiredUnsent(screen, event, around);
    case "opened":
    case "found-completed":
    case "found-expired":
    case "not-opened":
      return onChecked(screen, event, around);
    case "sealed":
    case "seal-failed":
      return onSealed(screen, event, around);
    case "press-send":
      return onPressSend(screen, around);
    case "press-recheck":
      return onPressRecheck(screen, around);
    case "press-revise":
      return onPressRevise(screen, around);
    case "appear":
      return screen.phase === "resting" ? reread(screen, around) : unchanged(screen);
    case "leave":
      return onLeave(screen);
    case "pair-changed":
      return onPairChanged(screen, around);
    case "swept":
      return onSwept(screen, around);
    case "write-failed":
      return onWriteFailed(screen);
    case "remove-completed-failed":
      if (screen.phase === "sealing") return onNotTidied(screen);

      return screen.phase === "clear" && holds(around.stored, event.seal)
        ? [enter(screen, "uncleared", event.seal), []]
        : unchanged(screen);
    case "remove-failed":
    case "remove-broken-failed":
      return onRemoveFailed(screen, event.type, around);
  }
}

/**
 * 保存値から、状態を決め直す。
 *
 * @remarks
 * 成立したと覚えている控えも、開けてもらってから知らせます。いま見ている人が、送った本人とは限りません。
 *
 * @param screen - いまの画面
 * @param around - 受けた瞬間の、画面の外の様子
 * @param before - 読み直す前に行うこと。省けば無し
 * @returns 次の状態と、行うこと
 */
function reread(
  screen: HeldScreen,
  { pair, stored }: HeldSurroundings,
  before: readonly HeldAction[] = [],
): HeldStep {
  const at = { ...advanced(screen), pair, keepsContent: false };
  const actions: readonly HeldAction[] = [
    ...before,
    ...(screen.keepsContent && !includes(before, "drop-content")
      ? [{ type: "drop-content" } as const]
      : []),
  ];

  switch (stored.kind) {
    case "none":
      return [enter(at, "clear"), actions];
    case "item":
    case "settled":
      return [
        enter(at, "checking", stored.seal),
        [...actions, { type: "request-open", revision: at.revision, seal: stored.seal }],
      ];
    case "told":
      return [enter(at, "clear"), [...actions, { type: "remove-completed", seal: stored.seal }]];
    case "broken":
      return [
        enter(at, "clear"),
        [
          ...actions,
          {
            type: "remove-broken",
            failure: screen.pair === pair ? "remove-broken-failed" : "remove-failed",
          },
        ],
      ];
    case "newer":
    case "unreadable":
      return [enter(at, "unverifiable"), actions];
  }
}

/**
 * 送信の成立を受ける。
 *
 * @remarks
 * 本人が見ていると言い切れなければ、知らせず、控えも消しません。言い切れるのは、送った時から印の組が
 * 替わっていないか、いまの組で中身を開けた後だけです。次に読み直した時に、本人を確かめて知らせます。
 *
 * 残すよう求められた中身は、答えを待っていた画面でだけ残します。次に画面が隠れるか、読み直すときに捨てます。
 *
 * もう知らせた成立は、知らせ直しません。同じ封を送り直していると、成立の答えが 2 回届くことがあります。
 *
 * @param screen - いまの画面
 * @param event - 受けた出来事
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function onCompleted(
  screen: HeldScreen,
  { seal, pair, isTold, keepsContent = false }: AnswerEvent,
  around: HeldSurroundings,
): HeldStep {
  const remembered: HeldAction = { type: "remember-completed", seal };
  const isMine = screen.seal === seal;
  const isSeenBySender = pair === around.pair || (isMine && hasContentOf(screen));
  if (screen.phase === "resting" || !isSeenBySender) return [screen, [remembered]];

  const isHeld = holds(around.stored, seal);
  const actions: readonly HeldAction[] = isHeld
    ? [remembered, { type: "remove-completed", seal }]
    : [remembered];
  const shown: readonly HeldAction[] = isTold ? [] : [{ type: "show-completed", seal }];
  const cleared = enter(advanced(screen), "clear");

  if (isMine && screen.phase === "sending" && keepsContent && !isTold) {
    return [{ ...cleared, keepsContent }, [...actions, ...shown]];
  }
  if (isMine) return [cleared, [...actions, ...shown, { type: "drop-content" }]];
  if (screen.phase === "unverifiable" && isHeld) return [cleared, [...actions, ...shown]];
  if (isTold) return [screen, actions];
  if (screen.phase === "sealing") {
    return [cleared, [{ type: "return-slot" }, ...actions, { type: "tell-completed", seal }]];
  }

  return [screen, [...actions, { type: "tell-completed", seal }]];
}

/**
 * 確定した断りを受ける。控えを消すのは、最後の回への断りだけ。
 *
 * @param screen - いまの画面
 * @param event - 受けた出来事
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function onRefused(
  screen: HeldScreen,
  { seal, round }: AnswerEvent,
  around: HeldSurroundings,
): HeldStep {
  if (screen.seal !== seal || !hasContentOf(screen)) return unchanged(screen);

  const { stored } = around;
  if (!isItemOf(stored, seal)) return reread(screen, around, [{ type: "drop-content" }]);
  if (stored.round !== round) {
    return screen.phase === "sending" && screen.round === round
      ? [{ ...screen, phase: "restored" }, [{ type: "show-unanswered" }]]
      : unchanged(screen);
  }

  return [enter(screen, "clear"), [{ type: "remove", seal }, { type: "show-refusal" }]];
}

/**
 * 結果の分からない答えを受ける。
 *
 * @param screen - いまの画面
 * @param event - 受けた出来事
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function onUnanswered(
  screen: HeldScreen,
  { seal, round }: AnswerEvent,
  around: HeldSurroundings,
): HeldStep {
  if (screen.phase !== "sending" || screen.seal !== seal || screen.round !== round) {
    return unchanged(screen);
  }

  return isItemOf(around.stored, seal)
    ? [{ ...screen, phase: "restored" }, [{ type: "show-unanswered" }]]
    : reread(screen, around, [{ type: "drop-content" }]);
}

/**
 * 期限を過ぎて送らなかったという答えを受ける。
 *
 * @param screen - いまの画面
 * @param event - 受けた出来事
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function onExpiredUnsent(
  screen: HeldScreen,
  { seal }: AnswerEvent,
  around: HeldSurroundings,
): HeldStep {
  const removals: readonly HeldAction[] = isItemOf(around.stored, seal)
    ? [{ type: "remove", seal }]
    : [];
  if (screen.seal !== seal || !(hasContentOf(screen) || screen.phase === "checking")) {
    return [screen, removals];
  }
  if (removals.length === 0 && around.stored.kind !== "none") return reread(screen, around);

  return [enter(advanced(screen), "clear"), [...removals, { type: "show-unsent" }]];
}

/**
 * 控えを開ける頼みへの答えを受ける。
 *
 * @param screen - いまの画面
 * @param event - 受けた出来事
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function onChecked(
  screen: HeldScreen,
  { type, revision }: CheckEvent,
  around: HeldSurroundings,
): HeldStep {
  const { seal } = screen;
  if (screen.phase !== "checking" || seal === null || revision !== screen.revision) {
    return unchanged(screen);
  }
  if (!holds(around.stored, seal) || around.stored.kind === "told") return reread(screen, around);
  if (type === "not-opened") return [enter(screen, "unverifiable"), []];
  if (around.stored.kind === "settled") return tellFound(screen, seal);

  switch (type) {
    case "opened":
      return [{ ...screen, phase: "restored" }, [{ type: "show-content" }]];
    case "found-completed":
      return tellFound(screen, seal, [{ type: "remember-completed", seal }]);
    case "found-expired":
      return [enter(screen, "clear"), [{ type: "remove", seal }]];
  }
}

/**
 * 本人だと確かめられた画面で、前の送信の成立を知らせ、控えを片付ける。
 *
 * @param screen - いまの画面
 * @param seal - 成立した封
 * @param before - 知らせる前に行うこと。省けば無し
 * @returns 次の状態と、行うこと
 */
function tellFound(screen: HeldScreen, seal: string, before: readonly HeldAction[] = []): HeldStep {
  return [
    enter(screen, "clear"),
    [...before, { type: "remove-completed", seal }, { type: "show-completed", seal }],
  ];
}

/**
 * 封の頼みへの答えを受ける。
 *
 * @param screen - いまの画面
 * @param event - 受けた出来事
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function onSealed(screen: HeldScreen, event: SealEvent, around: HeldSurroundings): HeldStep {
  if (screen.phase !== "sealing" || event.revision !== screen.revision) return unchanged(screen);
  if (event.type === "seal-failed") {
    return [enter(screen, "clear"), [{ type: "return-slot" }, { type: "show-unsent" }]];
  }
  if (!acceptsNew(around)) return reread(screen, around, [{ type: "return-slot" }]);

  const { seal } = event;

  return [
    { ...screen, phase: "sending", seal, round: 1 },
    [{ type: "store", seal, round: 1 }, { type: "return-slot" }, { type: "send", seal, round: 1 }],
  ];
}

/**
 * 送るボタンを受ける。
 *
 * @param screen - いまの画面
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function onPressSend(screen: HeldScreen, around: HeldSurroundings): HeldStep {
  if (screen.phase === "restored") return resend(screen, around);
  if (!takesNew(screen)) return unchanged(screen);

  const isEmpty = screen.phase === "clear" && acceptsNew(around);
  const tidying = tidyingOf(around.stored);
  if (tidying === null || (screen.keepsContent && !isEmpty)) return reread(screen, around);
  if (!around.slotFree) return isEmpty ? unchanged(screen) : reread(screen, around);

  const next = enter(advanced(screen), "sealing");

  return [
    next,
    [...tidying, { type: "take-slot" }, { type: "request-seal", revision: next.revision }],
  ];
}

/**
 * 新しい送信を始める前に、残っている控えを片付ける操作を決める。
 *
 * @param stored - 保存値
 * @returns 行うこと。控えが無ければ空。片付けてはならない控えか、確かめられない控えなら null
 */
function tidyingOf(stored: StoredHeld): readonly HeldAction[] | null {
  switch (stored.kind) {
    case "none":
      return [];
    case "told":
      return [{ type: "remove-completed", seal: stored.seal }];
    case "broken":
      return [{ type: "remove-broken", failure: "remove-broken-failed" }];
    default:
      return null;
  }
}

/**
 * 開けた控えを、同じ封で送り直す。
 *
 * @param screen - いまの画面
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function resend(screen: HeldScreen, around: HeldSurroundings): HeldStep {
  const { stored } = around;
  if (screen.seal === null || !isItemOf(stored, screen.seal)) {
    return reread(screen, around, [{ type: "drop-content" }]);
  }

  const sent = { seal: screen.seal, round: stored.round + 1 };

  return [
    { ...screen, phase: "sending", round: sent.round },
    [
      { type: "update-round", ...sent },
      { type: "send", ...sent },
    ],
  ];
}

/**
 * もう一度確かめるボタンを受ける。
 *
 * @remarks
 * 初めての送信を置けなかった画面は、中身を持ったままここへ来ます。控えが無ければ、その中身を直して送れます。
 *
 * @param screen - いまの画面
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function onPressRecheck(screen: HeldScreen, around: HeldSurroundings): HeldStep {
  if (screen.phase !== "unverifiable") return unchanged(screen);

  return screen.keepsContent && acceptsNew(around)
    ? [enter(screen, "clear"), []]
    : reread(screen, around);
}

/**
 * 入力を修正してやり直すボタンを受ける。
 *
 * @param screen - いまの画面
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function onPressRevise(screen: HeldScreen, around: HeldSurroundings): HeldStep {
  if (screen.phase !== "restored" || screen.seal === null) return unchanged(screen);

  const { stored } = around;
  if (stored.kind === "none") {
    return [enter(screen, "clear"), [{ type: "open-fields" }]];
  }
  if (holds(stored, screen.seal) && stored.kind !== "settled") {
    return [
      enter(screen, "clear"),
      [{ type: "remove", seal: screen.seal }, { type: "open-fields" }],
    ];
  }

  return reread(screen, around, [{ type: "drop-content" }]);
}

/**
 * 画面が隠れるか、ページを離れることを受ける。
 *
 * @param screen - いまの画面
 * @returns 次の状態と、行うこと
 */
function onLeave(screen: HeldScreen): HeldStep {
  if (screen.phase === "resting") return unchanged(screen);

  const next = enter(advanced(screen), "resting");
  if (screen.phase === "sealing") return [next, [{ type: "drop-notice" }, { type: "return-slot" }]];

  return [
    next,
    [{ type: "drop-notice" }, ...(hasContentOf(screen) ? [{ type: "drop-content" } as const] : [])],
  ];
}

/**
 * 封を頼んでいる間に、残っていた控えを消せなかったことを受ける。送るのをやめ、欄の中身は残す。
 *
 * @param screen - いまの画面
 * @returns 次の状態と、行うこと
 */
function onNotTidied(screen: HeldScreen): HeldStep {
  return [
    enter(advanced(screen), "unverifiable"),
    [{ type: "return-slot" }, { type: "show-unsent" }],
  ];
}

/**
 * ログインの印の組が替わったことを受ける。
 *
 * @remarks
 * 確かめられない画面では、保存値によらず、打った中身も捨てます。
 *
 * @param screen - いまの画面
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function onPairChanged(screen: HeldScreen, around: HeldSurroundings): HeldStep {
  if (screen.phase === "resting") return unchanged(screen);
  if (screen.phase === "sealing") {
    if (screen.keepsContent || !acceptsNew(around)) {
      return reread(screen, around, [{ type: "drop-notice" }, { type: "return-slot" }]);
    }

    const next = { ...advanced(screen), pair: around.pair };

    return [next, [{ type: "drop-notice" }, { type: "request-seal", revision: next.revision }]];
  }

  return reread(screen, around, [
    { type: "drop-notice" },
    ...(hasContentOf(screen) || screen.phase === "unverifiable"
      ? [{ type: "drop-content" } as const]
      : []),
  ]);
}

/**
 * 期限の掃除がこの控えを消したことを受ける。
 *
 * @param screen - いまの画面
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function onSwept(screen: HeldScreen, around: HeldSurroundings): HeldStep {
  switch (screen.phase) {
    case "restored":
      return reread(screen, around, [{ type: "drop-content" }]);
    case "unverifiable":
    case "uncleared":
      return reread(screen, around);
    default:
      return unchanged(screen);
  }
}

/**
 * 控えを置けないか、回を増やせなかったことを受ける。まだ送っていない。
 *
 * @remarks
 * 初めての送信なら、打った中身は控えに無いので捨てません。送り直しなら、控えから開け直せるので捨てます。
 *
 * @param screen - いまの画面
 * @returns 次の状態と、行うこと
 */
function onWriteFailed(screen: HeldScreen): HeldStep {
  if (screen.phase !== "sending") return unchanged(screen);

  return [
    enter(advanced(screen), "unverifiable"),
    [
      { type: "return-slot" },
      ...(screen.round > 1 ? [{ type: "drop-content" } as const] : []),
      { type: "show-unsent" },
    ],
  ];
}

/**
 * 控えを消せなかったことを受ける。
 *
 * @remarks
 * 壊れた控えからは、中身を戻せません。同じログインのままなら、打った中身を欄に残します。
 *
 * @param screen - いまの画面
 * @param failure - 受けた失敗の種類
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 次の状態と、行うこと
 */
function onRemoveFailed(
  screen: HeldScreen,
  failure: "remove-failed" | "remove-broken-failed",
  { stored }: HeldSurroundings,
): HeldStep {
  if (screen.phase === "sealing") return onNotTidied(screen);
  if (screen.phase !== "clear" || stored.kind === "none") return unchanged(screen);

  const drops = failure === "remove-failed" || screen.keepsContent;

  return [enter(advanced(screen), "unverifiable"), drops ? [{ type: "drop-content" }] : []];
}

/**
 * 何も変えない。
 *
 * @param screen - いまの画面
 * @returns 同じ画面と、空の並び
 */
function unchanged(screen: HeldScreen): HeldStep {
  return [screen, []];
}

/**
 * 画面を別の状態に移す。
 *
 * @param screen - いまの画面
 * @param phase - 移る先
 * @param seal - 移った先で扱う封。省けば null
 * @returns 移った画面
 */
function enter(screen: HeldScreen, phase: HeldPhase, seal: string | null = null): HeldScreen {
  return { ...screen, phase, seal, round: 0 };
}

/**
 * 画面の番号を 1 つ進める。
 *
 * @param screen - いまの画面
 * @returns 番号の進んだ画面
 */
function advanced(screen: HeldScreen): HeldScreen {
  return { ...screen, revision: screen.revision + 1 };
}

/**
 * 見える物が変わったのに番号が進んでいなければ、進める。
 *
 * @param before - 出来事を受ける前の画面
 * @param step - 次の状態と、行うこと
 * @returns 番号の進んだ、次の状態と行うこと
 */
function advanceRevision(before: HeldScreen, [next, actions]: HeldStep): HeldStep {
  const looksSame =
    next.phase === before.phase && next.seal === before.seal && next.round === before.round;

  return [looksSame || next.revision !== before.revision ? next : advanced(next), actions];
}

/**
 * 行うことを、保存の失敗で失われない順に並べる。
 *
 * @param actions - 行うこと
 * @returns 並べ直したもの
 */
function inOrder(actions: readonly HeldAction[]): readonly HeldAction[] {
  return [
    ...BEFORE_STORAGE.flatMap((type) => actions.filter((action) => action.type === type)),
    ...actions.filter((action) => !BEFORE_STORAGE.includes(action.type)),
  ];
}

/**
 * 行うことに、その種類があるかを答える。
 *
 * @param actions - 行うこと
 * @param type - 探す種類
 * @returns あれば true
 */
function includes(actions: readonly HeldAction[], type: HeldAction["type"]): boolean {
  return actions.some((action) => action.type === type);
}

/**
 * 本人が押したことかを見分ける。
 *
 * @param event - 受けた出来事
 * @returns 押したことなら true
 */
function isPress(event: HeldEvent): event is PressEvent {
  return (
    event.type === "press-send" || event.type === "press-recheck" || event.type === "press-revise"
  );
}

/**
 * 送る中身を画面に持つ状態かを答える。
 *
 * @param screen - いまの画面
 * @returns 持つ状態なら true
 */
function hasContentOf({ phase }: HeldScreen): boolean {
  return phase === "sending" || phase === "restored";
}

/**
 * 送るボタンが、新しい送信を始める画面かを答える。
 *
 * @param screen - いまの画面
 * @returns 控えの無い画面か、成立した送信の控えが消せずに残っただけの画面なら true
 */
export function takesNew({ phase }: HeldScreen): boolean {
  return phase === "clear" || phase === "uncleared";
}

/**
 * 新しい送信を始めてよいかを答える。
 *
 * @param around - 受けた瞬間の、画面の外の様子
 * @returns 控えが無ければ true
 */
function acceptsNew({ stored }: HeldSurroundings): boolean {
  return stored.kind === "none";
}

/**
 * 保存値が、その封の控えかを答える。成立済みの控えも含む。
 *
 * @param stored - 保存値
 * @param seal - 封
 * @returns その封の控えなら true
 */
function holds(stored: StoredHeld, seal: string): boolean {
  return "seal" in stored && stored.seal === seal;
}

/**
 * 保存値が、その封の、結果の分からない控えかを答える。
 *
 * @param stored - 保存値
 * @param seal - 封
 * @returns その封の控えなら true
 */
function isItemOf(
  stored: StoredHeld,
  seal: string,
): stored is Extract<StoredHeld, { readonly seal: string }> {
  return stored.kind === "item" && stored.seal === seal;
}
