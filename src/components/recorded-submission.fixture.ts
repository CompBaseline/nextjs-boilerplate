import { useEffect, useState } from "react";
import * as z from "zod/mini";

import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { type ActionState, actionStateFromError } from "@/model/action-state";
import {
  type ConflictMeaning,
  IDEMPOTENCY_KEY_FIELD,
  leavesOutcomeOpen,
} from "@/model/idempotency-key";
import type {
  DisclosedContent,
  OpenedRecord,
  RecordedActions,
  StoppedReply,
  SubmissionStop,
  SubmissionView,
} from "@/model/submission-record";

/** 画面を開いた人の照合値。 */
export const PERSON = "person-a";

/** この画面から送る操作の照合値。 */
export const OWN_REF = "ref-own";

/** 前の操作の照合値。 */
export const PREVIOUS_REF = "ref-previous";

/** サーバーが記録を片付けた印。 */
export const SETTLED = z.literal(true).brand<"submissionSettled">().parse(true);

/** 何も記録していない状態。 */
export const UNRECORDED_VIEW: SubmissionView = { state: "none", marks: [] };

/**
 * 結果の分からない操作が 1 つある状態を作る。
 *
 * @param changes - 変える項目
 * @returns 状態
 */
export function sentView(
  changes: Partial<Extract<SubmissionView, { state: "sent" }>> = {},
): SubmissionView {
  return {
    state: "sent",
    marks: [],
    ref: PREVIOUS_REF,
    expired: false,
    target: null,
    ...changes,
  };
}

/**
 * 成立していて、まだ見せていない操作がある状態を作る。
 *
 * @param receipt - 控えの番号
 * @returns 状態
 */
export function completedView(receipt: string | null = null): SubmissionView {
  return { state: "completed", marks: [PREVIOUS_REF], ref: PREVIOUS_REF, receipt };
}

/** 2 つの画面の記録が両方残った状態。 */
export const PARALLEL_VIEW: SubmissionView = {
  state: "parallel",
  marks: [],
  refs: [PREVIOUS_REF, "ref-another"],
};

/**
 * 画面を開いたときの記録を作る。
 *
 * @param view - 操作の状態
 * @returns 記録
 */
export function openedWith(view: SubmissionView = UNRECORDED_VIEW): OpenedRecord {
  return { person: PERSON, view };
}

/**
 * 送信を止めた返事を作る。
 *
 * @param stop - 止めた理由
 * @param view - 止めた後の状態
 * @returns 返事
 */
export function stoppedReply(
  stop: SubmissionStop,
  view: SubmissionView | null = UNRECORDED_VIEW,
): StoppedReply {
  return { status: "stopped", stop, view };
}

/** {@link recordedActions} の指定。 */
export type RecordedActionsOptions = {
  /** 送信先が競合（409）を何に充てているか。 */
  readonly conflict?: ConflictMeaning;
  /** 新しい送信を止める返事。 */
  readonly stoppedBy?: StoppedReply;
  /** 前の操作を確かめる送り直しを止める返事。 */
  readonly confirmStoppedBy?: StoppedReply;
  /** 結果が分からないままのときに、画面へ見せる内容。見せない操作では省く。 */
  readonly disclosed?: DisclosedContent;
};

/**
 * サーバーを使わずに、記録を取る操作の Server Action の組を作る。
 *
 * @remarks
 * 結果の分からない操作を覚え、送り直しが成立するまで記録を残します。送り直しへの拒否は、サーバーと同じく、
 * 結果が分からない失敗にして返します。分類の無い失敗は、送る前に断った返事にします。
 *
 * @typeParam TState - 操作の結果の型
 * @param answer - 送信の結果を返す関数
 * @param options - 競合の意味と、止める返事
 * @returns Server Action の組
 */
export function recordedActions<TState extends ActionState<unknown>>(
  answer: (formData: FormData) => Promise<TState>,
  { conflict, stoppedBy, confirmStoppedBy, disclosed }: RecordedActionsOptions = {},
): RecordedActions<TState> {
  const open = new Set<FormDataEntryValue | null>();
  const answers = new Map<
    string,
    { readonly state: TState; readonly submission: FormDataEntryValue | null }
  >();

  return {
    reserve: async (_screen, source) => {
      const isNew = source instanceof FormData;
      const stopped = isNew ? stoppedBy : confirmStoppedBy;
      if (stopped !== undefined) return stopped;

      const ref = isNew ? OWN_REF : source.ref;
      const submission = isNew ? source.get(IDEMPOTENCY_KEY_FIELD) : ref;
      if (!isNew) open.add(submission);
      const state = await answer(isNew ? source : new FormData());
      if (state.status === "error" && state.kind === undefined)
        return { status: "rejected", state };

      answers.set(ref, { state, submission });

      return { status: "reserved", ref, attempt: "attempt" };
    },
    send: async ({ ref }) => {
      const answered = answers.get(ref);
      if (answered === undefined) return stoppedReply("record-missing");

      const { state, submission } = answered;
      const isResent = open.has(submission);
      const isUnclear = leavesOutcomeOpen(state, conflict, isResent);
      const isOpen = isUnclear || (isResent && state.status !== "success");
      if (isOpen) open.add(submission);
      else open.delete(submission);

      if (state.status === "success") return { status: "completed", state, ref, proof: "proof" };

      return {
        status: "failed",
        state:
          isOpen && !isUnclear
            ? { ...state, fieldErrors: undefined, ...actionStateFromError(null) }
            : state,
        ...(isOpen ? {} : { settled: SETTLED }),
        view: isOpen ? sentView({ ref, disclosed }) : UNRECORDED_VIEW,
      };
    },
    end: () => Promise.resolve({ status: "ended", view: UNRECORDED_VIEW }),
  };
}

