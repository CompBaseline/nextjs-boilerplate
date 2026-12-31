import type { SubmissionProceeding, SubmissionRecord } from "@/components/use-recorded-submission";
import type { SubmissionStop, SubmissionTerm, SubmissionView } from "@/model/submission-record";

/** 案内から開く画面。 */
export type NoticeLink = { readonly href: string; readonly label: string };

/** 案内の文のうち、操作ごとに変わるもの。 */
export type SubmissionWords = {
  /** 操作の呼び名。「前の◯◯」の◯◯に入る。 */
  readonly noun: string;
  /** ここから確かめられないときに、確かめる先を示す文。 */
  readonly whereToCheck: string;
  /** 確かめる先の画面。操作に画面が無いか、同じ画面にあれば省く。 */
  readonly history?: NoticeLink;
  /** 確かめる先に、まだ出ないことがあるのを断る文。 */
  readonly historyDelay?: string;
  /** 送った内容と、いま送れる内容が違うときの文。 */
  readonly contentChanged?: string;
  /** 記録できないほど長い内容を断る文。 */
  readonly contentTooLong: string;
  /** 画面を開いた後に、別の画面で成立していたときの文と、それでも送る操作の文言。 */
  readonly outdated?: { readonly title: string; readonly body: string; readonly proceed: string };
  /** 控えを開く先。 */
  readonly receiptLinkOf?: (receipt: string) => NoticeLink;
  /** 別の相手への操作が片付いていないときの文と、その相手の画面。 */
  readonly otherTarget?: {
    readonly title: string;
    readonly linkOf: (target: string) => NoticeLink;
  };
};

/** 案内に置く操作。 */
export type NoticeAction =
  | { readonly kind: "confirm"; readonly label: string; readonly ref: string }
  | { readonly kind: "end"; readonly label: string; readonly refs: readonly string[] }
  | { readonly kind: "proceed" | "dismiss" | "reload"; readonly label: string }
  | ({ readonly kind: "link" } & NoticeLink);

/** 案内に出す、前の操作で送った内容。 */
export type NoticeTerms = { readonly title: string; readonly rows: readonly SubmissionTerm[] };

/** 案内 1 つぶんの中身。 */
export type NoticeContent = {
  readonly tone: "default" | "warning";
  readonly title: string;
  readonly lines: readonly string[];
  /** 前の操作で送った内容と、その見出し。見せないなら null。 */
  readonly terms: NoticeTerms | null;
  readonly actions: readonly NoticeAction[];
  /** この案内が成立を伝えるなら、その操作の照合値。 */
  readonly completedRef: string | null;
};

/** 案内の中身を決めるもの。 */
export type NoticeSource = {
  readonly view: SubmissionView | null;
  readonly stop: SubmissionStop | null;
  /** 止めたのが新しい送信か。前の操作を確かめる送り直しなら false。 */
  readonly isNewSend: boolean;
  readonly isPersonChanged: boolean;
  /** 止めた送信を続けられるなら、続けると行うこと。 */
  readonly proceeding: SubmissionProceeding | null;
  /** 前の操作で送った内容。読めなければ `unreadable`、見せないなら null。 */
  readonly terms: SubmissionRecord["terms"];
  /** 直前の、確かめるか終わらせる操作が失敗した文言。 */
  readonly failure: string | null;
  /** この画面が扱う操作の相手。 */
  readonly target: string | null;
};

const RELOAD: NoticeAction = { kind: "reload", label: "読み込み直す" };
const RESTART_LABEL = "確かめたので、新しく始める";

/**
 * 記録の状態と、止めた理由から、案内の中身を決める。
 *
 * @param source - 記録の状態と、止めた理由
 * @param words - 操作ごとの文
 * @returns 案内の中身。出すものが無ければ null
 */
