"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useOptimistic, useRef, useState, useTransition } from "react";

import {
  INQUIRY_STREAM_TICKET_PATH,
  inquiryConversationEventSchema,
  toInquiryMessage,
} from "@/adapters/client/api/inquiries";
import { toStreamCursor } from "@/adapters/client/stream/cursor";
import { useStream } from "@/adapters/client/stream/use-stream";
import { useOnlineStatus } from "@/capabilities/use-online-status";
import { useReplacedQuery } from "@/capabilities/use-replaced-query";
import { ConnectionStatus } from "@/components/app-starter/connection-status/connection-status";
import { HeldNotice } from "@/components/app-starter/held-notice/held-notice";
import { LoadEarlier } from "@/components/app-starter/load-earlier/load-earlier";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerViewport,
} from "@/components/design-system/container/message-scroller/message-scroller";
import { usePersonalVisibility } from "@/components/personal-content";
import { useFocusHandover } from "@/components/use-focus-handover";
import { useHeldSubmission } from "@/components/use-held-submission";
import { useHeldText } from "@/components/use-held-text";
import { useViewerValue } from "@/components/viewer-boundary";
import {
  type HeldDelivery,
  type HeldSeat,
  toHeldFormData,
} from "@/model/held-submission/held-form";
import type { ConflictMeaning } from "@/model/idempotency-key";
import {
  mergeMessages,
  pruneApplied,
  READING_START_KEY,
  toConversationDays,
} from "@/model/inquiry/conversation";
import type { InquiryHistory, InquiryMessage } from "@/model/inquiry/inquiry";
import { newUuid } from "@/model/uuid";

import { sendInquiryMessageAction } from "../../../actions";
import { toConnectionStatus } from "../../../connection-status";
import { INQUIRY_BODY_FIELD, INQUIRY_MESSAGE_OPERATION } from "../../../form-names";
import { parseInquiryBody } from "../../../parse-message-form";
import { useThreadReading } from "../../use-thread-reading";
import { InquiryComposer } from "../composer/composer";
import { type InquiryDraft, InquiryMessageList } from "../message-list/message-list";
import { InquiryStalledNotice } from "../stalled-notice/stalled-notice";

/** 受け取ったものがまだ 1 件も無い状態。描画のたびに新しい配列を作らない。 */
const NO_MESSAGES: readonly InquiryMessage[] = [];

/** 送信中のものがまだ 1 件も無い状態。 */
const NO_PENDING: readonly InquiryDraft[] = [];

const VIEWPORT_LABEL = "サポートとのやり取り";

const EMPTY_MESSAGE = "まだやり取りはありません。ご用件をお送りください。";

const FAILURE_TITLE = "送信できませんでした";

/**
 * 投稿の契約が競合（409）を何に充てているか。
 *
 * @remarks
 * 同じ鍵の投稿が処理中であることだけ（[機能要件](../../../../../../docs/spec/route/shop/mypage/inquiry/page.function.md)）。
 */
const POST_CONFLICT = "in-progress" satisfies ConflictMeaning;

/** `InquiryConversation` の props。 */
export type InquiryConversationProps = {
  /** 取得した正本と、購読の開始位置。 */
  history: InquiryHistory;
  /** 送信を預ける場所。 */
  seat: HeldSeat;
};

/**
 * やり取りの表示と送信。
 *
 * @remarks
 * **正本は props で届き、続きだけをここが持ちます。** 購読の対象が無い（問い合わせ未作成の）間は
 * 購読を始めません。方針は同 feature の [README](../../../README.md) の Operations。
 */