/**
 * 開いた後に記録が別の値へ替わる画面を再現する。
 *
 * @param opened - 画面を開いたときの記録
 * @param next - 描いた後に替わる記録。替わらないなら省く
 * @returns いまの記録
 */
export function useSwitchedRecord(opened: OpenedRecord, next?: OpenedRecord): OpenedRecord {
  const [current, setCurrent] = useState(opened);

  useEffect(() => {
    if (next === undefined) return;

    const frame = requestAnimationFrame(() => setCurrent(next));

    return () => cancelAnimationFrame(frame);
  }, [next]);

  return current;
}

/** 画面の中身を読めなかったときに見せる失敗。 */
export const UNREADABLE_ERROR = {
  kind: "server",
  message: getDefaultErrorMeta(ErrorKind.INTERNAL).message,
  requestId: "2741564515",
  retryable: true,
} as const;

/** 送る操作と、送信先の取り決め。 */
export type RecordScenesOptions<TState extends ActionState<unknown>> = {
  /** 送信が成立したときの返事。 */
  readonly answer: () => Promise<TState>;
  /** 送信先が競合（409）を何に充てているか。 */
  readonly conflict: ConflictMeaning;
  /** 結果の分からない操作の宛先。 */
  readonly target?: string | null;
  /** 結果の分からない操作で送った内容。見せない操作では省く。 */
  readonly disclosed?: DisclosedContent;
};

/**
 * 送信の記録を持つ画面がどれも通る場面を、story の指定として作る。
 *
 * @typeParam TState - 操作の結果の型
 * @param options - 送る操作と、送信先の取り決め
 * @returns 場面の名前ごとの指定
 */
export function recordScenes<TState extends ActionState<unknown>>({
  answer,
  conflict,
  target = null,
  disclosed,
}: RecordScenesOptions<TState>) {
  const sent = sentView({ target, disclosed });
  const expired = sentView({ target, disclosed, expired: true });
  const changed = { ...openedWith(), person: "person-b" };
  /**
   * 新しい送信を止める場面を作る。
   *
   * @param stop - 止めた理由
   * @param view - 止めた後の状態
   * @returns story の指定
   */
  const stopped = (stop: SubmissionStop, view?: SubmissionView | null) => ({
    args: { actions: recordedActions(answer, { conflict, stoppedBy: stoppedReply(stop, view) }) },
  });
  const outdated = stopped("outdated", completedView());

  const resentWhileOutdated = recordedActions(answer, {
    conflict,
    disclosed,
    confirmStoppedBy: stoppedReply(
      "outdated",
      sentView({ target, disclosed, marks: ["ref-another"] }),
    ),
  });

  return {
    unknown: { args: { opened: openedWith(sent) } },
    expired: { args: { opened: openedWith(expired) } },
    parallel: { args: { opened: openedWith(PARALLEL_VIEW) } },
    personChanged: { args: { opened: openedWith(), next: changed } },
    sentWhileUnknown: stopped("unsettled", sent),
    sentWhileCompleted: stopped("unsettled", completedView()),
    sentWhileExpired: stopped("expired", expired),
    collided: stopped("collided"),
    collidedWithCompleted: stopped("collided-with-completed", completedView()),
    outdated,
    resentWhileOutdated: { args: { opened: openedWith(sent), actions: resentWhileOutdated } },
    alreadyCompleted: stopped("already-completed", completedView()),
    alreadyEnded: stopped("already-ended"),
    personChangedOnSend: stopped("person-changed", null),
    personChangedAfterStop: { args: { ...outdated.args, next: changed } },
    personUnidentified: stopped("person-unidentified", null),
    recordMissing: stopped("record-missing", null),
    noRoom: stopped("no-room"),
    tooLong: stopped("content-too-long"),
  };
}

/** 見始めた要素を、すぐに全部見えていると伝える `IntersectionObserver` の代わり。 */
export class SeenObserver {
  readonly #callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback) {
    this.#callback = callback;
  }

  /**
   * 全部見えていることを、その場で伝える。
   *
   * @param target - 見る要素
   */
  observe(target: Element): void {
    const box = new DOMRect(0, 0, 100, 20);

    this.#callback(
      [
        {
          target,
          boundingClientRect: box,
          intersectionRect: box,
          intersectionRatio: 1,
          isIntersecting: true,
          rootBounds: null,
          time: 0,
        },
      ],
      this,
    );
  }

  readonly root = null;
  readonly rootMargin = "0px";
  readonly scrollMargin = "0px";
  readonly thresholds: readonly number[] = [0];

  /** 何もしない。 */
  unobserve(): void {
    // 見始めたときに伝え終えている。
  }

  /** 何もしない。 */
  disconnect(): void {
    // 見始めたときに伝え終えている。
  }

  /**
   * まだ伝えていない変化を返す。
   *
   * @returns 空の配列
   */
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}