export function noticeContentOf(
  source: NoticeSource,
  words: SubmissionWords,
): NoticeContent | null {
  const { view, stop, isNewSend, isPersonChanged, failure, proceeding } = source;
  if (isPersonChanged && stop !== "person-changed" && stop !== "person-unidentified") {
    return warning(
      ["ログインしている人が変わりました。", "画面を読み込み直してください。"],
      [RELOAD],
    );
  }

  const own = stop === null ? null : stopContentOf(stop, proceeding, words);
  if (own !== null) {
    return {
      ...own,
      terms: proceeding === "resend" ? termsOf(source, words) : null,
      completedRef: stop === "already-completed" && view?.state === "completed" ? view.ref : null,
    };
  }

  const content = view === null ? null : viewContentOf(view, source, words);

  if (content === null) return failure === null ? null : warning([failure]);

  const lines = failure === null ? content.lines : [...content.lines, failure];
  const terms = termsOf(source, words);

  return stop === null || !isNewSend
    ? { ...content, terms, lines }
    : { ...content, terms, lines: [...lines, `今回の${words.noun}は送っていません。`] };
}

/**
 * 前の操作で送った内容に、見出しを付ける。
 *
 * @param source - 記録の状態
 * @param words - 操作ごとの文
 * @returns 見出しと内容。見せないか読めなければ null
 */
function termsOf({ terms }: NoticeSource, { noun }: SubmissionWords): NoticeTerms | null {
  return terms === null || terms === "unreadable"
    ? null
    : { title: `前の${noun}の条件`, rows: terms };
}

/**
 * 記録の状態によらず、止めた理由だけで決まる案内を組む。
 *
 * @param stop - 止めた理由
 * @param proceeding - 続けると行うこと。続けられなければ null
 * @param words - 操作ごとの文
 * @returns 案内の中身。記録の状態で決まる理由か、続けられなくなったなら null
 */
function stopContentOf(
  stop: SubmissionStop,
  proceeding: SubmissionProceeding | null,
  words: SubmissionWords,
): NoticeContent | null {
  const { noun, outdated, history } = words;
  const unsent = `今回の${noun}は送っていません。`;

  switch (stop) {
    case "person-changed":
      return warning(
        ["ログインしている人が変わったため、送っていません。", "画面を読み込み直してください。"],
        [RELOAD],
      );
    case "person-unidentified":
      return warning([
        "ログインしている人を確かめられないため、送っていません。",
        "ログインし直してください。",
      ]);
    case "record-missing":
      return warning(
        [
          `送信の記録を確かめられないため、${unsent}`,
          "画面を読み込み直して、もう一度お試しください。",
        ],
        [RELOAD],
      );
    case "already-completed":
      return warning([`前の${noun}は、別の画面で成立しています。`, unsent]);
    case "already-ended":
      return warning([
        `前の${noun}は、別の画面で終わらせています。`,
        unsent,
        "もう一度押すと、新しく送ります。",
      ]);
    case "outdated":
      return outdated === undefined || proceeding === null
        ? null
        : warning(
            [outdated.title, outdated.body],
            [
              { kind: "dismiss", label: "やめる" },
              ...linksOf(history),
              { kind: "proceed", label: outdated.proceed },
            ],
          );
    case "collided":
      return warning([
        "ほかの画面と同時に送ろうとしたため、送っていません。",
        "もう一度お試しください。",
      ]);
    case "collided-with-completed":
      return warning([
        `別の画面で${noun}が成立しています。`,
        unsent,
        `もう一度押すと、もう 1 件の${noun}になります。`,
      ]);
    case "content-too-long":
      return warning([words.contentTooLong, "入力を確かめてください。"]);
    case "no-room":
      return warning([
        "結果を確認できていない操作が多いため、送れません。",
        "先に、前の操作の結果を確かめてください。",
      ]);
    case "unsettled":
    case "expired":
    case "content-changed":
      return null;
  }
}

/**
 * 記録の状態を伝える案内を組む。
 *
 * @param view - 記録の状態
 * @param source - 止めた理由と、この画面が扱う操作の相手、送った内容
 * @param words - 操作ごとの文
 * @returns 案内の中身。伝える状態が無ければ null
 */
