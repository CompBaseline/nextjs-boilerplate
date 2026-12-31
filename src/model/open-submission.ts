import * as z from "zod/mini";

import type { ActionState } from "./action-state";
import { rulesOutSubmission } from "./idempotency-key";
import { VIEWER_FIELD } from "./viewer";

/** 引き継ぐ履歴の上限。これより多いと、履歴なしとして読まれる。 */
export const MAX_OPEN_SUBMISSIONS = 50;

const carrierSchema = z.object({
  openSubmissions: z.array(z.string()).check(z.maxLength(MAX_OPEN_SUBMISSIONS)),
});

/**
 * 送信 1 回の結論。
 *
 * @remarks
 * `unsent` は送っていない、`completed` は成立した、`refused` はどの試行も断られた、`open` は
 * 成立したか分からない、を表します。
 */
export type SubmissionConclusion = "unsent" | "completed" | "refused" | "open";

/** 結果の分からない送信の履歴を載せる結果。 */
export type OpenSubmissionCarrier = {
  /** 新しい順。中身は {@link hasOpenSubmission} で引く。 */
  readonly openSubmissions?: readonly string[];
};

/** 対象 1 つの操作の結論。 */
export type SubmissionAnswer = {
  /** 操作の対象。読めなければ null で、履歴には残さない。 */
  readonly target: string | null;
  readonly conclusion: SubmissionConclusion;
};

/**
 * 結果の分からない送信の履歴を、直前の結果から次の結果へ引き継ぐ。
 *
 * @remarks
 * 対象に付いた履歴は、その対象への送信が成立するまで残ります。後の送信が断られても、前の送信が
 * 成立したかは分からないままだからです。人が替われば、別の履歴として扱います。件数には上限があり、
 * 古いものから落ちます。
 *
 * `target` は、{@link hasOpenSubmission} で引くときと同じ値にします。1 つの履歴を複数の操作で使う
 * なら、操作の間で重ならない値にします。
 *
 * `previous` は利用者の手元を通って戻る値なので、形か件数が違えば履歴なしとして読みます。結果の
 * 伝え方と一覧の取り直しを決めるためだけに使い、権限や送り先の判断には使いません。
 *
 * @typeParam TState - 今回の結果の型
 * @param previous - `useActionState` が渡す直前の結果
 * @param state - 今回の結果
 * @param sender - 画面を開いた人の値を含む送信内容か、操作した人の値。値が複数なら、履歴は先頭に付け、どの値に付いた履歴も本人の物として扱う
 * @param answers - 対象ごとの結論
 * @returns 履歴を載せた今回の結果。残すものが無ければ `state` のまま
 */
export function carryOpenSubmissions<TState extends object>(
  previous: unknown,
  state: TState,
  sender: FormData | readonly string[],
  answers: readonly SubmissionAnswer[],
): TState & OpenSubmissionCarrier {
  const viewers = viewersOf(sender);
  let open = carrierSchema.safeParse(previous).data?.openSubmissions ?? [];

  for (const { target, conclusion } of answers) {
    if (target === null) continue;

    const tags = viewers.map((viewer) => tagOf(viewer, target));
    const others = open.filter((other) => !tags.includes(other));

    if (conclusion === "completed") open = others;
    else if (conclusion === "open") open = [...tags.slice(0, 1), ...others];
  }

  return open.length === 0
    ? state
    : { ...state, openSubmissions: open.slice(0, MAX_OPEN_SUBMISSIONS) };
}

/**
 * その人の、その対象への送信に、結果の分からないものが残っているか。
 *
 * @param state - 履歴を載せた結果
 * @param viewer - 履歴に載せたときと同じ、人の値
 * @param target - 履歴に載せたときと同じ、操作の対象
 * @returns 残っていれば true
 */
export function hasOpenSubmission(
  state: OpenSubmissionCarrier,
  viewer: string,
  target: string,
): boolean {
  return state.openSubmissions?.includes(tagOf(viewer, target)) ?? false;
}

/**
 * 結果の分からない送信が残っている間、失敗の文を、先に確かめるよう促す文に替える。
 *
 * @remarks
 * 替えるのは、時間をおいて試すよう促す失敗だけです。断られた理由は、確かめても変わらないので
 * 残します。フォーム全体の文が無い失敗には、項目の誤りだけを見せるため、文を足しません。
 *
 * @typeParam TState - 結果の型
 * @param state - 履歴を載せた結果
 * @param sender - {@link carryOpenSubmissions} に渡した物と同じ、送った人
 * @param target - 履歴に載せたときと同じ、操作の対象。読めなければ null
 * @param message - 先に確かめるよう促す文
 * @returns 文を替えた結果。替えないなら `state` のまま
 */
export function askToCheckFirst<TState extends ActionState<unknown> & OpenSubmissionCarrier>(
  state: TState,
  sender: FormData | readonly string[],
  target: string | null,
  message: string,
): TState {
  const viewers = viewersOf(sender);

  if (state.status !== "error" || target === null) return state;
  if (!viewers.some((viewer) => hasOpenSubmission(state, viewer, target))) return state;

  if (state.formError === null) return state;

  const isRetryLater = state.kind !== undefined && !rulesOutSubmission(state.kind);

  return isRetryLater ? { ...state, formError: message } : state;
}

/**
 * 送った人の値を読む。
 *
 * @param sender - 画面を開いた人の値を含む送信内容か、操作した人の値
 * @returns 人の値。送信内容に無ければ空
 */
function viewersOf(sender: FormData | readonly string[]): readonly string[] {
  if (!(sender instanceof FormData)) return sender;
  const viewer = sender.get(VIEWER_FIELD);

  return typeof viewer === "string" ? [viewer] : [];
}

/**
 * 人と対象の組を、1 つの文字列にする。
 *
 * @param viewer - 人の値
 * @param target - 操作の対象
 * @returns 履歴に載せる文字列
 */
function tagOf(viewer: string, target: string): string {
  return JSON.stringify([viewer, target]);
}