export function InquiryConversation({ history, seat }: InquiryConversationProps) {
  const router = useRouter();
  const online = useOnlineStatus();
  const viewer = useViewerValue();
  const gate = usePersonalVisibility();

  const frameRef = useRef<HTMLElement>(null);
  const { announcedFrom, earlier, given, kept, readFrom } = useThreadReading(history, frameRef);

  const [appended, setAppended] = useState<readonly InquiryMessage[]>(NO_MESSAGES);
  const [sending, addSending] = useOptimistic<readonly InquiryDraft[], InquiryDraft>(
    NO_PENDING,
    (current, draft) => [...current, draft],
  );
  const [bodyError, setBodyError] = useState<string | null>(null);
  const deliver = useCallback(
    (delivery: HeldDelivery) => sendInquiryMessageAction(toHeldFormData(delivery, seat.person)),
    [seat.person],
  );
  const held = useHeldSubmission({
    operation: INQUIRY_MESSAGE_OPERATION,
    seat,
    conflict: POST_CONFLICT,
    deliver,
  });
  const { outcomeOpen, send: sendHeld, state } = held;
  const body = useHeldText(held.fill, INQUIRY_BODY_FIELD);
  const isBlocked = held.isPending || held.isChecking || held.isUnverifiable;

  useReplacedQuery(
    READING_START_KEY,
    held.isPending || readFrom === null ? null : String(readFrom),
  );

  const retaking = useRef(false);
  const [isRefreshing, startRefresh] = useTransition();
  const refresh = useCallback(() => {
    retaking.current = true;
    startRefresh(() => router.refresh());
  }, [router]);

  const {
    state: streamState,
    isRefused,
    retake,
    resume,
  } = useStream({
    ticketPath: INQUIRY_STREAM_TICKET_PATH,
    viewer,
    gate,
    initialCursor: toStreamCursor(history.streamCursor),
    schema: inquiryConversationEventSchema,
    enabled: history.inquiryId !== null,
    onEvents: (events) => {
      setAppended((current) => [...current, ...events.map(toInquiryMessage)]);
    },
    onResync: refresh,
    isRetaking: isRefreshing,
  });

  const { streamCursor } = kept;
  const taken = useRef(given);
  const applied = useRef(streamCursor);

  useEffect(() => {
    // 以前の分を足しただけでは、正本は替わらない。取り直しを待つ間にここを通すと、届く前に再開を告げる。
    if (taken.current === given) {
      return;
    }

    taken.current = given;

    // 求めた取り直しは、位置が動かない正本で返ることがある。位置の変化だけを合図にすると、
    // その往復では誰も再開を告げず、購読は張り直しを待ったまま止まる。
    if (!retaking.current && applied.current === streamCursor) {
      return;
    }

    retaking.current = false;
    applied.current = streamCursor;
    setAppended((current) => pruneApplied(current, streamCursor));
    resume(toStreamCursor(streamCursor));
  }, [given, resume, streamCursor]);

  const send = useCallback(
    async (formData: FormData) => {
      if (isBlocked) return;

      const parsed = parseInquiryBody(formData);
      setBodyError(parsed.ok ? null : parsed.bodyError);
      if (!parsed.ok) return;

      await sendHeld([[INQUIRY_BODY_FIELD, parsed.body]], {
        onAccepted: () => addSending({ id: newUuid(), body: parsed.body }),
      });
    },
    [addSending, isBlocked, sendHeld],
  );

  const messages = mergeMessages(kept.messages, appended);

  const isStalled = isRefused && online && streamState.kind !== "stopped";
  const noticeRef = useRef<HTMLDivElement>(null);
  useFocusHandover({ isOffered: isStalled, withinRef: noticeRef, toRef: frameRef });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-col items-center gap-2" ref={noticeRef}>
        <ConnectionStatus
          status={toConnectionStatus(streamState, {
            online,
            subscribing: history.inquiryId !== null,
          })}
        />
        <InquiryStalledNotice
          hasDraft={body.text !== "" || isBlocked}
          isRetaking={isRefreshing}
          isStalled={isStalled}
          onRetake={retake}
        />
      </div>

      <MessageScroller className="min-h-0 flex-1">
        <MessageScrollerViewport aria-label={VIEWPORT_LABEL} className="px-1" ref={frameRef}>
          <MessageScrollerContent>
            <LoadEarlier {...earlier} />
            <div>
              {messages.length === 0 && sending.length === 0 ? (
                <p className="py-8 text-center text-muted-foreground">{EMPTY_MESSAGE}</p>
              ) : null}
              <InquiryMessageList
                announcedFrom={announcedFrom}
                days={toConversationDays(messages)}
                pending={sending}
              />
            </div>
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton />
      </MessageScroller>

      <HeldNotice failureTitle={FAILURE_TITLE} held={held} />

      <InquiryComposer
        action={send}
        body={body}
        bodyError={bodyError}
        formProps={held.formProps}
        ignoresSend={held.ignoresSend}
        isBlocked={isBlocked}
        outcomeOpen={outcomeOpen}
        pending={held.isPending}
        state={state}
      />
    </div>
  );
}