function viewContentOf(
  view: SubmissionView,
  source: NoticeSource,
  words: SubmissionWords,
): NoticeContent | null {
  const { noun, history } = words;

  switch (view.state) {
    case "none":
      return null;
    case "completed":
      return {
        tone: "default",
        title: `前の${noun}は成立しています。`,
        lines: [],
        terms: null,
        actions: linksOf(view.receipt === null ? undefined : words.receiptLinkOf?.(view.receipt)),
        completedRef: view.ref,
      };
    case "parallel":
      return warning(
        [
          `2 つの画面から${noun}を送ろうとして、どちらの結果も確認できていません。`,
          "ここからは確かめられません。",
          ...elsewhereOf(words),
        ],
        [...linksOf(history), restartOf(view.refs)],
      );
    case "sent":
      return sentContentOf(view, source, words);
  }
}

/**
 * 結果の分からない操作を伝える案内を組む。
 *
 * @param view - 結果の分からない操作の記録
 * @param source - 止めた理由と、この画面が扱う操作の相手、送った内容
 * @param words - 操作ごとの文
 * @returns 案内の中身
 */
function sentContentOf(
  view: Extract<SubmissionView, { state: "sent" }>,
  { stop, target, terms }: NoticeSource,
  words: SubmissionWords,
): NoticeContent {
  const { noun, history, historyDelay } = words;
  const unknown = `前の${noun}の結果を確認できていません。`;
  const restart = restartOf([view.ref]);

  if (view.target !== null && view.target !== target && words.otherTarget !== undefined) {
    const { title, linkOf } = words.otherTarget;

    return warning([title], [...linksOf(linkOf(view.target)), restart]);
  }

  if (stop === "content-changed" && words.contentChanged !== undefined) {
    return warning(
      [unknown, words.contentChanged, ...elsewhereOf(words)],
      [...linksOf(history), restart],
    );
  }

  const obstacles = [
    ...(terms === "unreadable" ? [`前の${noun}の条件を読めませんでした。`] : []),
    ...(view.expired ? ["時間がたったため、ここからは確かめられません。"] : []),
  ];

  if (obstacles.length > 0) {
    return warning([unknown, ...obstacles, ...elsewhereOf(words)], [...linksOf(history), restart]);
  }

  return warning(
    [
      unknown,
      `確かめると、前の${noun}が成立していなかった場合は、ここで成立します。`,
      ...(historyDelay === undefined ? [] : [historyDelay]),
    ],
    [{ kind: "confirm", label: `前の${noun}の結果を確かめる`, ref: view.ref }, restart],
  );
}

/**
 * 前の操作を終わらせて、新しく始める操作を作る。
 *
 * @param refs - 終わらせる操作の照合値
 * @returns 案内に出す操作
 */
function restartOf(refs: readonly string[]): NoticeAction {
  return { kind: "end", label: RESTART_LABEL, refs };
}

/**
 * ここから確かめられないときに、確かめる先を示す文を並べる。
 *
 * @param words - 操作ごとの文
 * @returns 確かめる先の文と、まだ出ないことがあるのを断る文
 */
function elsewhereOf({ whereToCheck, historyDelay }: SubmissionWords): readonly string[] {
  return historyDelay === undefined ? [whereToCheck] : [whereToCheck, historyDelay];
}

/**
 * 注意として見せる案内を組む。
 *
 * @param sentences - 文。先頭を見出しにする
 * @param actions - 置く操作
 * @returns 案内の中身
 */
function warning(
  [title, ...lines]: readonly [string, ...string[]],
  actions: readonly NoticeAction[] = [],
): NoticeContent {
  return { tone: "warning", title, lines, terms: null, actions, completedRef: null };
}

/**
 * 画面を開く操作を組む。
 *
 * @param link - 開く画面
 * @returns 操作。画面が無ければ空
 */
function linksOf(link: NoticeLink | undefined): readonly NoticeAction[] {
  return link === undefined ? [] : [{ kind: "link", ...link }];
}
