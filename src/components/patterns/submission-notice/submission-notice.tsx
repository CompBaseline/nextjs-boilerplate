"use client";

import Link from "next/link";
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";

import { Button } from "@/components/design-system/action/button/button";
import { BUTTON_VARIANT } from "@/components/design-system/action/button/button.definition";
import { Alert, AlertDescription, AlertTitle } from "@/components/design-system/status/alert/alert";
import { type SubmissionRecord, useSubmissionRecord } from "@/components/use-recorded-submission";

import { CompletionHeading } from "./completion-heading";
import { type NoticeAction, noticeContentOf, type SubmissionWords } from "./notice-content";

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
  /** 「やめる」を押したときに、案内を消すほかに行うこと。 */
  onDismiss?: () => void;
};

/**
 * 結果の分からない操作と、止めた送信を伝え、次にできる操作を出す案内。
 *
 * @remarks
 * `SubmissionRecordProvider` の内側に置きます。伝えることが無ければ、何も描きません。
 *
 * 送信を止めたら focus をここへ移します。ほかの入力へ移っている利用者からは奪いません。
 *
 * @see Storybook `Feedback/SubmissionNotice`
 */
export function SubmissionNotice({ words, inDialog = false, onDismiss }: SubmissionNoticeProps) {
  const record = useSubmissionRecord();
  const { failure, halted, isInDialog, isPersonChanged, moveToDialog, target } = record;
  const notice = useRef<HTMLDivElement>(null);
  const content = noticeContentOf(
    {
      view: record.view,
      stop: halted?.stop ?? null,
      isNewSend: halted !== null && halted.formData !== null,
      isPersonChanged,
      failure,
      target,
    },
    words,
  );
  useLayoutEffect(() => {
    if (halted === null) return;

    const { activeElement } = document;
    if (activeElement === document.body || activeElement instanceof HTMLButtonElement) {
      notice.current?.focus();
    }
  }, [halted]);

  useLayoutEffect(() => (inDialog ? moveToDialog() : undefined), [inDialog, moveToDialog]);

  if (content === null || isInDialog !== inDialog) return null;

  const { actions, lines, title, tone } = content;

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
  record,
}: {
  action: Exclude<NoticeAction, { readonly kind: "link" }>;
  onDismiss: (() => void) | undefined;
  record: SubmissionRecord;
}) {
  const press = useCallback(() => {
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
  }, [action, onDismiss, record]);

  return (
    <Button
      disabled={record.isPending && action.kind !== "confirm"}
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
