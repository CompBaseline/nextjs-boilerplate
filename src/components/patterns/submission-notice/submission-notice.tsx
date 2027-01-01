"use client";

import Link from "next/link";
import {
  type MouseEvent,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";

import { Button } from "@/components/design-system/action/button/button";
import { BUTTON_VARIANT } from "@/components/design-system/action/button/button.definition";
import { Alert, AlertDescription, AlertTitle } from "@/components/design-system/status/alert/alert";
import { isUnfocused, usePersonalFocus } from "@/components/personal-layer";
import { type SubmissionRecord, useSubmissionRecord } from "@/components/use-recorded-submission";

import { CompletionHeading } from "./completion-heading";
import {
  type NoticeAction,
  type NoticeTerms,
  noticeContentOf,
  type SubmissionWords,
} from "./notice-content";

/** 待つ間に押せない操作の見た目。focus を残すため `disabled` は使わず、薄さだけを `disabled` にそろえる。 */
const HELD_CLASS =
  "aria-disabled:pointer-events-none aria-disabled:border-border aria-disabled:text-foreground aria-disabled:opacity-50";

/** {@link SubmissionNotice} の props。 */
export type SubmissionNoticeProps = {
  /** 操作ごとの文。 */
  words: SubmissionWords;
  /**
   * 送信の前の確認の中に置くか。置いているあいだ、画面の側の案内は出さない。
   *
   * @defaultValue false
   */
  inDialog?: boolean;
  /** 画面の見出しの id。押した操作が案内ごと消えたとき、focus をここへ移す。`tabIndex` を持つ要素に付ける。 */
  headingId?: string;
  /** 「やめる」を押したときに、案内を消すほかに行うこと。 */
  onDismiss?: () => void;
};

/**
 * 画面の見出しを探す。
 *
 * @remarks
 * 同じ種類の画面が裏に残っていると、同じ id の見出しが並びます。
 *
 * @param headingId - 見出しの id
 * @returns 文書の並び順の見出し。渡されていなければ空
 */
function headingsOf(headingId: string | undefined): readonly HTMLElement[] {
  return headingId === undefined
    ? []
    : [...document.querySelectorAll<HTMLElement>(`[id="${headingId}"]`)];
}

/**
 * 結果の分からない操作と、止めた送信を伝え、次にできる操作を出す案内。
 *
 * @remarks
 * `SubmissionRecordProvider` の内側に置きます。伝えることが無ければ、何も描きません。
 *
 * 送信を止めたら focus をここへ移します。ほかの入力へ移っている利用者からは奪いません。
 *
 * 押した操作が消えて focus がどこにも無くなったら、案内へ、案内も消えていれば `headingId` の見出しへ移します。
 * 確認の中に置いた案内では動かしません。
 *
 * @see Storybook `Feedback/SubmissionNotice`
 */
export function SubmissionNotice({
  words,
  inDialog = false,
  headingId,
  onDismiss,
}: SubmissionNoticeProps) {
  const record = useSubmissionRecord();
  const { failure, halted, isInDialog, isPersonChanged, moveToDialog, target } = record;
  const notice = useRef<HTMLDivElement>(null);
  const pressed = useRef<HTMLButtonElement>(null);
  const { runWhenShown, readFocused } = usePersonalFocus();
  const content = noticeContentOf(
    {
      view: record.view,
      stop: halted?.stop ?? null,
      isNewSend: halted !== null && halted.formData !== null,
      isPersonChanged,
      proceeding: record.proceeding,
      terms: record.terms,
      failure,
      target,
    },
    words,
  );
  useLayoutEffect(() => {
    if (halted === null) return;

    const held = readFocused();
    if (!isUnfocused(held) && !(held instanceof HTMLButtonElement)) return;

    const before = document.activeElement;
    runWhenShown((isDelayed) => {
      const { activeElement } = document;
      const isReturned = activeElement === held && activeElement !== before;
      if (isDelayed && !isUnfocused(activeElement) && !isReturned) return;
      notice.current?.focus();
    });
  }, [halted, readFocused, runWhenShown]);

  useLayoutEffect(() => {
    if (pressed.current === null || pressed.current.isConnected) return;
    pressed.current = null;
    if (inDialog || isInDialog) return;

    runWhenShown(() => {
      if (!isUnfocused(document.activeElement)) return;
      const places = notice.current === null ? headingsOf(headingId) : [notice.current];
      places.some((place) => {
        place.focus({ preventScroll: true });

        return document.activeElement === place;
      });
    });
  });

  useLayoutEffect(() => (inDialog ? moveToDialog() : undefined), [inDialog, moveToDialog]);

  if (content === null || isInDialog !== inDialog) return null;

  const { actions, lines, terms, title, tone } = content;

  return (
    <div className="outline-hidden" ref={notice} tabIndex={-1}>
      <Alert variant={tone}>
        <AlertTitle className="line-clamp-none break-words">
          <NoticeTitle completedRef={content.completedRef}>{title}</NoticeTitle>
        </AlertTitle>
        <AlertDescription>
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
          {terms === null ? null : <NoticeTermList terms={terms} />}
          {actions.length === 0 ? null : (
            <div className="mt-2 flex flex-wrap gap-2">
              {actions.map((action) =>
                action.kind === "link" ? (
                  <Button asChild key={action.label} size="sm" variant={BUTTON_VARIANT.OUTLINE}>
                    <Link href={action.href}>{action.label}</Link>
                  </Button>
                ) : (
                  <NoticeButton
                    action={action}
                    key={action.label}
                    onDismiss={onDismiss}
                    pressedRef={pressed}
                    record={record}
                  />
                ),
              )}
            </div>
          )}
        </AlertDescription>
      </Alert>
    </div>
  );
}

/** 前の操作で送った内容。 */
function NoticeTermList({ terms: { rows, title } }: { terms: NoticeTerms }) {
  return (
    <div className="@container mt-2 grid w-full gap-1">
      <p className="font-emphasis">{title}</p>
      <dl className="grid gap-x-4 gap-y-1 @sm:grid-cols-[auto_1fr]">
        {rows.map(({ detail, term }) => (
          <div className="contents" key={term}>
            <dt>{term}</dt>
            <dd className="min-w-0 break-words text-foreground">{detail}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** 案内の見出し。成立を伝えるなら、見えたときに記録する。 */
function NoticeTitle({
  children,
  completedRef,
}: {
  children: string;
  completedRef: string | null;
}) {
  const { acknowledge } = useSubmissionRecord();
  const completion = useMemo(
    () => (completedRef === null ? null : { path: null, onShown: () => acknowledge(completedRef) }),
    [acknowledge, completedRef],
  );

  return <CompletionHeading completion={completion}>{children}</CompletionHeading>;
}

/** 案内に置く、押して行う操作 1 つ。 */
function NoticeButton({
  action,
  onDismiss,
  pressedRef,
  record,
}: {
  action: Exclude<NoticeAction, { readonly kind: "link" }>;
  onDismiss: (() => void) | undefined;
  /** 押したボタンを覚える所。 */
  pressedRef: RefObject<HTMLButtonElement | null>;
  record: SubmissionRecord;
}) {
  const isHeld = record.isPending && action.kind !== "confirm";
  const press = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      pressedRef.current = event.currentTarget;

      switch (action.kind) {
        case "confirm":
          return record.confirm(action.ref);
        case "end":
          return record.end(action.refs);
        case "proceed":
          return record.proceed();
        case "dismiss":
          record.dismiss();
          return onDismiss?.();
        case "reload":
          return window.location.reload();
      }
    },
    [action, onDismiss, pressedRef, record],
  );

  return (
    <Button
      aria-disabled={isHeld}
      className={isHeld ? HELD_CLASS : undefined}
      onClick={press}
      pending={record.isPending && action.kind === "confirm"}
      size="sm"
      type="button"
      variant={BUTTON_VARIANT.OUTLINE}
    >
      {action.label}
    </Button>
  );
}
